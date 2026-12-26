/* US goods trade, from the Census Bureau's annual files. Writes three sections:
 *
 *   us-imports         what the US buys from abroad, by Census end-use category
 *   us-exports         what the US sells abroad, by the export version of the same system
 *   us-trade-partners  who it trades with, by Census region and country
 *
 * Imports and exports are two trees because their codes only look alike: import
 * 00000 is green coffee, export 00000 is wheat. The six main categories, and most
 * of capital goods, cars, and consumer goods, do match, so each tree also carries
 * the other direction wherever both code and title agree (see `twin`).
 *
 * The yearly update: change YEAR, delete the cached files, fix the totals below.
 *   node tools/build-us-trade.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { cached, clean, root, writeTaxonomy } from './download.mjs';
import { readSheet } from './xlsx.mjs';

const YEAR = 2025;
const SITE = 'https://www.census.gov/foreign-trade/';
const files = {
  imports: ['statistics/product/enduse/imports/enduse_imports.xlsx', 'reference/codes/enduse/imeumstr.txt'],
  exports: ['statistics/product/enduse/exports/enduse_exports.xlsx', 'reference/codes/enduse/exeumstr.txt'],
};
// Exhibits 1, 5 and 6 of the October 2026 FT-900 (released December 8, 2026), $ millions, Census basis.
const RELEASE = 'https://www.census.gov/foreign-trade/Press-Release/current_press_release/ft900.pdf';
const PUBLISHED = {
  imports: { total: 3414511, 0: 215383, 1: 698335, 2: 1126872, 3: 422002, 4: 800341, 5: 151577 },
  exports: { total: 2179891, 0: 161164, 1: 784354, 2: 712179, 3: 160344, 4: 268601, 5: 93250 },
};
const close = (got, millions, what, slack = 1) =>
  assert(Math.abs(got / 1e6 - millions) <= slack, `${what}: ${got / 1e6} in the file, ${millions} published`);

// ---------- end-use trees ----------
const LEVEL = { 1: 0, 2: 1, 3: 2, 5: 3 };
const NES = 'In plain words: "n.e.c." and "n.e.s." mean goods not classed or specified anywhere else in this list.';
// Typos and cut-off titles in Census's code lists.
const FIX = {
  imports: { 20: 'Electric generating, and electric equipment and parts' },
  exports: { 122: 'Nonferrous and other metals, crude and semifinished', 6: 'Exports, n.e.c., and reexports' },
};
const PLAIN = {
  imports: {
    50020: 'In plain words: American goods coming back into the country.',
    50030: 'In plain words: an estimate for imports worth under $2,000 each.',
  },
  exports: {
    22090: 'In plain words: planes, engines, and parts in one figure. The separate codes for engines and parts are empty for exports.',
    60000: 'In plain words: an estimate for exports worth under $2,500 each.',
    60040: 'In plain words: goods that went to Canada without export paperwork.',
    6: 'Reexports (foreign goods sent on again) have codes here, but this file counts them under the goods themselves.',
  },
};

async function readDirection(dir) {
  const [xlsx, txt] = files[dir];
  const rows = readSheet(await cached(SITE + xlsx, path.basename(xlsx)));
  const col = rows[0].indexOf(`value_${YEAR % 100}`);
  assert(col > 0, `${dir}: no ${YEAR} column`);
  const leaves = new Map(rows.filter((r) => r[0] === '0000').map((r) => [r[2], r[col]]));
  const list = fs.readFileSync(await cached(SITE + txt, path.basename(txt)), 'latin1').split(/\r?\n/)
    .map((l) => /^(\d+)\s+(.+)$/.exec(l)).filter(Boolean)
    .map(([, code, title]) => [code, clean(FIX[dir][code] || title).replace(/--/g, ', ').replace(/,(?=[a-z])/g, ', ')]);
  const titles = new Map(list);
  for (const c of leaves.keys()) assert(titles.has(c), `${dir}: ${c} is not in the code list`);

  const value = new Map();
  for (const [code] of list) {
    const under = [...leaves].filter(([c]) => c.startsWith(code));
    if (under.length) value.set(code, under.reduce((a, [, v]) => a + v, 0));   // unused codes drop out here
  }
  const sum = [...leaves.values()].reduce((a, v) => a + v, 0);
  close(sum, PUBLISHED[dir].total, `${dir} total`);

  // By country, the leaves must add up to the same total.
  const all = rows.slice(1).filter((r) => r[0] !== '0000').reduce((a, r) => a + r[col], 0);
  assert.equal(all, sum, `${dir}: countries add up to the world`);
  return { dir, titles, value, sum };
}
const im = await readDirection('imports');
const ex = await readDirection('exports');

// Census's monthly release has six categories; "Other goods" there is export codes 5 and 6 together.
const OTHER = 'other';
for (const d of [im, ex]) {
  const parts = ['5', '6'].filter((c) => d.value.has(c));
  d.value.set(OTHER, parts.reduce((a, c) => a + d.value.get(c), 0));
  for (const c of '01234') close(d.value.get(c), PUBLISHED[d.dir][c], `${d.dir} ${c}`);
  close(d.value.get(OTHER), PUBLISHED[d.dir][5], `${d.dir} other goods`);
}

// Same code and the same title, give or take punctuation. Five pairs differ only in wording.
const SAME = new Set(['01', '010', '222', '22200', '12550']);
// Exports publish planes, engines, and parts as one line, so "Civilian aircraft" alone isn't comparable.
const NOT_SAME = new Set(['22000']);
const norm = (s) => s.toLowerCase().replace(/\betc\b|\band\b|[^a-z]/g, '');
const twin = (code) => code === OTHER || (!NOT_SAME.has(code) && im.value.has(code) && ex.value.has(code) &&
  (SAME.has(code) || norm(im.titles.get(code)) === norm(ex.titles.get(code))));

function endUse(d, other, ui) {
  const nodes = [];
  const add = (id, level, parent, title, code) => {
    const def = PLAIN[d.dir][code] || (/n\.e\.[cs]\./i.test(title) ? NES : null);
    nodes.push([id, level, parent, title, code, def]);
  };
  for (const [code, title] of d.titles) {
    if (!d.value.has(code)) continue;
    if (code === '5') add(OTHER, 0, null, 'Other goods', d.value.has('6') ? '5, 6' : '5');
    if (code === '5' || code === '6') continue;
    const up = code.length === 5 ? code.slice(0, 3) : code.slice(0, -1);
    add(code, LEVEL[code.length], !up ? null : up === '5' || up === '6' ? OTHER : up, title, code);
  }
  const tax = {
    ...ui,
    pools: [{ kind: 'leaves', label: 'Product names' }, { kind: 'groups', label: 'Group names (you also pick the layer)' }],
    defaultPool: ['leaves', 'groups'],
    boardLevels: ['category', 'subgroup', 'product'],
    catchAll: ', other$|^Other |^Miscellaneous |-other|n\\.e\\.[cs]\\.|N\\.E\\.S\\.',
    skipTermsByDefault: [OTHER],
    source: 'U.S. Census Bureau, end-use classification of U.S. goods trade.',
    sourceUrl: SITE + files[d.dir][1],
    levels: [
      { key: 'category', name: 'Category', plural: 'categories', default: true },
      { key: 'group', name: 'Group', plural: 'groups', default: true },
      { key: 'subgroup', name: 'Subgroup', plural: 'subgroups', default: true },
      { key: 'product', name: 'Product', plural: 'products', default: true },
    ],
    nodes, terms: [],
  };
  writeTaxonomy(tax);
  const measure = (x, own) => ({
    key: x.dir,
    label: { imports: own ? 'Imported' : 'Imported, same category', exports: own ? 'Exported' : 'Exported, same category' }[x.dir],
    unit: 'usd', kind: 'sum', year: String(YEAR), derived: true,
    source: `U.S. Census Bureau, U.S. ${x.dir} by end-use code and country`,
    sourceUrl: SITE + `statistics/product/enduse/${x.dir}/index.html`,
    note: (x === im
      ? 'Goods arriving in the US, at their value before shipping, insurance, and duty. Services aren’t counted: the US bought $910 billion of those in 2025.'
      : 'Goods leaving the US, including foreign goods sent on again. Services aren’t counted: the US sold $1.24 trillion of those in 2025.') +
      (own ? ' Census publishes the products; the groups are our sums and match its totals.'
        : ' Import and export lists differ, so this shows only where both have the same category.'),
  });
  writeStats(tax, {
    taxonomy: tax.id, place: 'United States', defaultMeasure: d.dir,
    measures: [measure(d, true), measure(other, false)],
    values: Object.fromEntries(nodes.map(([id]) => [id, [d.value.get(id), twin(id) ? other.value.get(id) : null]])),
  });
}

function writeStats(tax, stats) {
  const out = path.join(root, `data/stats/${tax.id}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(stats));
  console.log(`wrote data/stats/${tax.id}.json, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}

endUse(im, ex, {
  id: 'us-imports', name: 'US imports', label: 'US imports', fullName: 'US goods imports by end-use category',
  subject: 'imported goods', tagline: 'What America buys from the rest of the world.',
  blurb: 'The Census Bureau sorts every good that enters the US by what it’s used for: 142 products in 6 broad categories.',
  termNoun: 'product name', termNounPlural: 'product names', fileNoun: 'product name',
  termExamples: ['Crude oil', 'Footwear'], findPlaceholder: 'Find a product: crude oil, footwear, computers…',
  example: { term: 'Green coffee', node: '00000' },
});
endUse(ex, im, {
  id: 'us-exports', name: 'US exports', label: 'US exports', fullName: 'US goods exports by end-use category',
  subject: 'exported goods', tagline: 'What America sells to the rest of the world.',
  blurb: 'The Census Bureau sorts every good that leaves the US by what it’s used for: 138 products in 6 broad categories.',
  termNoun: 'product name', termNounPlural: 'product names', fileNoun: 'product name',
  termExamples: ['Soybeans', 'Semiconductors'], findPlaceholder: 'Find a product: soybeans, natural gas, computers…',
  example: { term: 'Soybeans', node: '00100' },
});

// ---------- partners ----------
{
  const rows = readSheet(await cached(SITE + 'balance/country.xlsx', 'census_country.xlsx'));
  const head = rows[0];
  const [I, X] = [head.indexOf('IYR'), head.indexOf('EYR')];
  const year = rows.filter((r) => r[0] === String(YEAR));
  const usd = (r) => [Math.round(r[I] * 1e6), Math.round(r[X] * 1e6)];
  // Region codes are Census's own aggregate rows; the first digit of a country code says which one it's in.
  const REGIONS = [
    ['0010', 'North America', (c) => c === '1220' || c === '2010', 'Census counts only Canada and Mexico here.'],
    ['0009', 'South and Central America', (c) => /^[23]/.test(c) && c !== '2010', 'Includes the Caribbean.'],
    ['0012', 'Europe', (c) => c[0] === '4', 'Census’s Europe reaches east to Russia, Turkey, and Central Asia.'],
    ['0016', 'Asia', (c) => c[0] === '5', 'Includes the Middle East.'],
    ['0018', 'Australia and Oceania', (c) => c[0] === '6', null],
    ['0013', 'Africa', (c) => c[0] === '7', null],
  ];
  // The data file cuts names at 28 characters and has one old name; the full ones are from the FT-900.
  const NAMES = {
    3720: 'Falkland Islands (Islas Malvinas)', 7905: 'French Southern and Antarctic Lands',
    7810: 'British Indian Ocean Territories', 4794: 'North Macedonia',
  };
  const nodes = [];
  const values = {};
  const put = (id, level, parent, title, code, def, [i, x]) => {
    nodes.push([id, level, parent, title, code, def]);
    // US sales per dollar bought: for tiny import totals the ratio is noise.
    values[id] = [i + x, i, x, i >= 1e7 ? +(x / i).toFixed(4) : null];
  };
  const countries = year.filter((r) => r[1] >= '1000' && (r[I] || r[X]));
  const placed = new Set();
  const total = usd(year.find((r) => r[1] === '0015'));
  close(total[0], PUBLISHED.imports.total, 'partner imports');
  close(total[1], PUBLISHED.exports.total, 'partner exports');
  const within = (id, title, def, list, sum) => {
    put(id, 0, null, title, '', def, sum);
    const got = list.map(usd).reduce(([a, b], [i, x]) => [a + i, b + x], [0, 0]);
    [0, 1].forEach((k) => assert(Math.abs(got[k] - sum[k]) < 1e4, `${title}: countries add to ${got}, region is ${sum}`));
    for (const r of list) { placed.add(r[1]); put(r[1], 1, id, NAMES[r[1]] || clean(r[2]), r[1], null, usd(r)); }
  };
  for (const [id, title, has, def] of REGIONS) {
    within(id, title, def, countries.filter((r) => has(r[1])), usd(year.find((r) => r[1] === id)));
  }
  const left = countries.filter((r) => !placed.has(r[1]));
  assert.deepEqual(left.map((r) => r[2]), ['Greenland', 'St Pierre and Miquelon']);
  within('none', 'In no Census region', 'Census counts these two in the world total but in none of its six regions. This group’s name is ours.',
    left, left.map(usd).reduce(([a, b], [i, x]) => [a + i, b + x]));
  const all = Object.entries(values).filter(([id]) => nodes.find((n) => n[0] === id)[1] === 0)
    .reduce(([a, b], [, v]) => [a + v[1], b + v[2]], [0, 0]);
  [0, 1].forEach((k) => assert(Math.abs(all[k] - total[k]) < 1e5, `regions add to ${all}, world is ${total}`));

  const tax = {
    id: 'us-trade-partners', name: 'US trading partners', label: 'US trading partners',
    fullName: 'US goods trade by region and country', subject: 'trading partners',
    tagline: 'Who America buys from and sells to.',
    blurb: `The Census Bureau tracks US trade in goods with ${countries.length} countries and territories, in six world regions.`,
    termNoun: 'country name', termNounPlural: 'country names', fileNoun: 'country name',
    termExamples: ['Vietnam', 'Netherlands'],
    pools: [{ kind: 'leaves', label: 'Countries and territories' }, { kind: 'groups', label: 'Region names (you also pick the layer)' }],
    defaultPool: ['leaves'], boardLevels: ['region', 'country'], findPlaceholder: 'Find a country: Vietnam, Ireland, Brazil…',
    catchAll: '^In no Census region$', skipTermsByDefault: ['none'], example: { term: 'Vietnam', node: '5520' },
    source: 'U.S. Census Bureau, U.S. trade in goods by country. Names and regions are Census’s.',
    sourceUrl: SITE + 'balance/index.html',
    levels: [
      { key: 'region', name: 'Region', plural: 'regions', default: true },
      { key: 'country', name: 'Country', plural: 'countries', default: true },
    ],
    nodes, terms: [],
  };
  writeTaxonomy(tax);
  const base = { year: String(YEAR), source: 'U.S. Census Bureau, U.S. trade in goods by country', sourceUrl: SITE + 'balance/index.html' };
  writeStats(tax, {
    taxonomy: tax.id, place: 'United States', defaultMeasure: 'total',
    measures: [
      { key: 'total', label: 'Two-way trade', unit: 'usd', kind: 'sum', ...base, derived: true,
        note: 'Imports plus exports of goods. Services aren’t counted.' },
      { key: 'imports', label: 'US buys from', unit: 'usd', kind: 'sum', ...base,
        note: 'Goods by the country they were made in, not the one they were shipped from, at their value before shipping, insurance, and duty.' },
      { key: 'exports', label: 'US sells to', unit: 'usd', kind: 'sum', ...base,
        note: 'Goods by the last destination the shipper knows, including foreign goods sent on again. Some goods sent to hubs such as the Netherlands later move on.' },
      { key: 'sold', label: 'US sales for each $1 it buys', unit: 'usd/$1 bought', kind: 'rate', weight: 'imports', ...base, derived: true,
        note: 'Exports divided by imports. Under $1 is a US trade deficit, over $1 a surplus. Left out where the US bought less than $10 million.' },
    ],
    values,
  });
}
