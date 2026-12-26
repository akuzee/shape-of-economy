/* What the whole world trades, by product. Values are CEPII's BACI, which takes each
 * country's customs reports to the UN and settles the two sides' disagreements into one
 * figure per flow. The tree is the Harmonized System (2022): sections, chapters, and
 * 4-digit headings, with titles from the UK Integrated Online Tariff, whose first four
 * digits are the international ones. (The US tariff site refuses scripts, and the UN's
 * and WCO's own title lists don't come with a licence to republish.)
 *
 * The BACI zip is 300 MB and slow; it's downloaded once.   node tools/build-world-trade.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cache, cached, clean, root, writeTaxonomy } from './download.mjs';

const YEAR = 2024;
const VERSION = 'V202601';
const PAGE = 'https://www.cepii.fr/CEPII/en/bdd_modele/bdd_modele_item.asp?id=37';
const zip = await cached(`https://www.cepii.fr/DATA_DOWNLOAD/baci/data/BACI_HS22_${VERSION}.zip`, `baci_HS22_${VERSION}.zip`);

// ---------- values: sum every flow by heading ----------
// Aggregating 11 million rows takes a while, so the sums are cached beside the zip.
async function sums(year) {
  const file = path.join(cache, `baci_HS22_${VERSION}_${year}_by_product.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  const p = spawn('unzip', ['-p', zip, `BACI_HS22_Y${year}_${VERSION}.csv`]);
  const by = {};
  const exporters = {};
  let head = true;
  for await (const line of readline.createInterface({ input: p.stdout })) {
    if (head) { assert.equal(line.trim(), 't,i,j,k,v,q'); head = false; continue; }
    const [, i, , k, v, q] = line.split(',');
    const at = (by[k] ??= [0, 0, 0]);   // $1,000 · tons · $1,000 of flows that have a weight
    at[0] += +v;
    if (/\d/.test(q)) { at[1] += +q; at[2] += +v; }
    exporters[i] = (exporters[i] || 0) + +v;
  }
  const out = { by, exporters };
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}
const now = await sums(YEAR);
const total = Object.values(now.by).reduce((a, [v]) => a + v, 0) * 1000;

const heading = new Map();
for (const [k, [v, q, vq]] of Object.entries(now.by)) {
  assert.match(k, /^\d{6}$/);
  const h = heading.get(k.slice(0, 4)) || [0, 0, 0];
  heading.set(k.slice(0, 4), [h[0] + v * 1000, h[1] + q, h[2] + vq * 1000]);
}

// ---------- titles ----------
const TARIFF = 'https://www.trade-tariff.service.gov.uk/api/v2/';
fs.mkdirSync(path.join(cache, 'hs_uk'), { recursive: true });
const get = async (url, name) => JSON.parse(fs.readFileSync(await cached(TARIFF + url, 'hs_uk/' + name), 'utf8'));
const sections = (await get('sections', 'sections.json')).data.map((s) => s.attributes);

// The tariff site lowercases chemical formulas and marks subscripts with tags.
const tidy = (s) => clean(s.replace(/h<sub>3<\/sub>bo<sub>3<\/sub>/i, 'H3BO3').replace(/fe<sub>2<\/sub>o<sub>3<\/sub>/i, 'Fe2O3')
  .replace(/<sup>2<\/sup>/g, '²').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'));

// Legal titles run to 650 characters. Long ones are cut at a natural break; the full text goes in the definition.
const MAX = 110;
function shorten(full, max = MAX) {
  if (full.length <= max) return full;
  // Only break outside parentheses, so nothing is left hanging open.
  let depth = 0;
  const last = { ';': 0, ',': 0, ' ': 0 };
  for (let i = 0; i < max; i++) {
    if (full[i] === '(') depth++;
    else if (full[i] === ')') depth--;
    else if (!depth && full[i] in last) last[full[i]] = i;
  }
  const at = last[';'] > 15 ? last[';'] : last[','] > 40 ? last[','] : last[' '];
  return full.slice(0, at).replace(/( (of|or|and|with|the|for|in|by|to|a|not|than|whether))+$/, '') + '…';
}

const PLAIN = {
  S1: 'animals, meat, fish, milk, eggs, and honey',
  S2: 'plants, vegetables, fruit, coffee, grain, and seeds',
  S3: 'cooking oils, fats, and waxes',
  S4: 'processed food, drinks, and tobacco',
  S5: 'oil, gas, coal, ores, salt, stone, and cement',
  S6: 'chemicals, medicines, fertilizer, paint, cosmetics, and soap',
  S7: 'plastics and rubber',
  S8: 'hides, leather, fur, and bags',
  S9: 'wood, cork, and basketware',
  S10: 'wood pulp, paper, and printed books',
  S11: 'fabrics, carpets, and clothes',
  S12: 'shoes, hats, and umbrellas',
  S13: 'stone and cement goods, ceramics, and glass',
  S14: 'gold, silver, diamonds, and jewelry',
  S15: 'steel, copper, aluminum, other metals, and tools',
  S16: 'machines, computers, phones, chips, and other electronics',
  S17: 'cars, trucks, trains, planes, and ships',
  S18: 'medical, optical, and measuring instruments, clocks, and musical instruments',
  S19: 'weapons and ammunition',
  S20: 'furniture, lamps, toys, and other manufactured goods',
  S21: 'art and antiques',
  27: 'coal, oil, gas, fuels, and electricity',
  71: 'gold, silver, diamonds, and jewelry',
  84: 'machines, engines, and computers',
  85: 'phones, chips, batteries, wiring, and other electrical goods',
  87: 'cars, trucks, tractors, motorcycles, bicycles, and their parts',
  90: 'medical, optical, and measuring instruments',
  2709: 'crude oil',
  2710: 'gasoline, diesel, jet fuel, and other refined oil products',
  2711: 'natural gas, propane, and butane',
  3004: 'medicines packed for sale',
  3002: 'vaccines, blood products, and similar biological medicines',
  7108: 'gold that isn’t jewelry or coins',
  8471: 'computers and their drives and other units',
  8473: 'parts for computers and office machines',
  8517: 'phones and network equipment',
  8542: 'computer chips',
  8703: 'cars',
  8704: 'trucks',
  8708: 'car and truck parts',
};

const nodes = [];
const values = {};
const missing = new Set(heading.keys());
const fulls = new Map();
const add = (id, level, parent, raw, code, row) => {
  fulls.set(id, tidy(raw));
  nodes.push([id, level, parent, shorten(fulls.get(id)), code, null]);
  values[id] = [Math.round(row[0]), row[2] ? Math.round(row[1]) : null];   // no weight at all is not zero weight
};
const plus = (a, b) => a.map((x, i) => x + b[i]);
for (const s of sections) {
  const sid = 'S' + s.id;
  const at = nodes.length;
  let sum = [0, 0, 0];
  const mine = [];
  for (let c = +s.chapter_from; c <= Math.min(97, +s.chapter_to); c++) {
    if (c === 77) continue;   // reserved: there is no chapter 77
    const id = String(c).padStart(2, '0');
    const doc = await get('chapters/' + id, `ch${id}.json`);
    const list = doc.included.filter((x) => x.type === 'heading').map((x) => x.attributes)
      .filter((h) => h.producline_suffix === '80')   // 10 is a sub-chapter caption under the same code
      .map((h) => [h.goods_nomenclature_item_id.slice(0, 4), h.formatted_description])
      .filter(([h]) => heading.has(h));
    const chapter = list.reduce((a, [h]) => plus(a, heading.get(h)), [0, 0, 0]);
    sum = plus(sum, chapter);
    mine.push([id, 1, sid, doc.data.attributes.formatted_description, id, chapter]);
    for (const [h, title] of list) { mine.push([h, 2, id, title, h, heading.get(h)]); missing.delete(h); }
  }
  add(sid, 0, null, s.title, s.numeral, sum);
  for (const m of mine) add(...m);
  assert(nodes.length > at + 1);
}
// Two headings can shorten to the same words ("Men's or boys' suits…"); keep more of those until they differ.
for (let max = MAX + 20, twins = true; twins && max < 700; max += 20) {
  const seen = new Map();
  for (const n of nodes) if (n[1] === 2) seen.set(n[3], (seen.get(n[3]) || 0) + 1);
  twins = false;
  for (const n of nodes) {
    if (n[1] !== 2 || seen.get(n[3]) < 2 || n[3] === fulls.get(n[0])) continue;
    n[3] = shorten(fulls.get(n[0]), max);
    twins = true;
  }
}
for (const n of nodes) {
  n[5] = [PLAIN[n[0]] && `In plain words: ${PLAIN[n[0]]}.`, n[3] !== fulls.get(n[0]) && `Full title: ${fulls.get(n[0])}`]
    .filter(Boolean).join(' ') || null;
}
console.log('headings in BACI with no title:', [...missing].map((h) => `${h} $${(heading.get(h)[0] / 1e9).toFixed(1)}B`).join(', ') || 'none');
const got = nodes.filter((n) => n[1] === 0).reduce((a, n) => a + values[n[0]][0], 0);
assert(Math.abs(got / total - 1) < 0.001, `sections hold ${got} of ${total}`);
const weighed = [...heading.values()].reduce((a, h) => a + h[2], 0) / total;
assert.equal(Object.keys(now.exporters).length, 226, 'the note says 226');
assert(weighed > 0.985 && weighed < 0.995, 'the note says 1% has no weight');
// WTO, Global Trade Outlook 2025: world merchandise exports of $24.43 trillion in 2024. BACI runs a little lower.
assert(total > 22e12 && total < 25e12);
console.log(`total $${(total / 1e12).toFixed(2)}T, ${Object.keys(now.exporters).length} exporters, ${(weighed * 100).toFixed(1)}% of value has a weight`);

const tax = {
  id: 'world-trade', name: 'World trade', label: 'World trade',
  fullName: 'World goods trade by Harmonized System product (HS 2022)', subject: 'traded goods',
  tagline: 'Everything that crosses a border has a customs code.',
  blurb: 'Customs offices worldwide sort goods with the same Harmonized System. See what the world trades, from crude oil to computer chips.',
  termNoun: 'customs heading', termNounPlural: 'customs headings', fileNoun: 'customs heading',
  termExamples: ['Electronic integrated circuits', 'Vacuum cleaners'],
  pools: [{ kind: 'leaves', label: 'Heading names' }, { kind: 'groups', label: 'Section and chapter names (you also pick the layer)' }],
  defaultPool: ['leaves'], boardLevels: ['section', 'chapter', 'heading'],
  findPlaceholder: 'Find a product: coffee, footwear, motor cars…',
  catchAll: 'not elsewhere specified|^Miscellaneous |^Other ', skipTermsByDefault: [],
  example: { term: 'Electronic integrated circuits', node: '8542' },
  source: 'Harmonized System 2022 titles from the UK Integrated Online Tariff, under the Open Government Licence v3.0. Long titles are shortened, and the “in plain words” notes are ours.',
  sourceUrl: 'https://www.trade-tariff.service.gov.uk/browse',
  levels: [
    { key: 'section', name: 'Section', plural: 'sections', default: true },
    { key: 'chapter', name: 'Chapter', plural: 'chapters', default: true },
    { key: 'heading', name: 'Heading', plural: 'headings', default: true },
  ],
  nodes, terms: [],
};
writeTaxonomy(tax);

const measure = {
  unit: 'usd', kind: 'sum', year: String(YEAR), derived: true,
  source: `CEPII, BACI (HS 2022, version ${VERSION.slice(1)}), from UN Comtrade`, sourceUrl: PAGE,
};
const stats = {
  taxonomy: tax.id, place: 'World', defaultMeasure: 'value',
  attribution: 'World trade: CEPII, BACI, under the Etalab Open Licence 2.0; summed by product here.',
  measures: [
    { key: 'value', label: 'Traded between countries', ...measure,
      note: 'Goods sold from one country to another, trade inside the EU included, before shipping and insurance costs. Covers 226 exporting countries and territories; where buyer and seller report different amounts, CEPII estimates one. Services aren’t counted, and 2024 may still be revised.' },
    { key: 'weight', label: 'Weight', ...measure, unit: 'metric tons',
      note: 'How much the same goods weigh. Goods worth 1% of the total have no weight, so this is slightly low.' },
  ],
  values,
};
const out = path.join(root, 'data/stats/world-trade.json');
fs.writeFileSync(out, JSON.stringify(stats));
console.log(`wrote data/stats/world-trade.json, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
