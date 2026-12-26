/* GDP → data/taxonomies/bea-gdp.json and data/stats/bea-gdp.json
 *
 *   node tools/build-bea-gdp.mjs [--refresh]
 *
 * Source: BEA table 1.1.5, Gross Domestic Product.
 *
 * GDP = consumption + investment + government + exports − imports. Imports carry a
 * minus sign, so every total is BEA's own and the app lists net exports as below
 * zero beside the slices. The slices add up to a published BEA total too, gross
 * domestic purchases. A second measure gives exports and imports as plain amounts.
 */
import { table, addsUp, writeStats, check } from './bea.mjs';
import { writeTaxonomy } from './download.mjs';

const YEAR = 2025;
const EXPECT = [4, 8, 10, 3];
const { rows } = await table('s1', 'T10105-A');
const at = (line, title) => {
  const r = rows.find((x) => x.line === line);
  check(`line ${line}`, r.title, title);
  return r.at(YEAR);
};
const gdp = at(1, 'Gross domestic product');
const net = at(15, 'Net exports of goods and services');
const exports = at(16, 'Exports');
const imports = at(19, 'Imports');
check('GDP 2025', gdp, 30861292e6);
check('net exports 2025', net, -921211e6);

// The table has no definitions; these are ours.
const NOTES = {
  2: 'In plain words: consumer spending. It is everything households buy, plus what nonprofits spend serving them.',
  4: 'In plain words: things that last, such as cars, furniture and phones.',
  5: 'In plain words: things that are used up, such as food, fuel and medicine.',
  7: 'In plain words: business and housing investment. It is new buildings, equipment, software and homes, plus the change in stock on the shelves. Buying shares or bonds does not count.',
  12: 'In plain words: software, research, and films, books and music made to earn money for years.',
  13: 'In plain words: new homes, improvements to homes, and the cost of buying and selling them.',
  14: 'In plain words: goods made or bought in but not yet sold. It goes below zero in years when businesses run stock down.',
  15: 'In plain words: exports minus imports. It is below zero because the US buys more from abroad than it sells.',
  16: 'In plain words: what the rest of the world buys from the US. It is made here, so GDP adds it.',
  19: 'In plain words: what the US buys from the rest of the world. It is already inside consumer, business and government spending but was not made here, so GDP takes it away.',
  22: 'In plain words: what governments spend on staff, supplies, buildings and equipment. Social Security, other benefits and interest are left out here because they are passed on, not spent on something made. The Government spending section counts them.',
};
// The four parts go by the names people use; BEA's own title opens the definition.
const PLAIN = { 2: 'Consumer spending', 7: 'Business and housing investment', 15: 'Net exports', 22: 'Government' };
const LEVELS = [
  { key: 'part', name: 'Part of GDP', plural: 'parts of GDP', default: true },
  { key: 'type', name: 'Type', plural: 'types', default: true },
  { key: 'kind', name: 'Kind', plural: 'kinds', default: true },
  { key: 'detail', name: 'Detailed kind', plural: 'detailed kinds', default: true },
];

const { rows: percents } = await table('s1', 'T10110-A', { unit: '[Percent]' });
const shares = new Map(percents.map((r) => [r.line, r.at(YEAR)]));
const nodes = [];
const values = {};
const stack = [];
for (const r of rows.slice(1)) {
  const level = r.depth;
  stack.length = level;
  nodes.push([r.id, level, stack[level - 1] ?? null, PLAIN[r.line] ?? r.title, String(r.line),
    PLAIN[r.line] ? `BEA calls this “${r.title}”. ${NOTES[r.line]}` : NOTES[r.line] ?? null]);
  stack[level] = r.id;
  const pct = shares.get(r.line);
  const sign = r.line >= 19 && r.line <= 21 ? -1 : 1;
  const v = r.at(YEAR);
  // Our signs on BEA's rounded shares; the dollars must agree.
  if (Math.abs(v / gdp * 100 - pct) > 0.0501) throw new Error(`line ${r.line}: share ${pct}, dollars say ${v / gdp * 100}`);
  values[r.id] = [sign * v, r.line >= 16 && r.line <= 21 ? v : null, sign * pct];
}

