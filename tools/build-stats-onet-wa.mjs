/* Sizes for O*NET work activities → data/stats/onet-wa.json
 *
 *   node tools/build-stats-soc-2018.mjs && node tools/build-stats-onet-wa.mjs [--refresh]
 *
 * Nobody publishes how many people do each activity, so this is an estimate of ours: divide each
 * occupation's employees (BLS OEWS, from data/stats/soc-2018.json) equally among its O*NET tasks,
 * then add the shares up by the detailed activity each task is linked to.
 *
 *   - Where BLS counts one occupation and O*NET describes several (13-1020, or .01 and .02
 *     specialties), the employees are first split equally among the O*NET ones.
 *   - A task linked to several activities is split equally among them.
 *   - "All other" occupations have no O*NET tasks, so their employees are left out.
 *
 * Equal shares are the simplest rule and hardly matter: weighting tasks by O*NET importance instead
 * moves under 1% of workers between the 41 generalized activities, and by frequency about 4%.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readSheet } from './xlsx.mjs';
import { cached, clean, root } from './download.mjs';

const refresh = process.argv.includes('--refresh');
const file = await cached('https://www.onetcenter.org/dl_files/database/db_31_0_excel/Tasks%20to%20DWAs.xlsx', 'onet_Tasks_to_DWAs.xlsx', { refresh });
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p)));
const parent = new Map(read('data/taxonomies/onet-wa.json').nodes.map((n) => [n[0], n[2]]));
const socLevel = new Map(read('data/taxonomies/soc-2018.json').nodes.map((n) => [n[0], n[1]]));
const soc = read('data/stats/soc-2018.json');
const [EMP, WAGE] = ['employment', 'wage'].map((k) => soc.measures.findIndex((m) => m.key === k));

// O*NET occupation → task → activities, keyed by the detailed SOC code
const bySoc = new Map();
for (const r of readSheet(file).slice(1)) {
  const [occ, , task, , dwa] = r.map(clean);
  if (!occ) continue;
  assert(parent.has(dwa), `unknown activity ${dwa}`);
  const code = occ.slice(0, 7);
  if (!bySoc.has(code)) bySoc.set(code, new Map());
  const occs = bySoc.get(code);
  if (!occs.has(occ)) occs.set(occ, new Map());
  const tasks = occs.get(occ);
  if (!tasks.has(task)) tasks.set(task, new Set());
  tasks.get(task).add(dwa);
}

const cells = [
  ...Object.entries(soc.values).filter(([id, v]) => socLevel.get(id) === 5 && v[EMP]).map(([id, v]) => [[id], v]),
  ...soc.combined.map((c) => [c.nodes, c.values]),
];
const sums = new Map();   // node → [employees, employees with a published wage, their pay]
let all = 0, covered = 0;
for (const [codes, v] of cells) {
  all += v[EMP];
  const occs = codes.flatMap((c) => [...(bySoc.get(c)?.values() ?? [])]);
  if (!occs.length) continue;
  covered += v[EMP];
  for (const tasks of occs) for (const dwas of tasks.values()) for (const dwa of dwas) {
    const n = v[EMP] / occs.length / tasks.size / dwas.size;
    for (let id = dwa; id; id = parent.get(id)) {
      if (!sums.has(id)) sums.set(id, [0, 0, 0]);
      const s = sums.get(id);
      s[0] += n;
      if (v[WAGE] !== null) { s[1] += n; s[2] += n * v[WAGE]; }
    }
  }
}
const top = [...sums].filter(([id]) => !parent.get(id)).reduce((a, [, s]) => a + s[0], 0);
assert(Math.abs(top - covered) < 1, `shares add to ${top}, not ${covered}`);
assert(covered / all > 0.98, `only ${covered} of ${all} employees covered`);

const year = 'May 2025';
const source = 'Our estimate from O*NET 31.0 (USDOL/ETA, CC BY 4.0) and BLS OEWS';
const sourceUrl = 'https://www.onetcenter.org/database.html';
const stats = {
  taxonomy: 'onet-wa',
  place: 'United States',
  defaultMeasure: 'employment',
  measures: [
    { key: 'employment', label: 'Workers, shared out by task', unit: 'people', kind: 'sum', year, source, sourceUrl, derived: true,
      note: 'Our estimate: each occupation’s employees are divided equally among its O*NET tasks, then added up by activity. ' +
        'It shows where jobs’ tasks lie, not hours worked or how many people ever do the activity. ' +
        'Leaves out the self-employed and “all other” occupations.' },
    { key: 'wage', label: 'Average pay of those workers', unit: 'usd/yr', kind: 'rate', weight: 'employment', year, source, sourceUrl, derived: true,
      note: 'Mean annual wage of the occupations behind each activity, weighted by the workers shared out to it. ' +
        'It is the pay of the whole job, not of the activity.' },
  ],
  values: Object.fromEntries([...sums].map(([id, [n, paid, pay]]) => [id, [Math.round(n), paid ? Math.round(pay / paid / 10) * 10 : null]])),
};
const out = path.join(root, 'data/stats/onet-wa.json');
fs.writeFileSync(out, JSON.stringify(stats));
console.log(`wrote data/stats/onet-wa.json: ${sums.size} nodes, ${(100 * covered / all).toFixed(1)}% of ${all} employees, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
