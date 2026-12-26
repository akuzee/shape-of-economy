/* Sizes for the SOC → data/stats/soc-2018.json
 *
 *   node tools/build-stats-soc-2018.mjs [--refresh]
 *
 * Sources (U.S. Bureau of Labor Statistics, public domain):
 *   OEWS national estimates, May 2025   employees and mean annual wage, every SOC level from major down
 *   Employment Projections 2025–35, table 1.2   all jobs including the self-employed, projected change,
 *                                               and the percent self-employed
 *
 * Both publish some detailed occupations only merged together. A merged cell that is a whole broad
 * occupation (13-1020) sits on the broad node. The five that are part of one (21-1018 = 21-1011 +
 * 21-1014) have no node: they stay out of `values`, so the broad occupation shows a gap, and are
 * listed in `combined` with the occupations they cover.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readSheet } from './xlsx.mjs';
import { cached, clean, root } from './download.mjs';

const refresh = process.argv.includes('--refresh');
const OEWS_URL = 'https://www.bls.gov/oes/special-requests/oesm25nat.zip';
const EP_URL = 'https://www.bls.gov/emp/ind-occ-matrix/occupation.xlsx';
const oewsZip = await cached(OEWS_URL, 'oews_2025_national.zip', { refresh });
const epFile = await cached(EP_URL, 'bls_ep_occupation.xlsx', { refresh });

const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const tax = JSON.parse(fs.readFileSync(path.join(root, 'data/taxonomies/soc-2018.json')));
const nodes = new Map(tax.nodes.map(([id, level, parent, title]) => [id, { id, level, parent, title, kids: [] }]));
for (const n of nodes.values()) if (n.parent) nodes.get(n.parent).kids.push(n.id);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---- OEWS
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oews-'));
let rows;
try {
  execFileSync('unzip', ['-oqj', oewsZip, '*national_M2025_dl.xlsx', '-d', tmp]);
  rows = readSheet(path.join(tmp, 'national_M2025_dl.xlsx'));
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
const at = (h) => { const i = rows[0].indexOf(h); assert(i >= 0, `OEWS: no column ${h}`); return i; };
const [CODE, TITLE, EMP, MEAN] = ['OCC_CODE', 'OCC_TITLE', 'TOT_EMP', 'A_MEAN'].map(at);
const oews = new Map();
for (const r of rows.slice(1)) {
  assert(![r[EMP], r[MEAN]].includes('#'), `${r[CODE]}: top-coded, which this script does not handle`);
  oews.set(clean(r[CODE]), { title: clean(r[TITLE]), emp: num(r[EMP]), mean: num(r[MEAN]) });
}
assert(oews.get('00-0000').emp === 155495730 && oews.get('00-0000').mean === 69770, 'OEWS total changed');
assert(oews.get('11-0000').emp === 11132700, 'OEWS management total changed');

// ---- Employment Projections, in thousands of jobs
const epRows = readSheet(epFile, 3);
assert(/^Table 1\.2 .*2025–35/.test(clean(epRows[0][0])), `EP table moved: ${epRows[0][0]}`);
assert(clean(epRows[1][3]) === 'Employment, 2025' && clean(epRows[1][8]).startsWith('Employment change, percent') &&
  clean(epRows[1][9]) === 'Percent self-employed, 2025', 'EP columns moved');
const ep = new Map();
for (const r of epRows.slice(2)) if (/^\d\d-\d{4}$/.test(r[1] || '')) {
  ep.set(r[1], { title: clean(r[0]), now: num(r[3]), then: num(r[4]), change: num(r[8]), self: num(r[9]) });
}
assert(ep.get('00-0000').now === 170280.8 && ep.get('00-0000').change === 3.5 && ep.get('00-0000').self === 5.8, 'EP total changed');

// Not every broad occupation has its own EP row. Add up its detailed ones only when all are there.
function epOf(id) {
  if (ep.has(id)) return ep.get(id);
  const kids = nodes.get(id).kids.map(epOf);
  if (!kids.length || kids.some((k) => !k || k.now === null || k.then === null)) return null;
  if (kids.length === 1) return kids[0];
  const now = kids.reduce((a, k) => a + k.now, 0), then = kids.reduce((a, k) => a + k.then, 0);
  return { now, then, change: Math.round((then / now - 1) * 1000) / 10, self: selfShare(kids) };
}

// A dash in the self-employed column means BLS doesn't publish it, so a group with one stays blank too.
function selfShare(rows) {
  if (rows.some((k) => k.self === null)) return null;
  return Math.round(rows.reduce((a, k) => a + k.now * k.self, 0) / rows.reduce((a, k) => a + k.now, 0) * 10) / 10;
}

const row = (o, e) => [
  o?.emp ?? null,
  o?.emp != null && o.mean !== null ? o.emp * o.mean : null,
  o?.mean ?? null,
  e?.now != null ? Math.round(e.now * 1000) : null,
  e?.change ?? null,
  e?.self ?? null,
];

const values = {};
for (const n of nodes.values()) {
  if (n.level < 2) continue;
  const v = row(oews.get(n.id), epOf(n.id));
  if (v.some((x) => x !== null)) values[n.id] = v;
}

// The two aggregations above major groups are plain sums; every major group but the military is published.
for (const level of [1, 0]) for (const n of nodes.values()) {
  if (n.level !== level) continue;
  const under = [...nodes.values()].filter((m) => m.level === 2 && (m.parent === n.id || nodes.get(m.parent).parent === n.id));
  const got = under.map((m) => values[m.id]).filter(Boolean);
  if (!got.length) continue;
  assert(got.length === under.length, `${n.id}: a major group is missing`);
  const add = (i) => got.reduce((a, v) => a + v[i], 0);
  const e = under.map((m) => ep.get(m.id));
  const [now, then] = ['now', 'then'].map((k) => e.reduce((a, x) => a + x[k], 0));
  values[n.id] = [add(0), add(1), Math.round(add(1) / add(0) / 10) * 10, add(3), Math.round((then / now - 1) * 1000) / 10, selfShare(e)];
}

// ---- Merged cells: which occupations each one covers is worked out from what's missing,
// then checked by adding the cell and its published siblings back up to the broad occupation.
const combined = [];
for (const [code, o] of oews) {
  if (code === '00-0000') continue;
  if (!nodes.has(code)) {
    const broad = `${code.slice(0, 6)}0`;
    const kids = nodes.get(broad).kids;
    const covers = kids.filter((k) => !oews.has(k));
    const sum = o.emp + kids.reduce((a, k) => a + (oews.get(k)?.emp ?? 0), 0);
    assert(covers.length > 1 && Math.abs(sum - oews.get(broad).emp) <= 50, `${code}: unclear what it covers`);
    combined.push({ code, title: o.title, parent: broad, nodes: covers, values: row(o, ep.get(code)) });
  } else if (nodes.get(code).level === 4 && nodes.get(code).kids.every((k) => !oews.has(k))) {
    combined.push({ code, title: o.title, parent: code, nodes: nodes.get(code).kids, values: values[code] });
  }
}
assert(combined.length === 12, `${combined.length} merged cells, expected 12`);

const OEWS = 'BLS Occupational Employment and Wage Statistics';
const OEWS_PAGE = 'https://www.bls.gov/oes/tables.htm';
const EPS = 'BLS Employment Projections, table 1.2';
const EP_PAGE = 'https://www.bls.gov/emp/tables/occupational-projections-and-characteristics.htm';
const stats = {
  taxonomy: 'soc-2018',
  place: 'United States',
  defaultMeasure: 'employment',
  measures: [
    { key: 'employment', label: 'Employees', unit: 'people', kind: 'sum', year: 'May 2025', source: OEWS, sourceUrl: OEWS_PAGE,
      note: 'Wage and salary jobs, full-time and part-time. Leaves out the self-employed, most farm work, ' +
        'private household workers, and the military.' },
    { key: 'pay', label: 'Total pay', unit: 'usd', kind: 'sum', year: 'May 2025', source: `${OEWS}, our multiplication`, sourceUrl: OEWS_PAGE, derived: true,
      note: 'Employees times mean annual wage. Most annual wages assume full-time, year-round work, so this overstates ' +
        'pay where part-time jobs are common. Overtime and year-end bonuses are not counted.' },
    { key: 'wage', label: 'Average pay', unit: 'usd/yr', kind: 'rate', weight: 'employment', year: 'May 2025', source: OEWS, sourceUrl: OEWS_PAGE,
      note: 'Mean annual wage before tax, mostly hourly pay times 2,080 hours. Not published for a few performing jobs ' +
        'such as actors and dancers. High-level and intermediate groups are our averages of the major groups.' },
    { key: 'jobs', label: 'All jobs, with self-employed', unit: 'people', kind: 'sum', year: '2025', source: EPS, sourceUrl: EP_PAGE,
      note: 'Yearly average count of jobs, including the self-employed, farms, and private households, but not the ' +
        'military. Someone with two jobs counts twice. Some broad occupations are our sums.' },
    { key: 'growth', label: 'Projected change by 2035', unit: '%', kind: 'rate', weight: 'jobs', year: '2025 to 2035', source: EPS, sourceUrl: EP_PAGE,
      note: 'BLS projection of the percent change in all jobs over ten years. A projection, not a count.' },
    { key: 'self', label: 'Self-employed', unit: '%', kind: 'rate', weight: 'jobs', year: '2025', source: EPS, sourceUrl: EP_PAGE,
      note: 'Percent of all jobs held by people working for themselves. Blank where BLS prints a dash. ' +
        'High-level, intermediate, and some broad groups are our averages.' },
  ],
  values,
  combined,
};
const out = path.join(root, 'data/stats/soc-2018.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(stats));
console.log(`wrote data/stats/soc-2018.json: ${Object.keys(values).length} nodes, ${combined.length} merged cells, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
