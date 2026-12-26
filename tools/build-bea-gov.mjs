/* Government spending → data/taxonomies/bea-gov.json and data/stats/bea-gov.json
 *
 *   node tools/build-bea-gov.mjs [--refresh]
 *
 * Source: BEA table 3.16, Government Current Expenditures by Function. It lists
 * the functions three times: all government together, federal, state and local.
 * The first block is the tree. The other two overlap by the federal grants to
 * states, so they are separate measures and never parts of one total.
 */
import { table, addsUp, writeStats, check } from './bea.mjs';
import { writeTaxonomy } from './download.mjs';

const YEAR = 2025;
const EXPECT = [9, 19, 12];
const { rows } = await table('s3', 'T31600-A');
const heads = ['Government', 'Federal', 'State and local'].map((t) => rows.findIndex((r) => r.title === t && r.depth === 3));
check('block order', heads[0] === 0 && heads[1] > 0 && heads[2] > heads[1], true);
const [govt, fed, state] = heads.map((h, i) => rows.slice(h, heads[i + 1]));
const [G, F, S] = [govt, fed, state].map((b) => b[0].at(YEAR));
check('all government 2025', G, 10786195e6);
check('federal 2025', F, 7479121e6);
check('state and local 2025', S, 4287129e6);

// The overlap is BEA's own figure for federal grants (table 3.2), to the dollar million.
const { rows: t32 } = await table('s3', 'T30200-A');
const grants = t32.find((r) => r.id === 'B089RC');
check('grants line', grants.title, 'Grants-in-aid to state and local governments');
check('federal + state and local − grants', F + S - grants.at(YEAR), G);

const paths = (block) => {
  const stack = [];
  return new Map(block.slice(1).map((r) => {
    stack.length = r.depth;
    // Social-service names differ only by "(net)": state health is after sales to other sectors.
    stack[r.depth] = r.title.replace(/ \(net\)$/, '');
    return [stack.join('/'), r];
  }));
};
const all = paths(govt);
const sides = [paths(fed), paths(state)];
// Federal "Other" education is what the all-government block splits off below "Libraries and other".
const fedOther = sides[0].get('Education/Other');
sides[0].delete('Education/Other');
sides[0].set('Education/Libraries and other', fedOther).set('Education/Libraries and other/Other', fedOther);
// Workings of the state health figure: gross spending less sales to other sectors.
for (const k of ['Health/Gross expenditures', 'Health/Less: Sales to other sectors']) {
  if (!sides[1].delete(k)) throw new Error(`state line missing: ${k}`);
}
for (const [i, side] of sides.entries()) for (const k of side.keys()) if (!all.has(k)) throw new Error(`${['federal', 'state'][i]} line not in the tree: ${k}`);

// Notes marked "BEA" are the table's footnotes. The rest are ours.
const NOTES = {
  'General public service/Interest payments': 'In plain words: interest on government debt, plus interest that builds up on what governments owe to their employees’ pension plans.',
  'General public service/Other': 'BEA: “Equals unallocable state and local government expenditures.” In plain words: state and local spending that can’t be tied to one purpose.',
  'Economic affairs': 'In plain words: transportation, space, farming, energy, natural resources and other support for the economy.',
  'Economic affairs/Other economic affairs': 'In plain words: labor programs, farming, energy and natural resources.',
  'Economic affairs/Other economic affairs/Other': 'BEA: “Consists of state and local government publicly owned liquor store systems, government-administered lotteries and parimutuels, and other commercial activities.”',
  Health: 'In plain words: mostly Medicare and Medicaid.',
  'Income security': 'In plain words: money and help for people, such as Social Security, disability, unemployment and welfare.',
  'Income security/Retirement': 'BEA: “Consists of social insurance funds, including old age, survivors, and disability insurance (social security), and railroad retirement. Excludes government employee retirement plans.”',
};
const LEVELS = [
  { key: 'function', name: 'Function', plural: 'functions', default: true },
  { key: 'program', name: 'Program area', plural: 'program areas', default: true },
  { key: 'detail', name: 'Detailed area', plural: 'detailed areas', default: true },
];
const nodes = [];
const values = {};
for (const [p, r] of all) {
  const parent = all.get(p.split('/').slice(0, -1).join('/'))?.id ?? null;
  nodes.push([r.id, r.depth, parent, r.title, String(r.line), NOTES[p] ?? null]);
  values[r.id] = [r, ...sides.map((s) => s.get(p))].map((x) => x?.at(YEAR) ?? null);
}
for (const p of Object.keys(NOTES)) if (!all.has(p)) throw new Error(`note for a missing line: ${p}`);