for (const i of [0, 1]) console.log(`largest rounding gap: $${addsUp(nodes, (id) => values[id][i]) / 1e6} million`);
const bought = nodes.filter((n) => !n[2]).reduce((a, n) => a + Math.max(0, values[n[0]][0]), 0);
const { rows: t145 } = await table('s1', 'T10405-A');
const purchases = t145.find((r) => r.title === 'Equals: Gross domestic purchases').at(YEAR);
if (Math.abs(bought - purchases) > 2e6) throw new Error(`slices add to ${bought}, BEA gross domestic purchases ${purchases}`);
if (Math.abs(bought + exports - imports - gdp) > 2e6) throw new Error('parts do not add to GDP');
const hundred = nodes.filter((n) => !n[2]).reduce((a, n) => a + values[n[0]][2], 0);
if (Math.abs(hundred - 100) > 0.15) throw new Error(`shares add to ${hundred}`);

const example = nodes.find((n) => n[3] === 'Intellectual property products');
writeTaxonomy({
  id: 'bea-gdp',
  name: 'BEA GDP',
  label: 'GDP',
  fullName: 'Gross Domestic Product (BEA table 1.1.5)',
  subject: 'gross domestic product',
  tagline: 'See what the whole US economy adds up to.',
  blurb: 'GDP is the value of everything made in the United States in a year. It is counted by who buys it: ' +
    'households, businesses, governments and the rest of the world, minus what was made abroad.',
  termNoun: 'part of GDP',
  termNounPlural: 'parts of GDP',
  termExamples: ['Equipment', 'National defense'],
  pools: [
    { kind: 'leaves', label: 'Names of the smallest parts' },
    { kind: 'groups', label: 'Group names (you also pick the layer)' },
  ],
  defaultPool: ['leaves', 'groups'],
  findPlaceholder: 'Find a part: equipment, defense, exports…',
  boardLevels: ['part', 'type', 'kind', 'detail'],
  catchAll: null,
  skipTermsByDefault: [],
  example: { term: example[3], node: example[0] },
  source: 'U.S. Bureau of Economic Analysis, tables 1.1.5 and 1.1.10. Explanations marked “In plain words” are ours.',
  sourceUrl: 'https://www.bea.gov/data/gdp/gross-domestic-product',
  levels: LEVELS,
  nodes,
  terms: [],
}, (tax, counts) => check('level counts', counts.join(), EXPECT.join()));

const T = (v) => `$${(Math.abs(v) / 1e12).toFixed(2)} trillion`;
const src = { year: String(YEAR), sourceUrl: 'https://www.bea.gov/data/gdp/gross-domestic-product' };
const DOLLARS = 'BEA, table 1.1.5, Gross Domestic Product';
writeStats({
  taxonomy: 'bea-gdp',
  defaultMeasure: 'gdp',
  measures: [
    { key: 'gdp', label: 'Part of GDP', unit: 'usd', kind: 'sum', ...src, source: DOLLARS,
      note: `GDP is ${T(gdp)}. The three slices add up to more, ${T(purchases)}: that is what people, businesses and governments here spent. ` +
        `To get to GDP, add ${T(exports)} of exports and take away ${T(imports)} of imports. That difference, net exports, is −${T(net)}, so it can’t be a slice.` },
    { key: 'trade', label: 'Exports plus imports', unit: 'usd', kind: 'sum', ...src, source: DOLLARS,
      note: `Goods and services sold abroad and bought from abroad. The total is trade in both directions, not a part of GDP. Only exports minus imports, −${T(net)}, counts in GDP.` },
    { key: 'share', label: 'Percent of GDP', unit: '%', kind: 'rate', weight: 'gdp', average: false, ...src, source: 'BEA, table 1.1.10, Percentage Shares of Gross Domestic Product',
      note: 'What each part adds to GDP. Imports have a minus sign because GDP takes them away; the sign is ours. Consumer spending, investment, government and net exports add up to 100%, give or take rounding.' },
  ],
  values,
});
