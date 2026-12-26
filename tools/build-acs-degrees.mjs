/* College majors people hold → data/taxonomies/acs-degrees.json and data/stats/acs-degrees.json
 *
 *   node tools/build-acs-degrees.mjs [--refresh]      (reads 600 MB of microdata, takes a minute or two)
 *
 * Sources (U.S. Census Bureau, American Community Survey 2024 1-year, public domain):
 *   2024_ACS_Code_Lists.xlsx, "Field of Degree"   196 majors under 15 fields and 5 groups
 *   PUMS_Data_Dictionary_2024.csv                 the 174 majors the public microdata keeps
 *   csv_pus.zip                                   one row per person sampled, with weights
 *
 * Census publishes tables only down to the 15 fields, so everything here is our tabulation of the
 * microdata, checked against those tables (B15010, B15013). 22 small majors in the code list are
 * folded into others in the microdata; the names used are the microdata's, which say so.
 *
 * These are Census's own fields, not CIP codes, and they don't line up with CIP series.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { readSheet } from './xlsx.mjs';
import { cached, clean, root, writeTaxonomy } from './download.mjs';

const refresh = process.argv.includes('--refresh');
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const ACS = 'https://www2.census.gov/programs-surveys/acs/';
const codeList = await cached(`${ACS}tech_docs/code_lists/2024_ACS_Code_Lists.xlsx`, 'acs_2024_code_lists.xlsx', { refresh });
const dictionary = await cached(`${ACS}tech_docs/pums/data_dict/PUMS_Data_Dictionary_2024.csv`, 'acs_2024_pums_dictionary.csv', { refresh });
const people = await cached(`${ACS}data/pums/2024/1-Year/csv_pus.zip`, 'acs_2024_1yr_csv_pus.zip', { refresh });
const table = (t) => cached(`${ACS}summary_file/2024/table-based-SF/data/1YRData/acsdt1y2024-${t}.dat`, `acsdt1y2024-${t}.dat`, { refresh });
const holdersFile = await table('b15010');
const earningsFile = await table('b15013');

// ---- The tree
const SMALL = new Set(['And', 'Or', 'Of', 'The', 'In', 'For']);
const title = (s) => clean(s).split(' ').map((w, i) => (i && SMALL.has(w) ? w.toLowerCase() : w)).join(' ');
const names = new Map(fs.readFileSync(dictionary, 'utf8').split(/\r?\n/)
  .map((l) => /^VAL,FOD1P,C,4,"?(\d{4})"?,"?\d{4}"?,"?([^"]*)"?$/.exec(l)).filter(Boolean).map((m) => [m[1], title(m[2])]));
assert(names.size === 174, `${names.size} majors in the microdata, expected 174`);

// Names as the published tables spell them; the code list varies ("Social Science", "… Group").
const TREE = [
  ['Science and Engineering', ['Computers, Mathematics, and Statistics', 'Biological, Agricultural, and Environmental Sciences',
    'Physical and Related Sciences', 'Psychology', 'Social Sciences', 'Engineering', 'Multidisciplinary Studies']],
  ['Science and Engineering Related Fields', ['Science and Engineering Related Fields']],
  ['Business', ['Business']],
  ['Education', ['Education']],
  ['Arts, Humanities, and Other', ['Literature and Languages', 'Liberal Arts and History', 'Visual and Performing Arts', 'Communications', 'Other']],
];
const key = (s) => clean(s).toLowerCase().replace(/[^a-z ]/g, '').replace(/ group$/, '').replace(/\bsciences\b/g, 'science');
const sheet = readSheet(codeList, 3).slice(2).filter((r) => r[0]);
const nodes = [];
const fields = [];
let row = 0;
const heading = (want) => {
  assert(sheet[row][1] == null && key(sheet[row][0]) === key(want), `code list: "${sheet[row][0]}" where "${want}" was expected`);
  row++;
};
TREE.forEach(([group, subs], g) => {
  heading(group);
  nodes.push([`G${g + 1}`, 0, null, group, '', null]);
  for (const f of subs) {
    heading(f);
    const id = `F${fields.length + 1}`;
    fields.push(id);
    nodes.push([id, 1, `G${g + 1}`, f, '', null]);
    for (; row < sheet.length && sheet[row][1] != null; row++) {
      const code = String(sheet[row][1]);
      if (names.has(code)) nodes.push([code, 2, id, names.get(code), code, null]);
    }
  }
});
assert(row === sheet.length, 'code list has rows left over');
const parent = new Map(nodes.map((n) => [n[0], n[2]]));
assert([...names.keys()].every((c) => parent.has(c)), 'a microdata major is missing from the code list');

// ---- The people
const files = execFileSync('unzip', ['-Z1', people]).toString().split('\n').filter((f) => f.endsWith('.csv'));
const tally = new Map(nodes.map((n) => [n[0], { people: 0, rows: 0, earners: 0, pay: new Map() }]));
let everyone = 0;
for (const f of files) {
  let col = null;
  for await (const line of readline.createInterface({ input: spawn('unzip', ['-p', people, f]).stdout, crlfDelay: Infinity })) {
    const c = line.split(',');
    if (!col) {
      col = Object.fromEntries(['AGEP', 'PWGTP', 'FOD1P', 'PERNP', 'ADJINC'].map((k) => [k, c.indexOf(k)]));
      assert(Object.values(col).every((i) => i >= 0), `${f}: a column is missing`);
      continue;
    }
    const code = c[col.FOD1P].replace(/"/g, '');
    if (!code || +c[col.AGEP] < 25) continue;
    assert(parent.has(code), `unknown major ${code}`);
    const w = +c[col.PWGTP];
    const pay = +c[col.PERNP] * +c[col.ADJINC] / 1e6;
    everyone += w;
    for (let id = code; id; id = parent.get(id)) {
      const t = tally.get(id);
      t.people += w;
      t.rows++;
      // Same people as Census's earnings table: 25 to 64, with earnings.
      if (+c[col.AGEP] < 65 && pay !== 0) { t.earners++; t.pay.set(pay, (t.pay.get(pay) || 0) + w); }
    }
  }
}
function median(pay) {
  const half = [...pay.values()].reduce((a, w) => a + w, 0) / 2;
  let sum = 0;
  for (const [v, w] of [...pay].sort((a, b) => a[0] - b[0])) if ((sum += w) >= half) return Math.round(v / 100) * 100;
  return null;
}
// Under 100 people sampled, a median says little.
const MIN = 100;
const values = Object.fromEntries([...tally].filter(([, t]) => t.rows)
  .map(([id, t]) => [id, [t.people, t.earners >= MIN ? median(t.pay) : null]]));

// ---- Check against the published tables
const published = (file) => {
  const [head, us] = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .filter((l, i) => !i || l.startsWith('0100000US|')).map((l) => l.split('|'));
  return (n) => +us[head.findIndex((h) => h.endsWith(`_E${String(n).padStart(3, '0')}`))];
};
const holders = published(holdersFile);
const pays = published(earningsFile);
const off = fields.map((id, i) => {
  const [n, pay] = values[id];
  const a = n / holders(i + 2) - 1;
  const b = pay / pays(i + 2) - 1;
  console.log(`  ${nodes.find((x) => x[0] === id)[3]}: ${n} people (${(100 * a).toFixed(1)}% off the published table), $${pay} (${(100 * b).toFixed(1)}%)`);
  return Math.abs(a) < 0.03 && Math.abs(b) < 0.04;
});
console.log(`  ${everyone} people, published ${holders(1)}`);
assert(Math.abs(everyone / holders(1) - 1) < 0.01, 'the total is too far from the published table');
assert(off.every(Boolean), 'a field is too far from the published table');
console.log(`  ${[...tally].filter(([id, t]) => names.has(id) && t.earners < MIN).length} majors without a median`);

// ---- Write
const counts = writeTaxonomy({
  id: 'acs-degrees',
  name: 'Census fields of degree',
  label: 'College majors',
  fullName: 'Census Bureau field of degree classification (2024)',
  subject: 'college majors',
  tagline: 'What the country’s college graduates studied.',
  blurb: 'The Census Bureau asks everyone with a bachelor’s degree what they majored in, and sorts the answers into ' +
    '174 majors, 15 fields, and 5 groups. Sizes here are people who hold the degree today, not this year’s graduates.',
  termNoun: 'major',
  termNounPlural: 'majors',
  termExamples: ['Nursing', 'Economics'],
  pools: [
    { kind: 'leaves', label: 'Majors' },
    { kind: 'groups', label: 'Group names (you also pick the layer)' },
  ],
  defaultPool: ['leaves'],
  findPlaceholder: 'Find a major: nursing, economics, history…',
  boardLevels: ['group', 'field', 'major'],
  catchAll: '^(Miscellaneous |Other)',
  skipTermsByDefault: [],
  example: { term: 'Economics', node: '5501' },
  source: 'U.S. Census Bureau, American Community Survey 2024: Field of Degree Code List and public use microdata.',
  sourceUrl: 'https://www.census.gov/programs-surveys/acs/',
  levels: [
    { key: 'group', name: 'Group', plural: 'groups', default: true },
    { key: 'field', name: 'Field', plural: 'fields', default: true },
    { key: 'major', name: 'Major', plural: 'majors', default: true },
  ],
  nodes,
  terms: [],
});
assert(counts.join() === '5,15,174', `level counts ${counts}`);
const source = {
  year: '2024', source: 'Our tabulation of Census Bureau ACS 2024 1-year microdata',
  sourceUrl: 'https://www.census.gov/programs-surveys/acs/microdata.html', derived: true,
};
const stats = {
  taxonomy: 'acs-degrees',
  place: 'United States',
  defaultMeasure: 'people',
  measures: [
    { key: 'people', label: 'People who hold the degree', unit: 'people', kind: 'sum', ...source,
      note: 'People 25 and over with a bachelor’s degree or higher, by the first major they listed for the bachelor’s. ' +
        'Each person counts once. A survey estimate, so small majors are rough.' },
    { key: 'earnings', label: 'Median earnings', unit: 'usd/yr', kind: 'rate', weight: 'people', rollup: false, ...source,
      note: 'Median yearly earnings of holders aged 25 to 64 who had earnings, full-time or part-time. Includes people with ' +
        'higher degrees, so it is not what the bachelor’s alone pays. Blank under 100 survey respondents.' },
  ],
  values,
};
fs.writeFileSync(path.join(root, 'data/stats/acs-degrees.json'), JSON.stringify(stats));
console.log('wrote data/stats/acs-degrees.json');
