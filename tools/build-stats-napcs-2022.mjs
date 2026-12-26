/* Sizes for the product tree → data/stats/napcs-2022.json
 *
 *   node tools/build-stats-napcs-2022.mjs [--refresh] [--report]
 *
 * Source: Statistics Canada, table 36-10-0478 (supply and use tables, detail
 * level), read through its Web Data Service, under the Statistics Canada Open
 * Licence. It lists about 480 products under codes of its own (SUPC). Those are
 * "largely embedded" in NAPCS Canada at the class level, but the concordance is
 * only available on request, so this file rebuilds it: 346 products carry the
 * exact title of a NAPCS node, and PLACED below assigns the rest by hand.
 *
 * Why not the US: the 2022 Economic Census product file uses US collection
 * codes. They map to trilateral NAPCS products, and nobody publishes a map from
 * those to NAPCS Canada. It also counts a product again at each resale.
 */
import fs from 'node:fs';
import path from 'node:path';
import { cache, root } from './download.mjs';

const refresh = process.argv.includes('--refresh');
const YEAR = 2023;
const TABLE = 36100478;
const API = 'https://www150.statcan.gc.ca/t1/wds/rest/';
const URL_TABLE = 'https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=3610047801';

// ---- fetch -----------------------------------------------------------------
async function post(method, body) {
  for (let tries = 1; ; tries++) {
    const res = await fetch(API + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return res.json();
    if (tries === 4) throw new Error(`${method}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 1500 * tries));
  }
}

// { products: [[code, title]], cells: { measure: { code: thousands of dollars } } }
async function load() {
  const file = path.join(cache, `statcan_36100478_${YEAR}.json`);
  if (fs.existsSync(file) && !refresh) return JSON.parse(fs.readFileSync(file));
  const [meta] = await post('getCubeMetadata', [{ productId: TABLE }]);
  const members = (i) => meta.object.dimension[i].member.filter((m) => !m.terminated);
  const columns = members(3);
  const byCode = (c) => columns.find((m) => m.classificationCode === c).memberId;
  const households = columns.filter((m) => /^PEC/.test(m.classificationCode)
    && !/abroad|non-residents/.test(m.memberNameEn)).map((m) => m.memberId);
  // [supply 1 | use 2, purchaser price 1 | basic price 2, columns]
  const want = {
    output: [1, 2, [columns.find((m) => m.memberNameEn === 'Total industries').memberId]],
    imports: [1, 2, [byCode('INTIM000')]],
    exports: [2, 2, [byCode('INTEX000'), byCode('INTRX000')]],
    households: [2, 1, households],
  };
  const products = members(4);
  const codeOf = (m) => m.classificationCode || m.memberNameEn;
  const asks = [];
  for (const [key, [flow, price, cols]] of Object.entries(want)) {
    for (const col of cols) for (const p of products) {
      asks.push({ key, code: codeOf(p), coordinate: `1.${flow}.${price}.${col}.${p.memberId}.0.0.0.0.0` });
    }
  }
  const cells = Object.fromEntries(Object.keys(want).map((k) => [k, {}]));
  for (let i = 0; i < asks.length; i += 300) {
    const batch = new Map(asks.slice(i, i + 300).map((a) => [a.coordinate, a]));
    const got = await post('getDataFromCubePidCoordAndLatestNPeriods',
      [...batch.keys()].map((coordinate) => ({ productId: TABLE, coordinate, latestN: 4 })));
    for (const g of got) {
      if (g.status !== 'SUCCESS') continue; // a product and column that never meet have no series
      const a = batch.get(g.object.coordinate);
      const pt = g.object.vectorDataPoint.find((d) => d.refPer === `${YEAR}-01-01`);
      if (pt?.value == null) continue;
      if (pt.scalarFactorCode !== 3) throw new Error(`${a.coordinate}: not in thousands`);
      cells[a.key][a.code] = (cells[a.key][a.code] || 0) + pt.value;
    }
  }
  const out = { products: products.map((p) => [codeOf(p), p.memberNameEn]), cells };
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

// ---- crosswalk ---------------------------------------------------------------
// Product code → the NAPCS nodes it covers. It is counted at their lowest shared
// ancestor. A product whose nodes sit in different families is not placed.
const PLACED = {
  MPG111A08: '11422 11431', // "Fresh vegetables (except potatoes)": no pulse product exists apart from this one
  MPG111400: '11514', MPG111C00: '21311 21312',
  MPG212220: '15511', MPG212299: '15511 15523', // 212299 has group 155's title, but the other ores have their own lines
  MPG23B001: '622111 622112 622113 622115',
  MPG23B006: '622132 622133 622134', MPG23B007: '622135 622136 622137 622138 622139',
  MPG23B004: '622123 622124 622125 622126 622127 622128 622129',
  MPG23C209: '62322 62323', MPS23D000: '67211',
  MPG311402: '18351 18352', MPG311605: '17214 17215', MPG311903: '18341 18342',
  MPG31B001: '23111 23112 231132 231133 231151', MPG31B003: '23115',
  MPG321904: '47112 47113', MPG322209: '25215 47422', MPS323005: '68121 68122',
  MPG326102: '28231 47417', MPG326105: '28414 47416', MPG326109: '28412 47418',
  MPG327A02: '29113 41332 47431', MPG331100: '31111 31211', MPG331405: '32412',
  MPG332402: '345311 345312 34541', MPG332A02: '345313 46612',
  MPG333500: '34111 34551', MPG333609: '34511 34512',
  MPG334201: '36211', MPG334209: '36212', MPG335100: '38111 39131', MPG335301: '38122',
  MPG336111: '41111 41113', MPG336112: '41112 41114', MPG336202: '412122 41231',
  MPG339101: '36313 47511', MPG339909: '47513 47534 47542',
  MPS411000: '55111', MPS412000: '55112', MPS413000: '55113 55121', MPS414000: '55114',
  MPS415000: '55115', MPS416000: '55116', MPS417000: '55117', MPS418000: '55118 55119',
  MPS441000: '56151 56152 56153', MPS444000: '56181', MPS445000: '56111', MPS449000: '56131',
  MPS456000: '56171 56172', MPS457A00: '561611', MPS457210: '561612', MPS458000: '56121 56123 56124',
  MPS459A00: '56141 56142 56143 56191', MPS459BL0: '56113', MPS459BU0: '56113',
  MPS517001: '723311 723321', MPS517002: '723313 723323', MPS517004: '723312 723322',
  MPS518000: '75111',
  // Statistics Canada says the data to split finance the NAPCS way don't exist: group level only.
  MPS521000: '761', MPS5221A0: '761', MPS522B00: '761', MPS522200: '761', MPS52D009: '761',
  MPS523001: '761', MPS523005: '761', MPS523006: '761', MPS523007: '761', MPS52C009: '761',
  MPS526A00: '761', MPS52X001: '761', MPS52X002: '761', MPS52X003: '761',
  MPS524101: '762', MPS526111: '762',
  MPS524102: '76311', MPS524103: '76312', MPS524104: '76313', MPS524105: '76313 76314',
  MPS531101: '76411', MPS531102: '76421', MPS532A03: '58121 58122 58131', MPS551113: 'F7',
  MPS561700: '78122 78123',
  // Education is defined by program in NAPCS and by school in the source: group level only.
  MPS610001: '821', MPS610002: '821', MPS610003: '821', MPS610004: '821', MPS610009: '821',
  NNP610000: '821', NGS611100: '821', NGS611200: '821', NGS611300: '821',
  // Physicians, dentists, and labs have lines of their own, so the mixed ones go to the rest.
  MPS621A01: '81112', MPS62A000: '81161 81221', NNP621000: '81112 81161', NNP624000: '81221',
  NGS62A000: '81112 81161 81221', NGS622000: '=MPS622000', NGS623000: '=MPS623000',
  MPS71A004: '83131', MPS713A00: '83241', NNP710000: '831 832',
  MPS813000: '86141', NNP813A01: '86141', NNP813100: '86131', NNP813930: '86111',
  NGS911A00: '87111', NGS912000: '87121', NGS913000: '87131', NGS914000: '87141',
};
// Mostly one node, with a small part elsewhere. Counted whole at `at`; the other
// place is then treated as missing that money.
const HOME = {
  MPG325106: { at: '27112', also: '14511' },   // inorganic chemicals, plus nuclear fuel
  MPG23C504: { at: '62361', also: '622114' },  // mining works, plus mine buildings
};
// Entries with no buyer or no product: outside NAPCS by Statistics Canada's own account.
const IMPUTED = ['IMG111A09', 'IMG112008', 'IMS5311A0', 'IMS541502', 'IMS541702', 'IMS551001', 'IMS551002'];
// Real sales that name no product.
const VAGUE = ['MPS9A0000', 'MPS9B0000', 'NNP999999', 'MPS4A0002', 'MPS4A0003'];

// NAPCS keeps spare parts of machinery apart (group 351 and parts of 371 and 451);
// the source doesn't. Its machinery lines carry the parts: its 2023 imports for
// group 331 are $8.7B, against $4.9B in the merchandise trade table (12-10-0163).
// Parts nodes therefore have no figure, and the notes say so.

// ---- place -------------------------------------------------------------------
const tax = JSON.parse(fs.readFileSync(path.join(root, 'data/taxonomies/napcs-2022.json')));
const nodes = new Map(tax.nodes.map((n) => [n[0], n]));
const kids = new Map();
for (const n of tax.nodes) if (n[2]) kids.set(n[2], [...(kids.get(n[2]) || []), n[0]]);
const pathOf = (id) => { const p = []; for (let k = id; k; k = nodes.get(k)[2]) p.unshift(k); return p; };
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const byTitle = new Map();
for (const n of tax.nodes) if (n[1] >= 1 && !byTitle.has(squash(n[3]))) byTitle.set(squash(n[3]), n[0]);

const { products, cells } = await load();
const isProduct = (c) => /^(MPG|MPS|ENE|IMG|IMS|NNP|NGS)/.test(c);
const list = [];
let exact = 0;
for (const [code, title] of products) {
  if (!isProduct(code)) continue;
  const p = { code, title, covers: [], at: null };
  let hand = PLACED[code];
  if (hand?.startsWith('=')) hand = byTitle.get(squash(products.find((x) => x[0] === hand.slice(1))[1]));
  if (HOME[code]) { p.at = HOME[code].at; p.covers = [HOME[code].at, HOME[code].also]; }
  else if (hand) p.covers = hand.split(' ');
  else if (byTitle.has(squash(title))) { p.covers = [byTitle.get(squash(title))]; exact++; }
  else if (!IMPUTED.includes(code) && !VAGUE.includes(code)) throw new Error(`${code} "${title}" has no place`);
  for (const id of p.covers) if (!nodes.has(id)) throw new Error(`${code}: ${id} is not in the tree`);
  if (!p.at && p.covers.length) {
    const paths = p.covers.map(pathOf);
    for (let i = 0; paths.every((x) => x[i] && x[i] === paths[0][i]); i++) p.at = paths[0][i];
  }
  list.push(p);
}

const KEYS = ['output', 'households', 'imports', 'exports'];
// A node is left blank when more than this share of it could be sitting in a
// product line that straddles its border.
const LIMIT = 0.2;
const values = {};
KEYS.forEach((key, k) => {
  const sum = new Map(), missing = new Map();
  const add = (map, id, v) => map.set(id, (map.get(id) || 0) + v);
  for (const p of list) {
    const v = cells[key][p.code];
    if (v == null) continue;
    const inside = new Set(p.at ? pathOf(p.at) : []);
    for (const id of inside) add(sum, id, v);
    // Every node this product might also belong in: above and below what it covers.
    const maybe = new Set();
    const down = (id) => { maybe.add(id); (kids.get(id) || []).forEach(down); };
    // A family is our own heading, too broad to cast doubt on everything in it.
    for (const id of p.covers) { pathOf(id).forEach((x) => maybe.add(x)); if (nodes.get(id)[1] > 0) down(id); }
    for (const id of maybe) if (!inside.has(id)) add(missing, id, Math.abs(v));
  }
  // An only child is the same thing as its parent. Top-down order carries it on.
  for (const n of tax.nodes) {
    if (n[2] && sum.has(n[2]) && kids.get(n[2]).length === 1 && !sum.has(n[0])) {
      sum.set(n[0], sum.get(n[2])); missing.set(n[0], missing.get(n[2]) || 0);
    }
  }
  for (const [id, v] of sum) {
    if (process.argv.includes('--report') && nodes.get(id)[1] === 1 && (missing.get(id) || 0) > LIMIT * (v + (missing.get(id) || 0))) {
      console.log(`  ${key}: ${id} ${nodes.get(id)[3]} left out, placed ${v}, could be missing ${missing.get(id)}`);
    }
    if (v < 0 || (missing.get(id) || 0) > LIMIT * (v + (missing.get(id) || 0))) continue;
    (values[id] ??= KEYS.map(() => null))[k] = Math.round(v * 1000);
  }
});

// ---- checks ------------------------------------------------------------------
const expect = (what, got, want) => { if (got !== want) throw new Error(`${what}: ${got}, expected ${want}. The source changed: check before updating.`); };
const total = (key) => cells[key]['Total products'];
expect('output of all industries ($ thousands)', total('output'), 5227611615);
expect('imports ($ thousands)', total('imports'), 989773760);
expect('exports and re-exports ($ thousands)', total('exports'), 937435037 + 51116819);
expect('exact titles', exact, 346);
for (const key of KEYS) {
  const s = list.reduce((a, p) => a + (cells[key][p.code] || 0), 0);
  // Household columns also buy primary inputs (taxes) in no product, hence the looser test.
  if (Math.abs(s - total(key)) > total(key) * 0.001) console.warn(`  ${key}: products add to ${s}, published total ${total(key)}`);
}

const share = (key, f) => list.filter(f).reduce((a, p) => a + (cells[key][p.code] || 0), 0) / total(key);
for (const key of KEYS) {
  const pct = (f) => (share(key, f) * 100).toFixed(1) + '%';
  console.log(`${key}: placed ${pct((p) => p.at)}, imputed ${pct((p) => IMPUTED.includes(p.code))}, ` +
    `no named product ${pct((p) => VAGUE.includes(p.code))}, spans families ${pct((p) => !p.at && p.covers.length)}`);
}
if (process.argv.includes('--report')) {
  for (const n of tax.nodes) if (n[1] <= 1) console.log(n[0], n[3], JSON.stringify((values[n[0]] || []).map((v) => v == null ? null : +(v / 1e9).toFixed(2))));
}

const SRC = 'Statistics Canada, Table 36-10-0478-01, Supply and use tables, detail level';
// The Open Licence asks for this wording.
const ATTRIBUTION = `Adapted from ${SRC}, ${YEAR}. This does not constitute an endorsement by Statistics Canada of this product.`;
const base = { unit: 'cad', kind: 'sum', year: String(YEAR), source: SRC, sourceUrl: URL_TABLE, derived: true };
const measures = [
  { key: 'output', label: 'Made in Canada', ...base, note: 'What Canadian producers made, at the price the producer gets; shops and wholesalers count only for their markup, ' +
    'but steel counts as well as the car made from it. Public hospitals, schools, and offices count at what they cost to run, machinery includes its spare parts, and the rent homeowners would pay themselves is left out.' },
  { key: 'households', label: 'Bought by households', ...base, note: 'What people spent on each product in Canada, visitors included, at the price paid with taxes and shop markups. ' +
    'Leaves out what businesses and governments buy, and the rent homeowners would pay themselves.' },
  { key: 'imports', label: 'Imported', ...base, note: 'Goods and services bought from other countries, including goods later sent abroad again. Machinery includes its spare parts.' },
  { key: 'exports', label: 'Exported', ...base, note: 'Goods and services sold to other countries, at the price the producer gets, including imported goods sent abroad again. Machinery includes its spare parts.' },
];
const out = path.join(root, 'data/stats/napcs-2022.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ taxonomy: 'napcs-2022', place: 'Canada', defaultMeasure: 'output', attribution: ATTRIBUTION, measures, values }));
console.log(`wrote data/stats/napcs-2022.json: ${Object.keys(values).length} nodes, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
