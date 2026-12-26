/* Household spending → data/taxonomies/bea-pce.json and data/stats/bea-pce.json
 *
 *   node tools/build-bea-pce.mjs [--refresh]
 *
 * Source: BEA table 2.4.5U, Personal Consumption Expenditures by Type of Product.
 * Lines 1-342 only. What follows is how nonprofits' costs are worked out, then
 * alternative totals; both repeat money already counted above.
 *
 * Some lines are made by subtracting. Where the pieces are only workings, the net
 * figure is kept and the pieces are left out (LEAVES). Visitors' spending is a real
 * flow, so it stays, with a minus sign: it is inside the categories above it.
 */
import { table, addsUp, writeStats, check } from './bea.mjs';
import { writeTaxonomy } from './download.mjs';

const YEAR = 2025;
const BEFORE = 2015;
const EXPECT = [2, 3, 16, 52, 123, 93, 26, 9];
const { rows: all } = await table('s2u', 'U20405-A');
const rows = all.filter((r) => r.line <= 342);
const byLine = new Map(rows.map((r) => [r.line, r]));
const isTitle = (line, title) => check(`line ${line}`, byLine.get(line)?.title.replace(/ \([^)]*\d\)$/, ''), title);
isTitle(13, 'Used autos');
isTitle(17, 'Used light trucks');
isTitle(145, 'Net expenditures abroad by U.S. residents');
isTitle(156, 'Tenant-occupied stationary homes and landlord durables');
isTitle(160, 'Imputed rental of owner-occupied nonfarm housing');
isTitle(272, 'Net household insurance');
isTitle(333, 'Net foreign travel');
isTitle(338, 'Less: Expenditures in the United States by nonresidents');
isTitle(342, 'Final consumption expenditures of nonprofit institutions serving households (NPISHs)');
check('all spending 2025', byLine.get(1).at(YEAR), 20870150e6);
check('imputed rent 2025', byLine.get(160).at(YEAR), 2521870e6);

const LEAVES = new Set([
  13, 17,   // sale prices, dealer margins and a negative employee reimbursement
  145,      // less remittances in kind
  156,      // two unpublished lines and a copy of this one
  272,      // premiums less losses
  338,      // three kinds of visitor, all subtracted
]);

const LEVELS = [
  { key: 'side', name: 'Goods or services', plural: 'goods and services', default: false },
  { key: 'type', name: 'Major type', plural: 'major types', default: false },
  { key: 'category', name: 'Category', plural: 'categories', default: true },
  { key: 'group', name: 'Group', plural: 'groups', default: true },
  { key: 'subgroup', name: 'Subgroup', plural: 'subgroups', default: true },
  { key: 'item', name: 'Item', plural: 'items', default: true },
  { key: 'detail', name: 'Detailed item', plural: 'detailed items', default: true },
  { key: 'finest', name: 'Finest item', plural: 'finest items', default: true },
];

// The table has no definitions. These are ours, for titles that don't explain
// themselves, and rest on BEA's NIPA Handbook, chapter 5.
const PLAIN = {
  12: 'what households pay for used vehicles, minus what they get for the ones they sell to dealers. Sales between households cancel out.',
  73: 'groceries: food and drink bought to take home.',
  103: 'food that farm families grow and eat themselves, counted as if they had bought it.',
  145: 'what Americans working or stationed abroad spend there, minus goods that people here send to others abroad.',
  151: 'services that households buy, or that someone else buys for them, such as an insurer or Medicare.',
  154: 'rent paid by tenants.',
  160: 'the rent homeowners would pay if they rented their own home. Nobody pays this money. BEA counts it so that spending does not change when a home goes from rented to owned.',
  163: 'the rent farm households pay, or would pay, for the homes they live in.',
  172: 'all health care people receive, including what employers’ insurance, Medicare and Medicaid pay for.',
  254: 'services such as free checking that banks and funds pay for by keeping part of the interest or returns. Nobody gets a bill, so BEA estimates the value.',
  270: 'the cost of being insured, not the full premium. The part of premiums that pays claims is left out.',
  272: 'premiums for home contents insurance, minus the claims a normal year brings.',
  333: 'what Americans spend on trips and study abroad, minus what foreign visitors, patients and students spend here. It was below zero in 2015.',
  338: 'what foreign visitors, patients and students spend here. Shops and hotels can’t tell them apart from residents, so it is inside the categories above and is taken away here.',
  342: 'what charities, private colleges, churches and similar groups spend on serving people, beyond what those people are charged.',
};

// "(55)", "(parts of 31 and 32)": line numbers of another BEA table.
const name = (t) => t
  .replace(/ \((?:parts? of )?\d[\d, ]*(?:(?:, )?(?:and )(?:parts? of )?[\d, and]+)?\)$/, '')
  .replace(/^Less: /, '')
  .replace('elsewere', 'elsewhere');

