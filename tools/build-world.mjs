/* Builds data/taxonomies/world.json and data/stats/world.json: the World Bank's
 * seven regions and the 217 economies in them, sized by GDP, people, jobs, trade
 * and government debt.   node tools/build-world.mjs
 *
 * Sources, all joined on ISO 3-letter codes:
 *   World Bank World Development Indicators  GDP, population, exports, imports (CC BY 4.0)
 *   ILO modelled estimates (ILOSTAT)         people employed (CC BY 4.0)
 *   IMF World Economic Outlook               government gross debt (IMF data terms)
 * Each measure is one year for every country. A country without that year is
 * null: no older figure is slipped in. Region rows are the World Bank's own
 * aggregates, which include its estimates for missing countries, so they can be
 * larger than the countries shown. Jobs and debt have no matching published
 * region totals, so those rows are left out and the app adds up what's there.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { cached, clean, root, writeTaxonomy } from './download.mjs';
import { readCsv } from './csv.mjs';

const WB = 'https://api.worldbank.org/v2';
const readJson = async (url, name) => JSON.parse(fs.readFileSync(await cached(url, name), 'utf8'));
const near = (got, want, what, tol = 0.02) =>
  assert(Math.abs(got / want - 1) < tol, `${what}: ${got}, expected about ${want}`);

// ---------- the tree ----------
const [, list] = await readJson(`${WB}/country?format=json&per_page=400`, 'wb-countries.json');
const countries = list.filter((c) => c.region.value !== 'Aggregates');
assert.equal(countries.length, 217, 'World Bank economies');
const regions = new Map(countries.map((c) => [c.region.id, clean(c.region.value)]));
assert.equal(regions.size, 7, 'World Bank regions');
const isRegion = new Set(regions.keys());
const isCountry = new Set(countries.map((c) => c.id));

// The list has one spelling error and an old spelling. It also still gives Burundi's
// old capital, and Equatorial Guinea has been moving its own, so those two are left out.
const SPELLING = { "Noum'ea": 'Noumea', Kiev: 'Kyiv' };
const capital = (c) => (['BDI', 'GNQ'].includes(c.id) ? '' : SPELLING[clean(c.capitalCity)] || clean(c.capitalCity));

const nodes = [];
for (const [id, title] of [...regions].sort((a, b) => a[1].localeCompare(b[1]))) {
  nodes.push([id, 0, null, title, id, null]);
  for (const c of countries.filter((x) => x.region.id === id).sort((a, b) => a.name.localeCompare(b.name))) {
    const facts = [capital(c) && `Capital: ${capital(c)}.`,
      c.incomeLevel.id !== 'INX' && `World Bank income group: ${clean(c.incomeLevel.value).toLowerCase()}.`];
    nodes.push([c.id, 1, id, clean(c.name), c.id, facts.filter(Boolean).join(' ') || null]);
  }
}
// "Singapore, capital of Singapore" gives the answer away.
const terms = countries.filter((c) => capital(c) && capital(c) !== clean(c.name)).map((c) => [capital(c), c.id]);
assert.equal(new Set(terms.map(([t]) => t)).size, terms.length, 'a capital listed twice');

const counts = writeTaxonomy({
  id: 'world',
  name: 'World Bank economies',
  label: 'Countries',
  whole: 'the world',
  fullName: 'World Bank country and region list',
  subject: 'countries',
  tagline: 'See which countries hold the world’s money, people and trade.',
  blurb: 'The World Bank sorts 217 countries and territories into seven regions. ' +
    'Learn who is where, or see how large each one is. Taiwan is not listed by itself.',
  termNoun: 'capital city',
  termNounPlural: 'capital cities',
  termExamples: ['Nairobi', 'Montevideo'],
  pools: [
    { kind: 'titles', label: 'Capital cities' },
    { kind: 'leaves', label: 'Country names' },
  ],
  defaultPool: ['leaves'],
  findPlaceholder: 'Find a country: Kenya, Viet Nam, Chile…',
  boardLevels: ['region', 'country'],
  skipTermsByDefault: [],
  example: { term: 'Nairobi', node: 'KEN' },
  source: 'World Bank country list (CC BY 4.0). Regions, names, capitals and income groups are the World Bank’s.',
  sourceUrl: 'https://datahelpdesk.worldbank.org/knowledgebase/articles/906519-world-bank-country-and-lending-groups',
  levels: [
    { key: 'region', name: 'Region', plural: 'regions', default: true },
    { key: 'country', name: 'Country', plural: 'countries', default: true },
  ],
  nodes,
  terms,
});
assert.deepEqual(counts, [7, 217]);

// ---------- sizes ----------
async function wdi(code, year) {
  const [info, rows] = await readJson(`${WB}/country/all/indicator/${code}?format=json&date=${year}&per_page=400`, `wb-${code}-${year}.json`);
  assert.equal(info.pages, 1, `${code}: more than one page`);
  const all = new Map(rows.filter((r) => r.value !== null).map((r) => [r.countryiso3code, r.value]));
  return { world: all.get('WLD'), get: (id) => all.get(id) ?? null };
}
const gdp = await wdi('NY.GDP.MKTP.CD', 2025);
const pop = await wdi('SP.POP.TOTL', 2025);
const perHead = await wdi('NY.GDP.PCAP.CD', 2025);
const exp = await wdi('NE.EXP.GNFS.CD', 2024);
const imp = await wdi('NE.IMP.GNFS.CD', 2024);

const ilo = new Map(readCsv(await cached('https://rplumber.ilo.org/data/indicator/?id=EMP_2EMP_SEX_AGE_NB_A&sex=SEX_T' +
  '&classif1=AGE_YTHADULT_YGE15&timefrom=2025&timeto=2025&type=both&format=.csv', 'ilo-employment-2025.csv'))
  .map((r) => [r.ref_area, Number(r.obs_value) * 1000]));

// The IMF's data service answers in SDMX-ML: a <Series> per country and indicator,
// one <Obs> per year. It writes Kosovo as KOS and West Bank and Gaza as WBG.
const IMF_CODES = { KOS: 'XKX', WBG: 'PSE' };
const weo = fs.readFileSync(await cached('https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.RES/WEO/+/*.NGDPD+GGXWDG_NGDP.A?lastNObservations=9', 'imf-weo-debt.xml'), 'utf8');
const imf = {};
for (const [, head, body] of weo.matchAll(/<Series ([^>]*[^/])>(.*?)<\/Series>/gs)) {
  const area = /COUNTRY="(\w+)"/.exec(head)[1];
  const item = /INDICATOR="(\w+)"/.exec(head)[1];
  const obs = [...body.matchAll(/<Obs ([^>]*)>/g)].find(([, o]) => /TIME_PERIOD="2024"/.test(o));
  const v = obs && /OBS_VALUE="([-\d.Ee]+)"/.exec(obs[1])?.[1];
  if (v != null) (imf[IMF_CODES[area] || area] ??= {})[item] = Number(v);
}
const debt = (id) => (imf[id]?.GGXWDG_NGDP != null && imf[id]?.NGDPD != null ? imf[id].GGXWDG_NGDP / 100 * imf[id].NGDPD : null);

const whole = (v) => (v == null ? null : Math.round(v));
const values = {};
for (const [id] of nodes) {
  const r = isRegion.has(id);
  values[id] = [gdp.get(id), pop.get(id), r ? null : ilo.get(id), exp.get(id), imp.get(id), r ? null : debt(id), perHead.get(id)].map(whole);
}

const total = (i) => countries.reduce((a, c) => a + (values[c.id][i] || 0), 0);
const have = (i) => countries.filter((c) => values[c.id][i] !== null).length;
near(gdp.world, 118.62e12, 'world GDP 2025');
near(pop.world, 8.216e9, 'world population 2025');
near(ilo.get('X01'), 3.6065e9, 'ILO world employment 2025');
near(exp.world, 32.58e12, 'world exports 2024');
near(imf.G001.NGDPD, 111.9e12, 'IMF world GDP 2024');
near(values.USA[0], gdp.get('USA'), 'US GDP');
near([...regions.keys()].reduce((a, r) => a + gdp.get(r), 0), gdp.world, 'regions add up to world GDP', 0.01);
near([...regions.keys()].reduce((a, r) => a + pop.get(r), 0), pop.world, 'regions add up to world population', 0.001);
['gdp', 'population', 'employment', 'exports', 'imports', 'debt', 'gdpPerPerson'].forEach((k, i) =>
  console.log(`  ${k}: ${have(i)} countries${i < 6 ? `, ${(total(i) / 1e9).toFixed(1)} billion` : ''}`));
for (const id of ilo.keys()) if (!isCountry.has(id) && !/^X/.test(id)) console.log(`  ILO area not on the World Bank list: ${id}`);

const wbSource = (code) => ({ source: `World Bank, World Development Indicators (${code})`, sourceUrl: `https://data.worldbank.org/indicator/${code}` });
// https://datahelpdesk.worldbank.org/knowledgebase/articles/114933-where-are-your-data-on-taiwan
// (East Asia's population is 23.3 million more than its listed countries: Taiwan.)
const inTotals = 'Taiwan is not listed by itself: the World Bank counts it only inside its totals, so it is part of what East Asia shows as not broken out.';
const leftOut = 'Taiwan is left out, because the World Bank does not list it by itself.';
const measures = [
  { key: 'gdp', label: 'GDP', unit: 'usd', kind: 'sum', year: '2025', ...wbSource('NY.GDP.MKTP.CD'),
    note: `The value of everything produced in a year, at market exchange rates. ${have(0)} of 217 have a 2025 figure; Cuba, North Korea and Syria are among those without. Region totals include World Bank estimates for missing countries. ${inTotals}` },
  { key: 'population', label: 'Population', unit: 'people', kind: 'sum', year: '2025', ...wbSource('SP.POP.TOTL'),
    note: `Everyone living there at midyear. Covers all 217 countries and territories. ${inTotals}` },
  { key: 'employment', label: 'People employed', unit: 'people', kind: 'sum', year: '2025',
    source: 'ILO modelled estimates, November 2026 (ILOSTAT)', sourceUrl: 'https://ilostat.ilo.org/data/',
    note: `Modelled estimates by the International Labour Organization, not counts. People aged 15 and over with a job, including the self-employed and family farmers. Covers ${have(2)} countries. Ukraine, Sudan, Afghanistan and Syria have no 2025 figure, so region totals are what is shown added up. ${leftOut} The ILO’s own world total is 3.61 billion.` },
  { key: 'exports', label: 'Exports', unit: 'usd', kind: 'sum', year: '2024', ...wbSource('NE.EXP.GNFS.CD'),
    note: `Goods and services sold abroad. Includes trade between countries in the same region and goods passing through hubs such as Singapore. We use 2024 because the United States and Japan have no 2025 figure yet. Covers ${have(3)} countries; Nigeria and Qatar are missing. ${inTotals}` },
  { key: 'imports', label: 'Imports', unit: 'usd', kind: 'sum', year: '2024', ...wbSource('NE.IMP.GNFS.CD'),
    note: `Goods and services bought from abroad. We use 2024 because the United States and Japan have no 2025 figure yet. Covers ${have(4)} countries; Nigeria and Qatar are missing. ${inTotals}` },
  { key: 'debt', label: 'Government debt', unit: 'usd', kind: 'sum', year: '2024', derived: true,
    source: 'International Monetary Fund, World Economic Outlook, our multiplication',
    sourceUrl: 'https://data.imf.org/en/datasets/IMF.RES:WEO',
    note: `What all levels of government owe, before subtracting what they own. We multiplied the IMF’s debt share of GDP by its GDP in dollars. Some 2024 figures are IMF staff estimates. Covers ${have(5)} countries. Region totals are what is shown added up. ${leftOut}` },
  { key: 'gdpPerPerson', label: 'GDP per person', unit: 'usd/person', kind: 'rate', weight: 'population', year: '2025', ...wbSource('NY.GDP.PCAP.CD'),
    note: 'GDP divided by population, at market exchange rates. It is not what people earn, and it ignores that prices are lower in poorer countries.' },
];
const out = path.join(root, 'data/stats/world.json');
fs.writeFileSync(out, JSON.stringify({
  taxonomy: 'world', place: 'World', defaultMeasure: 'gdp',
  attribution: 'Sources: World Bank, World Development Indicators (CC BY 4.0); ILO modelled estimates, ILOSTAT (CC BY 4.0); ' +
    'International Monetary Fund, World Economic Outlook, https://data.imf.org/en/datasets/IMF.RES:WEO (debt in dollars is our calculation).',
  measures, values,
}));
console.log(`wrote data/stats/world.json: ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
