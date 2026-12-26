/* Sizes for NAICS 2022 → data/stats/naics-2022.json
 *
 *   node tools/build-stats-naics-2022.mjs [--refresh]
 *
 * One source per measure, so shares inside a measure always compare like with like.
 * All are U.S. government works in the public domain.
 *   BLS QCEW 2025              jobs and total pay, private and government, every level
 *   BEA GDP by industry 2025   value added, sectors and those subsectors BEA shows separately
 *   2022 Economic Census       revenue, and the four largest firms' share of it
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readSheet } from './xlsx.mjs';
import { readCsv } from './csv.mjs';
import { cached, root } from './download.mjs';

const refresh = process.argv.includes('--refresh');
const CENSUS = 'https://www2.census.gov/programs-surveys/economic-census/data/2022/sector00/';
const [qcewFile, beaFile, basicZip, concenZip, bridgeFile] = [
  await cached('https://data.bls.gov/cew/data/api/2025/a/area/US000.csv', 'naics_qcew_2025_US000.csv', { refresh }),
  await cached('https://apps.bea.gov/industry/Release/XLS/GDPxInd/ValueAdded.xlsx', 'naics_bea_ValueAdded.xlsx', { refresh }),
  await cached(CENSUS + 'EC2200BASIC.zip', 'naics_EC2200BASIC.zip', { refresh }),
  await cached(CENSUS + 'EC2200SIZECONCEN.zip', 'naics_EC2200SIZECONCEN.zip', { refresh }),
  await cached('https://www.census.gov/naics/concordances/2022_to_2017_NAICS.xlsx', 'naics_2022_to_2017_NAICS.xlsx', { refresh }),
];

const tax = JSON.parse(fs.readFileSync(path.join(root, 'data/taxonomies/naics-2022.json')));
const nodes = new Map(tax.nodes.map((n) => [n[0], n]));
const kids = new Map();
for (const [id, , parent] of tax.nodes) kids.set(parent, [...(kids.get(parent) ?? []), id]);
const childrenOf = (id) => kids.get(id) ?? [];
const parentOf = (id) => nodes.get(id)[2];

function check(what, got, want) {
  if (got !== want) throw new Error(`${what}: got ${got}, expected ${want}. The source changed; review before updating.`);
}

// ---- BLS QCEW: jobs and pay ------------------------------------------------
// The national file has one row per ownership (1 federal, 2 state, 3 local, 5 private)
// and no all-owners row below the national total, so owners are added here.
const OWNERS = ['1', '2', '3', '5'];
const FIELDS = ['annual_avg_emplvl', 'total_annual_wages'];
const cells = new Map();
const ownerTotal = new Map();
let nation;
for (const r of readCsv(qcewFile)) {
  if (r.agglvl_code === '10') nation = r;
  if (r.agglvl_code === '11') ownerTotal.set(r.own_code, r);
  // 14-18 = sector to 6 digits. BLS splits some construction codes (238111/238112)
  // that NAICS doesn't have; those rows never match a node.
  if (+r.agglvl_code >= 14 && +r.agglvl_code <= 18) cells.set(`${r.industry_code}/${r.own_code}`, r);
}
check('QCEW jobs', +nation.annual_avg_emplvl, 155732363);
check('QCEW pay', +nation.total_annual_wages, 12259226899972);

// A withheld cell is published as 0 with an N flag. The published parent and siblings
// still cap how big it can be: parent minus everything known beside it.
const hidden = (c) => c?.disclosure_code === 'N';
function atLeast(id, own, f) {
  const c = cells.get(`${id}/${own}`);
  if (!c) return 0;
  return hidden(c) ? childrenOf(id).reduce((a, k) => a + atLeast(k, own, f), 0) : +c[f];
}
function atMost(id, own, f) {
  const c = cells.get(`${id}/${own}`);
  if (!c) return 0;
  if (!hidden(c)) return +c[f];
  const p = parentOf(id);
  const beside = p ? childrenOf(p) : [...childrenOf(null), '99'];   // 99 = unclassified
  const top = p ? atMost(p, own, f) : +ownerTotal.get(own)[f];
  return top - beside.reduce((a, s) => a + (s === id ? 0 : atLeast(s, own, f)), 0);
}

const MAX_HIDDEN = 0.05;
const qcew = new Map();
const tooHidden = [];
for (const id of nodes.keys()) {
  // BLS doesn't split most 5-digit construction codes into the official "…0" code;
  // with one child, the child is the parent.
  let src = id;
  while (!OWNERS.some((o) => cells.has(`${src}/${o}`)) && parentOf(src) && childrenOf(parentOf(src)).length === 1) src = parentOf(src);
  const own = OWNERS.filter((o) => cells.has(`${src}/${o}`));
  if (!own.length) continue;
  // Railroads have their own insurance system, so QCEW sees about 1,400 rail jobs.
  if (id.startsWith('482')) continue;
  if (hidden(cells.get(`${src}/5`))) throw new Error(`${id}: private jobs withheld`);
  const known = FIELDS.map((f) => own.reduce((a, o) => a + atLeast(src, o, f), 0));
  const missing = FIELDS.map((f) => own.filter((o) => hidden(cells.get(`${src}/${o}`))).reduce((a, o) => a + atMost(src, o, f) - atLeast(src, o, f), 0));
  if (missing.some((m, i) => m > known[i] * MAX_HIDDEN)) { tooHidden.push(id); continue; }
  qcew.set(id, known);
}

// ---- BEA: value added ------------------------------------------------------
// Line titles → NAICS, only where a line is exactly one node. BEA merges many
// subsectors (311 with 312, 111 with 112); those stay unpublished here.
const BEA = {
  'Agriculture, forestry, fishing, and hunting': '11', 'Mining': '21', 'Oil and gas extraction': '211',
  'Mining, except oil and gas': '212', 'Support activities for mining': '213', 'Utilities': '22',
  'Construction': '23', 'Manufacturing': '31-33', 'Wood products': '321', 'Nonmetallic mineral products': '327',
  'Primary metals': '331', 'Fabricated metal products': '332', 'Machinery': '333',
  'Computer and electronic products': '334', 'Electrical equipment, appliances, and components': '335',
  'Furniture and related products': '337', 'Miscellaneous manufacturing': '339', 'Paper products': '322',
  'Printing and related support activities': '323', 'Petroleum and coal products': '324', 'Chemical products': '325',
  'Plastics and rubber products': '326', 'Wholesale trade': '42', 'Retail trade': '44-45',
  'Transportation and warehousing': '48-49', 'Air transportation': '481', 'Rail transportation': '482',
  'Water transportation': '483', 'Truck transportation': '484', 'Transit and ground passenger transportation': '485',
  'Pipeline transportation': '486', 'Warehousing and storage': '493', 'Information': '51',
  'Motion picture and sound recording industries': '512', 'Finance and insurance': '52',
  'Securities, commodity contracts, and investments': '523', 'Insurance carriers and related activities': '524',
  'Funds, trusts, and other financial vehicles': '525', 'Real estate and rental and leasing': '53', 'Real estate': '531',
  'Professional, scientific, and technical services': '54', 'Legal services': '5411',
  'Computer systems design and related services': '5415', 'Management of companies and enterprises': '55',
  'Administrative and waste management services': '56', 'Administrative and support services': '561',
  'Waste management and remediation services': '562', 'Educational services': '61',
  'Health care and social assistance': '62', 'Ambulatory health care services': '621', 'Hospitals': '622',
  'Nursing and residential care facilities': '623', 'Social assistance': '624',
  'Arts, entertainment, and recreation': '71', 'Amusements, gambling, and recreation industries': '713',
  'Accommodation and food services': '72', 'Accommodation': '721', 'Food services and drinking places': '722',
  'Other services, except government': '81',
};
const beaSheet = readSheet(beaFile, 10);
check('BEA table', String(beaSheet[0][0]), 'Value Added by Industry');
const beaHead = beaSheet.find((r) => r[0] === 'Line');
const beaCol = beaHead.findIndex((y) => String(y) === '2025');
const beaLine = new Map(beaSheet.filter((r) => Number.isFinite(+r[0]) && r[1]).map((r) => [String(r[1]).trim(), +r[beaCol] * 1e6]));
const line = (title) => {
  if (!Number.isFinite(beaLine.get(title))) throw new Error(`BEA line missing: ${title}`);
  return beaLine.get(title);
};
check('BEA GDP', line('Gross domestic product'), 30861292e6);
const va = new Map(Object.entries(BEA).map(([title, id]) => [id, line(title)]));
// 336 is BEA's two transportation-equipment lines and nothing else.
va.set('336', line('Motor vehicles, bodies and trailers, and parts') + line('Other transportation equipment'));

// BEA is still on NAICS 2017. A line is usable only if the 2022 revision moved nothing
// across that code's edge (it did for every retail subsector and most of information).
const inside = (code, id) => (id.includes('-')
  ? +code.slice(0, 2) >= +id.slice(0, 2) && +code.slice(0, 2) <= +id.slice(3)
  : code.startsWith(id));
for (const r of readSheet(bridgeFile)) {
  const [now, before] = [String(r[0] ?? ''), String(r[2] ?? '')];
  if (!/^\d{6}$/.test(now) || !/^\d{6}$/.test(before)) continue;
  for (const id of va.keys()) if (inside(now, id) !== inside(before, id)) throw new Error(`BEA ${id} changed in 2022: ${before} → ${now}`);
}
const sectorSum = childrenOf(null).reduce((a, id) => a + (va.get(id) ?? 0), 0);
if (Math.abs(sectorSum - line('Private industries')) > 20e6) throw new Error('BEA sectors do not add to private industries');

// ---- Economic Census: revenue and concentration ----------------------------
// Pipe-delimited, 1.1 GB unzipped; national rows come first, so stop after them.
async function census(zip, member, keep) {
  const child = spawn('unzip', ['-p', zip, member], { stdio: ['ignore', 'pipe', 'ignore'] });
  const rows = [];
  let head;
  for await (const l of createInterface({ input: child.stdout })) {
    const f = l.split('|');
    if (!head) { head = f.map((h) => h.replace('#', '')); continue; }
    if (f[0] !== '01') break;
    const r = Object.fromEntries(head.map((h, i) => [h, f[i]]));
    if (r.GEO_ID === '0100000US' && r.TYPOP === '00' && keep(r)) rows.push(r);
  }
  child.kill();
  return rows;
}
const published = (r, k) => (r[k + '_F'] || r[k] === '' ? null : +r[k]);

const revenue = new Map();
for (const r of await census(basicZip, 'EC2200BASIC.dat', (r) => r.TAXSTAT === '00')) {
  const v = published(r, 'RCPTOT');
  if (nodes.has(r.NAICS2022) && v !== null) revenue.set(r.NAICS2022, v * 1000);
}
check('Census manufacturing revenue', revenue.get('31-33'), 7048663670e3);
check('Census retail revenue', revenue.get('44-45'), 6974691329e3);

const top4 = new Map();
for (const r of await census(concenZip, 'EC2200SIZECONCEN.dat', (r) => r.CONCENFI === '604')) {
  const v = published(r, 'VAL_PCT');
  if (nodes.has(r.NAICS2022) && v !== null) top4.set(r.NAICS2022, v);
}
check('Mining top-4 share', top4.get('21'), 21.3);

// ---- Write -----------------------------------------------------------------
const trillions = (v) => `$${(v / 1e12).toFixed(1)} trillion`;
const BLS = { year: '2025', source: 'BLS Quarterly Census of Employment and Wages, annual averages', sourceUrl: 'https://www.bls.gov/cew/' };
const EC = { year: '2022', source: 'U.S. Census Bureau, 2022 Economic Census' };
const measures = [
  { key: 'employment', label: 'Jobs', unit: 'jobs', kind: 'sum', ...BLS, derived: true,
    note: 'Jobs on private and government payrolls, so public school teachers count under education. ' +
      'Leaves out the self-employed, the armed forces, railroads, and many farm and religious workers. ' +
      'We added the owner types together. Where BLS withholds a government figure, the total may be up to 5% low.' },
  { key: 'valueAdded', label: 'Value added', unit: 'usd', kind: 'sum', year: '2025',
    source: 'BEA, GDP by Industry', sourceUrl: 'https://www.bea.gov/data/gdp/gdp-industry',
    note: 'What an industry adds on top of what it buys from others. Nothing is counted twice, so private industries and government add up to GDP. ' +
      `Government is not shown: BEA puts its ${trillions(line('Government'))} in one lump that includes public schools, so education here is private only. ` +
      `Real estate includes ${trillions(line('Housing'))} for housing, much of it rent that homeowners are counted as paying themselves.` },
  { key: 'revenue', label: 'Revenue', unit: 'usd', kind: 'sum', ...EC, sourceUrl: 'https://data.census.gov/table/ECNBASIC2022.EC2200BASIC',
    note: 'Sales, shipments or receipts of businesses with employees. The same goods count again at the factory, the wholesaler and the shop, so wholesale looks huge. ' +
      'Leaves out farms, railroads, the post office, schools and colleges, religious groups and government offices.' },
  { key: 'pay', label: 'Total pay', unit: 'usd', kind: 'sum', ...BLS, derived: true,
    note: 'All wages and salaries paid in the year, with bonuses, tips and stock options, for the same jobs as the Jobs figure.' },
  { key: 'top4', label: 'Share held by the four largest firms', unit: '%', kind: 'rate', weight: 'revenue', rollup: false, ...EC,
    sourceUrl: 'https://data.census.gov/table/ECNSIZE2022.EC2200SIZECONCEN',
    note: 'Percent of the industry\'s U.S. revenue that goes to its four biggest companies. National figures, so a single town can be far more concentrated.' },
];
const values = {};
for (const id of nodes.keys()) {
  const row = [qcew.get(id)?.[0], va.get(id), revenue.get(id), qcew.get(id)?.[1], top4.get(id)].map((v) => v ?? null);
  if (row.some((v) => v !== null)) values[id] = row;
}
const out = path.join(root, 'data/stats/naics-2022.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ taxonomy: tax.id, place: 'United States', defaultMeasure: 'employment', measures, values }));
console.log(`wrote ${path.relative(root, out)}: ${Object.keys(values).length} nodes, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
console.log(`jobs and pay left out, too much withheld (${tooHidden.length}): ${tooHidden.join(' ')}`);