const nodes = [];
const stack = [];
let under = null;   // skip everything deeper than this line
for (const r of rows.slice(1)) {
  if (under !== null && r.depth > under) continue;
  under = LEAVES.has(r.line) ? r.depth : null;
  stack.length = r.depth;
  // Nonprofits sit beside "Household consumption expenditures", with nothing
  // below. As a category they stay in view when that layer is off.
  const level = r.line === 342 ? 2 : r.depth;
  nodes.push([r.id, level, stack[r.depth - 1] ?? null, name(r.title), String(r.line), PLAIN[r.line] ? `In plain words: ${PLAIN[r.line]}` : null]);
  stack[r.depth] = r.id;
}
for (const n of nodes) if (/\d\)$|^Less/.test(n[3])) throw new Error(`title not cleaned: ${n[3]}`);

const byId = new Map(rows.map((r) => [r.id, r]));
check('ids are unique', new Set(nodes.map((n) => n[0])).size, nodes.length);
const now = (id) => byId.get(id).at(YEAR) * (byId.get(id).title.startsWith('Less:') ? -1 : 1);
console.log(`largest rounding gap: $${addsUp(nodes, now) / 1e6} million`);
check('goods + services', Math.abs(nodes.filter((n) => !n[2]).reduce((a, n) => a + now(n[0]), 0) - byLine.get(1).at(YEAR)) <= 2e6, true);

const example = nodes.find((n) => n[3] === 'Meals at limited service eating places');
writeTaxonomy({
  id: 'bea-pce',
  name: 'BEA consumer spending',
  label: 'Household spending',
  fullName: 'Personal Consumption Expenditures by Type of Product (BEA table 2.4.5U)',
  subject: 'household spending',
  tagline: 'See what American households spend their money on.',
  termNoun: 'spending item',
  termNounPlural: 'spending items',
  termExamples: ['Veterinary and other services for pets', 'Video streaming and rental'],
  pools: [
    { kind: 'leaves', label: 'Names of the smallest items' },
    { kind: 'groups', label: 'Group names (you also pick the layer)' },
  ],
  defaultPool: ['leaves', 'groups'],
  findPlaceholder: 'Find spending: coffee, rent, streaming…',
  boardLevels: ['category', 'group', 'subgroup', 'item'],
  catchAll: '^(all )?other |not elsewhere classified|^miscellaneous ',
  skipTermsByDefault: [],
  example: { term: example[3], node: example[0] },
  source: 'U.S. Bureau of Economic Analysis, table 2.4.5U. A few lines BEA gets by subtracting are not split further, and explanations marked “In plain words” are ours.',
  sourceUrl: 'https://apps.bea.gov/iTable/?reqid=19&step=2&isuri=1&categories=underlying',
  levels: LEVELS,
  nodes,
  terms: [],
}, (tax, counts) => {
  tax.blurb = `The Bureau of Economic Analysis sorts everything households buy into ${counts[2]} categories, ` +
    `from housing to clothing, and then into ever smaller items. Learn the ${nodes.length} headings, or see where the money goes.`;
  check('level counts', counts.join(), EXPECT.join());
});

const total = byLine.get(1);
const pct = (id) => {
  const [a, b] = [byId.get(id).at(BEFORE), now(id)];
  return a > 0 && b > 0 ? +((b / a - 1) * 100).toFixed(1) : null;
};
const src = { source: 'BEA, table 2.4.5U, Personal Consumption Expenditures by Type of Product', sourceUrl: 'https://www.bea.gov/data/consumer-spending/main' };
writeStats({
  taxonomy: 'bea-pce',
  defaultMeasure: 'spending',
  measures: [
    { key: 'spending', label: 'Spending', unit: 'usd', kind: 'sum', year: String(YEAR), ...src,
      note: `Not all of this is money people hand over. $${(now(byLine.get(160).id) / 1e12).toFixed(2)} trillion is rent that homeowners are counted as paying themselves. ` +
        'Health care includes what employers’ insurance, Medicare and Medicaid pay. Buying a home, mortgage interest and taxes on income are left out.' },
    { key: 'change', label: `Change since ${BEFORE}`, unit: '%', kind: 'rate', weight: 'spending', average: false, year: `${BEFORE} to ${YEAR}`, derived: true, ...src,
      note: `How much more is spent than ten years earlier. Price rises are included, so growth does not mean people buy more. All household spending together grew ${Math.round((total.at(YEAR) / total.at(BEFORE) - 1) * 100)}%. ` +
        'Net foreign travel has no figure because it was below zero in 2015, and spending by visitors has none because it is subtracted.' },
  ],
  values: Object.fromEntries(nodes.map(([id]) => [id, [now(id), pct(id)]])),
});
