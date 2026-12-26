/* Builds two small sections from the ILO's modelled estimates of world employment
 * (ILOSTAT, November 2026 edition, CC BY 4.0):
 *   world-industry    3 broad sectors → the ILO's groups → the 21 ISIC Rev. 4 sections
 *   world-occupation  3 skill levels → ISCO-08 major groups
 * node tools/build-world-jobs.mjs
 *
 * The trees are the ILO's own groupings and stop where its world figures stop: it
 * publishes nothing finer for the world. World value added comes from the World
 * Bank (CC BY 4.0) and exists only for the sectors and manufacturing.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { cached, root, writeTaxonomy } from './download.mjs';
import { readCsv } from './csv.mjs';

const YEAR = '2025';
const near = (got, want, what, tol = 0.02) =>
  assert(Math.abs(got / want - 1) < tol, `${what}: ${got}, expected about ${want}`);

async function world(indicator, name) {
  const rows = readCsv(await cached(`https://rplumber.ilo.org/data/indicator/?id=${indicator}&ref_area=X01` +
    `&timefrom=${YEAR}&timeto=${YEAR}&type=both&format=.csv`, name)).filter((r) => r.time === YEAR);
  const people = (code, sex) => {
    const r = rows.find((x) => x.classif1 === code && x.sex === sex);
    assert(r && r.obs_value !== '', `${indicator}: no ${code} ${sex}`);
    return Number(r.obs_value) * 1000;
  };
  return (code) => {
    const all = people(code, 'SEX_T');
    return [Math.round(all), Math.round((people(code, 'SEX_F') / all) * 1000) / 10];
  };
}
const eco = await world('EMP_2EMP_SEX_ECO_NB_A', 'ilo-world-industry-2025.csv');
const ocu = await world('EMP_2EMP_SEX_OCU_NB_A', 'ilo-world-occupation-2025.csv');
const TOTAL = eco('ECO_ISIC4_TOTAL')[0];
near(TOTAL, 3.6065e9, 'world employment');
assert.equal(ocu('OCU_ISCO08_TOTAL')[0], TOTAL);

const jobs = (what) => ({
  key: 'employment', label: 'People employed', unit: 'people', kind: 'sum', year: YEAR,
  source: `ILO modelled estimates, November 2026: employment by sex and ${what} (ILOSTAT)`, sourceUrl: 'https://ilostat.ilo.org/data/',
});
const women = (what) => ({
  ...jobs(what), key: 'women', label: 'Women’s share', unit: '%', kind: 'rate', weight: 'employment', rollup: true, derived: true,
  note: 'Women as a share of the people employed, from the same modelled estimates. Women are about 40% of all workers. Unpaid housework and care at home are not counted as employment.',
});
const MODELLED = 'Modelled estimates by the International Labour Organization, not a count. It fills gaps for countries without recent surveys, and leaves out some small islands. Counts people aged 15 and over by main job, including the self-employed and family farmers.';
const ATTRIBUTION = 'Source: ILO modelled estimates, ILOSTAT, International Labour Organization (CC BY 4.0).';

const levelSum = (nodes, values, ids) => ids.reduce((a, id) => a + values[id][0], 0);
function writeStats(stats) {
  const out = path.join(root, `data/stats/${stats.taxonomy}.json`);
  fs.writeFileSync(out, JSON.stringify(stats));
  console.log(`wrote data/stats/${stats.taxonomy}.json: ${Object.keys(stats.values).length} nodes`);
}
const POOLS = [
  { kind: 'leaves', label: 'Names of the smallest groups' },
  { kind: 'groups', label: 'Group names (you also pick the layer)' },
];

// ---------- world-industry ----------
// Titles are ISIC's for the sections and the ILO's for the groups above them.
// The explanations are ours, from the divisions inside each section.
const plain = (s) => s && `In plain words: ${s}`;
const INDUSTRY = [
  ['AGR', 0, null, 'Agriculture', 'A', 'ECO_SECTOR_AGR', 'farming, forestry and fishing.'],
  ['A', 2, 'AGR', 'Agriculture, forestry and fishing', 'A', 'ECO_ISIC4_A', 'growing crops, raising animals, logging, fishing and fish farming.'],
  ['IND', 0, null, 'Industry', 'B–F', 'ECO_SECTOR_IND', 'making things, building things, mining, and supplying power and water.'],
  ['C', 2, 'IND', 'Manufacturing', 'C', 'ECO_ISIC4_C', 'factories and workshops, from food and clothing to cars and chips.'],
  ['F', 2, 'IND', 'Construction', 'F', 'ECO_ISIC4_F', 'putting up buildings, roads and bridges, and trades such as plumbing and wiring.'],
  ['MEL', 1, 'IND', 'Mining and quarrying; electricity, gas and water supply', 'B, D, E', 'ECO_AGGREGATE_MEL', null],
  ['B', 2, 'MEL', 'Mining and quarrying', 'B', 'ECO_ISIC4_B', 'coal, oil, gas, metal ores, stone and sand.'],
  ['D', 2, 'MEL', 'Electricity, gas, steam and air conditioning supply', 'D', 'ECO_ISIC4_D', 'power stations, power lines and gas networks.'],
  ['E', 2, 'MEL', 'Water supply; sewerage, waste management and remediation activities', 'E', 'ECO_ISIC4_E', 'tap water, sewers, rubbish collection and recycling.'],
  ['SER', 0, null, 'Services', 'G–U', 'ECO_SECTOR_SER', 'everything else, from shops and transport to schools and government.'],
  ['MKT', 1, 'SER', 'Trade, transportation, accommodation and food, and business and administrative services', 'G–N', 'ECO_AGGREGATE_MKT', 'services that are mostly sold.'],
  ['G', 2, 'MKT', 'Wholesale and retail trade; repair of motor vehicles and motorcycles', 'G', 'ECO_ISIC4_G', 'shops, market stalls, wholesalers and car repair.'],
  ['H', 2, 'MKT', 'Transportation and storage', 'H', 'ECO_ISIC4_H', 'trucks, taxis, trains, ships, planes, warehouses and mail.'],
  ['I', 2, 'MKT', 'Accommodation and food service activities', 'I', 'ECO_ISIC4_I', 'hotels, restaurants, street food and bars.'],
  ['J', 2, 'MKT', 'Information and communication', 'J', 'ECO_ISIC4_J', 'software, telecoms, publishing, film and broadcasting.'],
  ['K', 2, 'MKT', 'Financial and insurance activities', 'K', 'ECO_ISIC4_K', 'banks, insurers and pension funds.'],
  ['L', 2, 'MKT', 'Real estate activities', 'L', 'ECO_ISIC4_L', 'selling, renting out and managing property.'],
  ['M', 2, 'MKT', 'Professional, scientific and technical activities', 'M', 'ECO_ISIC4_M', 'law, accounting, consulting, engineering, research, advertising and vets.'],
  ['N', 2, 'MKT', 'Administrative and support service activities', 'N', 'ECO_ISIC4_N', 'cleaning, security, temp agencies, travel agencies and equipment rental.'],
  ['PUB', 1, 'SER', 'Public administration, community, social and other services and activities', 'O–U', 'ECO_AGGREGATE_PUB', 'government, schools, health care, and personal and household services.'],
  ['O', 2, 'PUB', 'Public administration and defence; compulsory social security', 'O', 'ECO_ISIC4_O', 'government offices, courts, police, and the military.'],
  ['P', 2, 'PUB', 'Education', 'P', 'ECO_ISIC4_P', 'schools, universities and training, public or private.'],
  ['Q', 2, 'PUB', 'Human health and social work activities', 'Q', 'ECO_ISIC4_Q', 'hospitals, clinics, care homes and social work.'],
  ['R', 2, 'PUB', 'Arts, entertainment and recreation', 'R', 'ECO_ISIC4_R', 'performers, museums, sports, gyms and gambling.'],
  ['S', 2, 'PUB', 'Other service activities', 'S', 'ECO_ISIC4_S', 'hairdressers, laundries, repair of household goods, unions and religious groups.'],
  ['T', 2, 'PUB', 'Activities of households as employers; undifferentiated goods- and services-producing activities of households for own use', 'T', 'ECO_ISIC4_T', 'cleaners, nannies and other staff hired by a household, and households producing for their own use.'],
  ['U', 2, 'PUB', 'Activities of extraterritorial organizations and bodies', 'U', 'ECO_ISIC4_U', 'embassies and international bodies such as the United Nations.'],
];
{
  const counts = writeTaxonomy({
    id: 'world-industry',
    name: 'ISIC Rev. 4 sections',
    label: 'World jobs by industry',
    whole: 'the world',
    fullName: 'International Standard Industrial Classification, Rev. 4, sections, as grouped by the ILO',
    subject: 'industries',
    tagline: 'See what the world’s 3.6 billion workers do for a living.',
    blurb: 'ISIC is the United Nations list of industries. It has 21 sections, and the International Labour Organization ' +
      'sorts them into agriculture, industry and services. Learn the sections, or see where the world works.',
    termNoun: 'industry section',
    termNounPlural: 'industry sections',
    termExamples: ['Manufacturing', 'Education'],
    pools: POOLS,
    defaultPool: ['leaves', 'groups'],
    findPlaceholder: 'Find an industry: construction, education, mining…',
    boardLevels: ['sector', 'group', 'section'],
    catchAll: '^Other ',
    skipTermsByDefault: [],
    example: { term: 'Education', node: 'P' },
    source: 'United Nations, ISIC Rev. 4 section names, in the groups the ILO uses. Explanations marked “In plain words” are ours.',
    sourceUrl: 'https://unstats.un.org/unsd/classifications/Econ/isic',
    levels: [
      { key: 'sector', name: 'Broad sector', plural: 'broad sectors', default: true },
      { key: 'group', name: 'Group', plural: 'groups', default: true },
      { key: 'section', name: 'Section', plural: 'sections', default: true },
    ],
    nodes: INDUSTRY.map(([id, level, parent, title, code, , def]) => [id, level, parent, title, code, plain(def)]),
    terms: [],
  });
  assert.deepEqual(counts, [3, 3, 21]);

  const wb = async (code) => {
    const file = await cached(`https://api.worldbank.org/v2/country/WLD/indicator/${code}?format=json&date=2024`, `wb-world-${code}-2024.json`);
    const v = JSON.parse(fs.readFileSync(file, 'utf8'))[1][0].value;
    assert(v > 0, `${code}: no world value`);
    return Math.round(v);
  };
  const added = {
    AGR: await wb('NV.AGR.TOTL.CD'), IND: await wb('NV.IND.TOTL.CD'), C: await wb('NV.IND.MANF.CD'), SER: await wb('NV.SRV.TOTL.CD'),
  };
  added.A = added.AGR;
  // UN National Accounts has 4.54, 28.70 and 73.23 trillion for the same year.
  near(added.AGR, 4.587e12, 'agriculture value added'); near(added.IND, 29.12e12, 'industry value added');
  near(added.SER, 73.71e12, 'services value added');

  const values = Object.fromEntries(INDUSTRY.map(([id, , , , , code]) => {
    const [n, w] = eco(code);
    return [id, [n, added[id] ?? null, w]];
  }));
  for (const [id] of INDUSTRY) {
    const kids = INDUSTRY.filter((n) => n[2] === id).map((n) => n[0]);
    if (kids.length) near(levelSum(INDUSTRY, values, kids), values[id][0], `sections of ${id}`, 1e-6);
  }
  near(levelSum(INDUSTRY, values, ['AGR', 'IND', 'SER']), TOTAL, 'three sectors', 1e-6);
  writeStats({
    taxonomy: 'world-industry', place: 'World', defaultMeasure: 'employment',
    attribution: `${ATTRIBUTION} Value added: World Bank, World Development Indicators (CC BY 4.0).`,
    measures: [
      { ...jobs('economic activity'), note: MODELLED },
      { key: 'valueAdded', label: 'Value added', unit: 'usd', kind: 'sum', year: '2024',
        source: 'World Bank, World Development Indicators (NV.AGR.TOTL.CD, NV.IND.TOTL.CD, NV.IND.MANF.CD, NV.SRV.TOTL.CD)',
        sourceUrl: 'https://data.worldbank.org/indicator/NV.SRV.TOTL.CD',
        note: 'What each sector adds to world GDP, at market exchange rates. Published for the world only for the three sectors and manufacturing. The three add up to about 4% less than world GDP, mostly because taxes on products are not in any sector. One year earlier than the jobs figures.' },
      women('economic activity'),
    ],
    values,
  });
}

// ---------- world-occupation ----------
const OCCUPATION = [
  ['L34', 0, null, 'High skill (levels 3 and 4)', '1–3', 'OCU_SKILL_L34', 'jobs that usually need a degree or other long training.'],
  ['1', 1, 'L34', 'Managers', '1', 'OCU_ISCO08_1', 'people who run companies, governments, departments, shops and hotels.'],
  ['2', 1, 'L34', 'Professionals', '2', 'OCU_ISCO08_2', 'teachers, doctors, nurses, engineers, lawyers, accountants and software developers.'],
  ['3', 1, 'L34', 'Technicians and associate professionals', '3', 'OCU_ISCO08_3', 'people who support professionals, such as technicians, sales agents and bookkeepers.'],
  ['L2', 0, null, 'Medium skill (level 2)', '4, 5, 7, 8', 'OCU_SKILL_L2', 'jobs that usually need secondary school or training on the job.'],
  ['4', 1, 'L2', 'Clerical support workers', '4', 'OCU_ISCO08_4', 'office clerks, secretaries, bank tellers and stock clerks.'],
  ['5', 1, 'L2', 'Service and sales workers', '5', 'OCU_ISCO08_5', 'shop and market sellers, cooks, waiters, hairdressers, carers and guards.'],
  ['7', 1, 'L2', 'Craft and related trades workers', '7', 'OCU_ISCO08_7', 'builders, mechanics, electricians, tailors, bakers and printers.'],
  ['8', 1, 'L2', 'Plant and machine operators, and assemblers', '8', 'OCU_ISCO08_8', 'drivers, factory machine operators and assembly workers.'],
  ['L1', 0, null, 'Low skill (level 1), with skilled farm work', '6, 9', 'OCU_SKILL_L1', 'farmers and people doing simple manual work. The ILO publishes the two only together for the world, though it rates skilled farming as medium skill.'],
  ['6', 1, 'L1', 'Skilled agricultural, forestry and fishery workers', '6', null, 'farmers, foresters and fishers, including those who mostly feed their own families.'],
  ['9', 1, 'L1', 'Elementary occupations', '9', null, 'cleaners, labourers on farms, building sites and in factories, kitchen helpers, street sellers and waste collectors.'],
];
{
  const counts = writeTaxonomy({
    id: 'world-occupation',
    name: 'ISCO-08 major groups',
    label: 'World jobs by occupation',
    whole: 'the world',
    fullName: 'International Standard Classification of Occupations 2008, major groups, by ILO skill level',
    subject: 'occupations',
    tagline: 'See what kind of work the world does.',
    blurb: 'The International Labour Organization sorts every job into ten major groups. Nine are here, by skill level. ' +
      'The tenth, the armed forces, has no world figure of its own.',
    termNoun: 'occupation group',
    termNounPlural: 'occupation groups',
    termExamples: ['Managers', 'Clerical support workers'],
    pools: POOLS,
    defaultPool: ['leaves', 'groups'],
    findPlaceholder: 'Find a group: managers, clerical, farm workers…',
    boardLevels: ['skill', 'major'],
    skipTermsByDefault: [],
    example: { term: 'Professionals', node: '2' },
    source: 'International Labour Organization, ISCO-08 major groups and skill levels. Explanations marked “In plain words” are ours.',
    sourceUrl: 'https://ilostat.ilo.org/methods/concepts-and-definitions/classification-occupation/',
    levels: [
      { key: 'skill', name: 'Skill level', plural: 'skill levels', default: true },
      { key: 'major', name: 'Major group', plural: 'major groups', default: true },
    ],
    nodes: OCCUPATION.map(([id, level, parent, title, code, , def]) => [id, level, parent, title, code, plain(def)]),
    terms: [],
  });
  assert.deepEqual(counts, [3, 9]);

  const values = Object.fromEntries(OCCUPATION.filter((n) => n[5]).map((n) => [n[0], ocu(n[5])]));
  // ILOSTAT's code 96 is groups 9 and 6 as one figure, and is the whole low-skill row.
  assert.deepEqual(ocu('OCU_ISCO08_96'), values.L1, 'the merged cell');
  near(levelSum(OCCUPATION, values, ['1', '2', '3']), values.L34[0], 'high skill', 1e-6);
  near(levelSum(OCCUPATION, values, ['4', '5', '7', '8']), values.L2[0], 'medium skill', 1e-6);
  near(levelSum(OCCUPATION, values, ['L34', 'L2', 'L1']), TOTAL, 'three skill levels', 1e-6);
  writeStats({
    taxonomy: 'world-occupation', place: 'World', defaultMeasure: 'employment', attribution: ATTRIBUTION,
    measures: [
      { ...jobs('occupation'), note: `${MODELLED} The nine groups add up to all jobs. The ILO gives no separate world figure for the armed forces.` },
      women('occupation'),
    ],
    combined: [{ code: 'L1', title: 'Elementary occupations and skilled agricultural, forestry and fishery workers', parent: 'L1', nodes: ['6', '9'], values: values.L1 }],
    values,
  });
}