const sum = (i) => nodes.filter((n) => !n[2]).reduce((a, n) => a + (values[n[0]][i] ?? 0), 0);
[G, F, S].forEach((total, i) => {
  const gap = addsUp(nodes, (id) => values[id][i]);
  if (Math.abs(sum(i) - total) > 3e6) throw new Error(`functions add to ${sum(i)}, not ${total}`);
  console.log(`block ${i}: largest rounding gap $${gap / 1e6} million`);
});

const example = nodes.find((n) => n[3] === 'Highways');
const TABLE = 'https://apps.bea.gov/iTable/?reqid=19&step=2&isuri=1&categories=survey';
writeTaxonomy({
  id: 'bea-gov',
  name: 'BEA government spending',
  label: 'Government spending',
  fullName: 'Government Current Expenditures by Function (BEA table 3.16)',
  subject: 'government spending',
  tagline: 'See what American governments spend money on.',
  termNoun: 'spending area',
  termNounPlural: 'spending areas',
  termExamples: ['Prisons', 'Highways'],
  pools: [
    { kind: 'leaves', label: 'Names of the smallest areas' },
    { kind: 'groups', label: 'Group names (you also pick the layer)' },
  ],
  defaultPool: ['leaves', 'groups'],
  findPlaceholder: 'Find spending: police, highways, retirement…',
  boardLevels: ['function', 'program', 'detail'],
  catchAll: '^other( |$)|^libraries and other$',
  skipTermsByDefault: [],
  example: { term: example[3], node: example[0] },
  source: 'U.S. Bureau of Economic Analysis, table 3.16. Explanations marked “In plain words” are ours.',
  sourceUrl: TABLE,
  levels: LEVELS,
  nodes,
  terms: [],
}, (tax, counts) => {
  tax.blurb = `The Bureau of Economic Analysis sorts the spending of federal, state and local governments into ${counts[0]} functions, ` +
    'such as health, defense and education. See how much goes to each.';
  check('level counts', counts.join(), EXPECT.join());
});

const T = (v) => `$${(v / 1e12).toFixed(2)} trillion`;
const src = { unit: 'usd', kind: 'sum', year: String(YEAR), source: 'BEA, table 3.16, Government Current Expenditures by Function', sourceUrl: 'https://www.bea.gov/data/government/receipts-and-expenditures' };
const overlap = `${T(grants.at(YEAR))} in federal grants to states and cities is counted in both, so the two do not add up to all governments.`;
writeStats({
  taxonomy: 'bea-gov',
  defaultMeasure: 'all',
  measures: [
    { key: 'all', label: 'All governments', ...src,
      note: 'Federal, state and local together, with nothing counted twice. Covers running costs, benefits such as Social Security and Medicare, and interest. ' +
        'New roads, buildings and equipment are left out; wear on existing ones is counted instead. The postal service and state businesses such as lotteries come out slightly below zero.' },
    { key: 'federal', label: 'Federal, with grants to states', ...src,
      note: `Everything the federal government spends, including money it passes on to states and cities. This overlaps with state and local spending: ${overlap}` },
    { key: 'state', label: 'State and local, with federal grants', ...src,
      note: `Everything states, counties, cities and school districts spend, including money they got from the federal government. This overlaps with federal spending: ${overlap} ` +
        'Defense, Social Security retirement, unemployment benefits, space, air and water transport have no state and local line in the table.' },
  ],
  values,
});
