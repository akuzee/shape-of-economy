/* How people spend their time: BLS American Time Use Survey, table A-1.
 * Writes data/taxonomies/atus.json and data/stats/atus.json.
 *   node tools/build-atus.mjs
 *
 * BLS publishes A-1 only as a PDF, but its flat files hold the same estimates:
 * tu.actcode gives A-1's rows, order and indent (display_level, 0 = not in A-1),
 * tu.series maps activity + sex + statistic to a series, tu.data has the values.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { cached, clean, root, writeTaxonomy } from './download.mjs';

const YEAR = '2025';
const BASE = 'https://download.bls.gov/pub/time.series/tu/';
const TABLE = `https://www.bls.gov/tus/tables/a1-${YEAR}.pdf`;
const NOTE = 'https://www.bls.gov/news.release/atus.tn.htm';
const ID = 'atus';

const file = Object.fromEntries(await Promise.all(['tu.actcode', 'tu.series', 'tu.data.0.Current']
  .map(async (f) => [f, await cached(BASE + f, 'atus_' + f)])));
const noteFile = await cached(NOTE, 'atus_technical_note.htm');

async function* tsv(name) {
  const lines = readline.createInterface({ input: fs.createReadStream(file[name]), crlfDelay: Infinity });
  let head = null;
  for await (const l of lines) {
    const r = l.split('\t').map((x) => x.trim());
    if (!head) head = r; else yield Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']));
  }
}

// ---------- the tree ----------
const rows = [];
for await (const r of tsv('tu.actcode')) if (+r.display_level > 0) rows.push(r);
rows.sort((a, b) => a.sort_sequence - b.sort_sequence);

const nodes = [];
const line = [];
for (const r of rows) {
  const level = +r.display_level - 1;
  line.length = level;
  if (level && !line[level - 1]) throw new Error(`${r.actcode_code}: skips a level`);
  // Every major group includes its travel; the note says so once.
  const title = clean(r.actcode_text).replace(/ \(includes [^)]*\)$/, '');
  nodes.push([r.actcode_code, level, level ? line[level - 1] : null, title, '', null]);
  line[level] = r.actcode_code;
}
const byId = new Map(nodes.map((n) => [n[0], n]));

// ---------- definitions: the technical note, word for word ----------
const note = clean(fs.readFileSync(noteFile, 'utf8').replace(/<[^>]*>/g, ' ')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, '’').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' '));
if (!note.includes(`in ${YEAR}, people in the United States`)) throw new Error('the technical note is for another year');
const part = note.slice(note.indexOf('Major activity category definitions The following'), note.indexOf('Processing and estimation', note.indexOf('Major activity category definitions The following')));
const between = (from, to, keep = false) => {
  const a = part.indexOf(from);
  const b = to ? part.indexOf(to, a + from.length) : part.length;
  if (a < 0 || b < 0) throw new Error(`technical note: "${a < 0 ? from : to}" not found`);
  const t = part.slice(keep ? a : a + from.length, b).trim();
  return t[0].toUpperCase() + t.slice(1);
};
const define = (id, text) => { byId.get(id)[5] = text; };
{
  // Each major group's paragraphs start with its name and a period, in A-1's order.
  const majors = nodes.filter((n) => n[1] === 0);
  const at = majors.map((n) => ({ n, i: part.indexOf(` ${n[3]}. `) })).sort((a, b) => a.i - b.i);
  for (const { n, i } of at) if (i < 0) throw new Error(`no definition for ${n[3]}`);
  at.forEach(({ n, i }, k) => define(n[0], part.slice(i + n[3].length + 3, at[k + 1]?.i).trim()));
  for (const [id, from, to] of [
    ['070000', 'Consumer purchases include', 'Gasoline, grocery'],
    ['080000', 'Professional services include', 'Activities classified here'],
    ['080500', 'Personal care services include', 'Activities classified here'],
    ['090000', 'Household services include', 'This category also captures'],
    ['600069', 'This category also captures the time spent obtaining government', 'Caring for and helping household members.'],
    ['600008', 'Primary childcare activities include', 'Secondary childcare occurs'],
    ['050100', '"Working" includes', '"Work-related activities" include'],
    ['050200', '"Work-related activities" include', '"Other income-generating activities"'],
    ['050300', '"Other income-generating activities" are', 'Travel time related to working'],
    ['180500', 'Travel time related to working', 'Educational activities.'],
    ['100200', 'Civic obligations include', 'Religious activities include'],
    ['140000', 'Religious activities include', 'Leisure and sports.'],
    ['600024', 'Socializing and communicating includes', 'Leisure activities include'],
    ['130000', 'Sports, exercise, and recreation activities include', 'Socializing and communicating includes'],
  ]) define(id, between(from, to, true));
}

// ---------- the numbers ----------
const STAT = { 10101: 'hours', 30105: 'percent', 20101: 'doers' };
const want = new Map();   // series id → [activity, column]
const COLS = ['hours', 'hoursMen', 'hoursWomen', 'percent', 'doers'];
const FREE = ['stattype_code', 'datays_code', 'sex_code', 'actcode_code'];
for await (const s of tsv('tu.series')) {
  if (!STAT[s.stattype_code] || !byId.has(s.actcode_code) && s.actcode_code !== '000000') continue;
  if (s.datays_code !== '01' || !s.series_id.includes('AA')) continue;   // all days, annual averages
  // Everyone 15 and over: no other breakdown set.
  if (Object.keys(s).some((k) => k.endsWith('_code') && !FREE.includes(k) && /[^0]/.test(s[k]))) continue;
  const kind = STAT[s.stattype_code];
  const col = s.sex_code === '0' ? kind : kind === 'hours' ? { 1: 'hoursMen', 2: 'hoursWomen' }[s.sex_code] : null;
  if (!col) continue;
  if ([...want.values()].some(([a, c]) => a === s.actcode_code && c === col)) throw new Error(`two series for ${s.actcode_code} ${col}`);
  want.set(s.series_id, [s.actcode_code, col]);
}
const values = {};
const total = {};
for await (const d of tsv('tu.data.0.Current')) {
  const w = want.get(d.series_id);
  if (!w || d.year !== YEAR || d.period !== 'A01') continue;
  // "-" is either suppressed (footnote S, left blank) or "approximately zero" (footnote Z).
  const v = /^[\d.]+$/.test(d.value) ? +d.value : /Z/.test(d.footnote_codes) ? 0 : null;
  const row = w[0] === '000000' ? total : (values[w[0]] ||= COLS.map(() => null));
  row[row === total ? w[1] : COLS.indexOf(w[1])] = v;
}

// ---------- checks against the published table ----------
const get = (id, col) => values[id]?.[COLS.indexOf(col)] ?? null;
const same = (what, got, exp) => { if (got !== exp) throw new Error(`${what}: ${got}, table A-1 has ${exp}`); };
same('all activities', total.hours, 24);
same('personal care', get('600001', 'hours'), 9.8);
same('sleeping, women', get('010100', 'hoursWomen'), 9.13);
same('working', get('050100', 'hours'), 3.03);
same('working, share', get('050100', 'percent'), 39.6);
same('working, hours of those who worked', get('050100', 'doers'), 7.65);
same('watching TV', get('600025', 'hours'), 2.61);
same('job search, men', get('050400', 'hoursMen'), 0.05);
same('rows in A-1', nodes.length, 111);
for (const n of nodes) if (get(n[0], 'hours') === null) throw new Error(`${n[0]} ${n[3]}: no hours`);
for (const col of COLS.slice(0, 3)) {
  const kids = new Map();
  for (const n of nodes) kids.set(n[2], [...(kids.get(n[2]) || []), n]);
  for (const [p, cs] of kids) {
    const whole = p ? get(p, col) : 24;
    const sum = cs.reduce((a, c) => a + (get(c[0], col) || 0), 0);
    // Every figure is rounded to 0.01, so a sum may be off by half of that per part.
    const slack = 0.005 * (cs.length + 1) + 1e-9;
    if (sum - whole > slack) throw new Error(`${col}: parts of ${p} add to ${sum.toFixed(2)}, over ${whole}`);
    if (!p && whole - sum > slack) throw new Error(`${col}: the major groups add to ${sum.toFixed(2)}, not 24`);
    if (whole - sum > slack) console.log(`  gap ${col}: ${byId.get(p)[3]} ${whole}, parts ${sum.toFixed(2)}`);
  }
}

writeTaxonomy({
  id: ID,
  name: 'Time use 2025',
  label: 'Time use',
  fullName: 'American Time Use Survey, table A-1 (2025)',
  subject: 'activities',
  tagline: 'Where the 24 hours of an average day go.',
  blurb: 'The American Time Use Survey asks people what they did yesterday, minute by minute, and sorts it into ' +
    '12 kinds of activity. The hours are averaged over everyone 15 and over and all seven days of the week, so they ' +
    'add up to 24. That is why work is only about 3 hours: the average counts weekends, holidays, and people without jobs.',
  termNoun: 'activity',
  termNounPlural: 'activities',
  fileNoun: 'activity',
  termExamples: ['Laundry', 'Watching TV'],
  termSets: [],
  pools: [
    { kind: 'leaves', label: 'The most detailed activities' },
    { kind: 'groups', label: 'Group names (you also pick the layer)' },
  ],
  defaultPool: ['leaves', 'groups'],
  findPlaceholder: 'Find an activity: laundry, TV, commuting…',
  boardLevels: ['major', 'activity', 'detail', 'fine'],
  catchAll: 'not elsewhere classified',
  skipTermsByDefault: [],
  example: { term: 'Watching TV', node: '600025' },
  source: 'U.S. Bureau of Labor Statistics, American Time Use Survey, table A-1 and technical note.',
  sourceUrl: TABLE,
  levels: [
    { key: 'major', name: 'Major activity', plural: 'major activities', default: true },
    { key: 'activity', name: 'Activity', plural: 'activities', default: true },
    { key: 'detail', name: 'Detailed activity', plural: 'detailed activities', default: true },
    { key: 'fine', name: 'Most detailed activity', plural: 'most detailed activities', default: true },
  ],
  nodes,
  terms: [],
});

const from = { year: YEAR, source: 'BLS American Time Use Survey, table A-1', sourceUrl: TABLE };
const WHO = 'Averaged over all seven days of the week and everyone, including people who did not do it that day.';
const stats = {
  taxonomy: ID,
  place: 'United States',
  defaultMeasure: 'hours',
  measures: [
    { key: 'hours', label: 'Hours per day', unit: 'hours', kind: 'sum', step: 0.01, ...from,
      note: `Average day of a person 15 or over. ${WHO} Work comes to about 3 hours because weekends and people without jobs count too. ` +
        'Only the main activity is counted, so TV on while cooking is cooking. Each kind of activity includes the travel for it. ' +
        'Figures are rounded to 0.01 hour (36 seconds), so small parts may not add up exactly, and 0 means close to zero. ' +
        'No interviews were done during the government shutdown, so September 30 to November 11, 2025 is estimated from the weeks after.' },
    { key: 'hoursMen', label: 'Hours per day, men', unit: 'hours', kind: 'sum', step: 0.01, ...from,
      note: `Average day of a man or boy 15 or over. ${WHO}` },
    { key: 'hoursWomen', label: 'Hours per day, women', unit: 'hours', kind: 'sum', step: 0.01, ...from,
      note: `Average day of a woman or girl 15 or over. ${WHO}` },
    { key: 'percent', label: 'People who do it on a given day', unit: '%', kind: 'rate', weight: 'hours', rollup: false, ...from,
      note: 'Share of people 15 and over who did it at least once on the day they were asked about.' },
    { key: 'doers', label: 'Hours for those who did it', unit: 'hours', kind: 'rate', weight: 'hours', rollup: false, ...from,
      note: 'Average hours that day, counting only the people who did it. Not published where too few people did.' },
  ],
  attribution: 'Source: U.S. Bureau of Labor Statistics, American Time Use Survey.',
  values,
};
const out = path.join(root, `data/stats/${ID}.json`);
fs.writeFileSync(out, JSON.stringify(stats));
console.log(`wrote data/stats/${ID}.json: ${Object.keys(values).length} activities, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
