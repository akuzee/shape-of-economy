/* Sizes for CIP → data/stats/cip-2020.json
 *
 *   node tools/build-stats-cip-2020.mjs [--refresh]
 *
 * Source: NCES, IPEDS Completions 2023–24, file C2024_A, provisional release (public domain).
 * One row per college, six-digit program, first or second major, and award level. Series and
 * program groups are sums of those rows, not separate estimates.
 *
 * First majors only, so each award counts once. The file also carries a CIP 99 row per
 * college and level, the all-programs total; it's kept out and used as the check.
 *
 * Earnings: U.S. Department of Education, College Scorecard, most recent field-of-study file
 * (public domain). National medians by four-digit CIP and credential, the *_NAT columns. They
 * repeat on each college's row, except that some rows say PS (suppressed) or NA instead.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import readline from 'node:readline';
import { cached, root } from './download.mjs';

const refresh = process.argv.includes('--refresh');
const zip = await cached('https://nces.ed.gov/ipeds/datacenter/data/C2024_A.zip', 'ipeds_C2024_A.zip', { refresh });
const lines = execFileSync('unzip', ['-p', zip], { maxBuffer: 256 * 1024 * 1024 }).toString('latin1').split(/\r?\n/);
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
assert(lines[0].includes('UNITID,CIPCODE,MAJORNUM,AWLEVEL,XCTOTALT,CTOTALT,'), 'IPEDS columns moved');

const tax = JSON.parse(fs.readFileSync(path.join(root, 'data/taxonomies/cip-2020.json')));
const parent = new Map(tax.nodes.map((n) => [n[0], n[2]]));

// IPEDS award levels: 20, 21, 2, 4 certificates below a bachelor's; 3 associate's; 5 bachelor's;
// 6, 8 certificates above it; 7 master's; 17, 18, 19 doctor's (research, professional, other).
// Codes 1 and 12–15 are rollups. They aren't in this file; refuse them if they turn up.
const LEVELS = new Set([2, 3, 4, 5, 6, 7, 8, 17, 18, 19, 20, 21]);
const GRADUATE = new Set([7, 17, 18, 19]);
const values = {};
const total = [0, 0, 0], published = [0, 0, 0];
for (const line of lines.slice(1)) {
  if (!line.trim()) continue;
  const m = /^\d+,"?([\d.]+)"?,(\d),(\d+),"?\w*"?,(\d*),/.exec(line);
  assert(m, `cannot read: ${line.slice(0, 80)}`);
  const [, code, major, lv, n] = m;
  const level = +lv, count = +n;
  if (major !== '1') continue;
  assert(LEVELS.has(level), `award level ${level} is new, or a rollup`);
  const add = [count, level === 5 ? count : 0, GRADUATE.has(level) ? count : 0];
  if (code === '99') { add.forEach((v, i) => { published[i] += v; }); continue; }
  assert(parent.has(code) && code.length === 7, `${code} is not a CIP 2020 program`);
  add.forEach((v, i) => { total[i] += v; });
  for (let id = code; id; id = parent.get(id)) {
    values[id] ??= [0, 0, 0];
    add.forEach((v, i) => { values[id][i] += v; });
  }
}
assert(total.join() === published.join(), `programs add to ${total}, the file's totals say ${published}`);
assert(total.join() === '5459862,1974834,1164346', `totals changed: ${total}`);

// ---- Bachelor's median earnings five years on, four-digit CIP
const scorecard = await cached('https://ed-public-download.scorecard.network/downloads/Most-Recent-Cohorts-Field-of-Study_10152026.zip', 'scorecard_field_of_study_10152026.zip', { refresh });
const split = (line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => m[1] ?? m[2]);
const earnings = new Map();
let head = null;
for await (const line of readline.createInterface({ input: spawn('unzip', ['-p', scorecard]).stdout, crlfDelay: Infinity })) {
  const cells = split(line.replace(/^\uFEFF/, ''));
  if (!head) { head = cells; for (const c of ['CIPCODE', 'CREDLEV', 'EARN_MDN_5YR_NAT']) assert(head.includes(c), `Scorecard: no ${c}`); continue; }
  assert(cells.length === head.length, `Scorecard row has ${cells.length} cells, not ${head.length}`);
  const cell = (c) => cells[head.indexOf(c)];
  const v = cell('EARN_MDN_5YR_NAT');
  if (cell('CREDLEV') !== '3' || !/^\d+$/.test(v)) continue;
  const id = `${cell('CIPCODE').slice(0, 2)}.${cell('CIPCODE').slice(2)}`;
  assert(!earnings.has(id) || earnings.get(id) === +v, `${id}: two national medians`);
  earnings.set(id, +v);
}
assert(earnings.size === 318 && earnings.get('51.38') === 90887, 'Scorecard medians changed');
for (const [id, row] of Object.entries(values)) row.push(earnings.get(id) ?? null);
// Fields nobody took a bachelor's degree in this year (six, such as high school diplomas and law)
// are mostly odd filings, and there is nothing to weigh them by.
let odd = 0;
for (const id of earnings.keys()) {
  assert(parent.has(id) && id.length === 5, `${id} is not a CIP 2020 group`);
  if (!values[id]?.[1]) { odd++; if (values[id]) values[id][3] = null; }
}
assert(odd === 6, `${odd} medians without bachelor's degrees`);

const source = { source: 'NCES IPEDS Completions, 2023–24, file C2024_A (provisional)', sourceUrl: 'https://nces.ed.gov/ipeds/use-the-data', year: '2023–24' };
const stats = {
  taxonomy: 'cip-2020',
  place: 'United States',
  defaultMeasure: 'awards',
  measures: [
    { key: 'awards', label: 'Degrees and certificates earned in a year', unit: 'awards', kind: 'sum', ...source,
      note: 'Awards at every level, from short certificates to doctorates, at colleges and trade schools in the federal ' +
        'student aid system, U.S. territories included. Someone who earns two awards in the year, such as a certificate and an ' +
        'associate’s degree, counts twice. A second major does not. Programs with no reported awards are blank.' },
    { key: 'bachelors', label: 'Bachelor’s degrees earned in a year', unit: 'awards', kind: 'sum', ...source,
      note: 'Bachelor’s degrees only, by first major. A second major is not counted.' },
    { key: 'graduate', label: 'Graduate degrees earned in a year', unit: 'awards', kind: 'sum', ...source,
      note: 'Master’s and doctor’s degrees, including professional ones such as law and medicine. Leaves out graduate certificates.' },
    { key: 'earnings', label: 'Median earnings, bachelor’s, 5 years on', unit: 'usd/yr', kind: 'rate', weight: 'bachelors', rollup: false,
      year: '2022–23, in 2024 dollars', source: 'U.S. Department of Education, College Scorecard, field of study data (October 2026)',
      sourceUrl: 'https://collegescorecard.ed.gov/data/',
      note: 'People who finished a bachelor’s degree in 2016–18, five years later. Only those who had federal student aid, were working, ' +
        'and were not in school. Includes people who went on to a higher degree. Published for program groups only.' },
  ],
  values,
};
const out = path.join(root, 'data/stats/cip-2020.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(stats));
console.log(`wrote data/stats/cip-2020.json: ${Object.keys(values).length} nodes, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
