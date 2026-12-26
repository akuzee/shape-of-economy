/* Node tests against the real data: taxonomy invariants, view logic, and the
 * write-in matcher's calibration set. Run after touching js/taxonomy.js,
 * js/match.js, or a build script.   node tools/test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const Tax = require('../js/taxonomy.js');
const Match = require('../js/match.js');
const Stats = require('../js/stats.js');

let failed = 0;
const check = (ok, msg) => { if (!ok) { failed++; console.log('  ✗ ' + msg); } };

const raw = JSON.parse(fs.readFileSync(path.join(root, 'data/taxonomies/soc-2018.json'), 'utf8'));
const tax = Tax.index(raw);
const L = (key) => tax.levelKeys.indexOf(key);

console.log('taxonomy');
{
  const all = Tax.view(tax, { levels: tax.levelKeys });
  check(tax.levels.map((_, i) => all.atLevel(i).length).join() === '6,13,23,98,459,867', 'level counts');
  check(tax.terms.every((t) => tax.byId.get(t.id)?.children.length === 0), 'every term points at a leaf');
  const para = all.path(tax.byId.get('23-2011')).map((n) => n.id).join(' > ');
  check(para === 'H1 > I3 > 23-0000 > 23-2000 > 23-2010 > 23-2011', 'paralegal path: ' + para);

  // Skipping a level re-parents its children onto the nearest kept ancestor.
  const v = Tax.view(tax, { levels: ['high', 'major', 'detailed'] });
  check(v.parent(tax.byId.get('23-2011')).id === '23-0000', 'detailed → major when minor/broad skipped');
  check(v.children(tax.byId.get('H1')).length === 10, 'H1 has 10 majors when intermediate skipped');
  check(v.resolve('23-2011').id === '23-2011', 'resolve in view');

  const legal = Tax.view(tax, { scope: '23-0000' });
  check(legal.levels.join() === [L('minor'), L('broad'), L('detailed')].join(), 'scoped levels');
  check(legal.resolve('11-1011') === null, 'out-of-scope term resolves to null');
  check(Tax.view(tax, { levels: ['high', 'major'] }).resolve('23-2011').id === '23-0000', 'resolve up to major');

  // Every view lists children alphabetically (DECISIONS.md §10).
  const sorted = (list) => list.every((n, i) => !i || list[i - 1].title.localeCompare(n.title) <= 0);
  const dv = Tax.view(tax);
  check(dv.nodes.every((n) => sorted(dv.children(n))) && sorted(dv.children(dv.root)), 'children alphabetical');
  check(dv.children(dv.root)[0].title === 'Architecture and Engineering Occupations', 'first major alphabetically');
  check(Tax.view(tax, { order: 'code' }).children(dv.root)[0].id === '11-0000', 'code order on request');

  const pool = Tax.promptPool(Tax.view(tax), { kinds: ['illustrative', 'groups'], skip: ['H6'] });
  check(!pool.some((p) => p.target.id.startsWith('55-')), 'military skipped');
  const groups = pool.flatMap((p) => p.terms.filter((t) => t.kind === 'group').map(() => p.target));
  check(groups.every((g) => Tax.view(tax).children(g).length >= 2), 'no pass-through group prompts');
  console.log(`  default pool: ${pool.length} targets, ${groups.length} of them group names`);
}

console.log('matcher');
{
  // [level, guess, expected id | 'ambiguous' | null, scope?]
  const cases = [
    ['high', 'service', 'H2'],
    ['high', 'sales and office', 'H3'],
    ['high', 'military', 'H6'],
    ['high', 'production', 'H5'],
    ['high', 'natural resources construction maintenance', 'H4'],
    ['high', 'management business science arts', 'H1'],
    ['major', 'legal', '23-0000'],
    ['major', 'law', null],
    ['major', 'healthcare', 'ambiguous'],
    ['major', 'healthcare support', '31-0000'],
    ['major', 'healthcare practitioners', '29-0000'],
    ['major', 'computer and math', '15-0000'],
    ['major', 'it', '15-0000'],
    ['major', 'protective service', '33-0000'],
    ['major', 'service', 'ambiguous'],
    ['major', 'food prep', '35-0000'],
    ['major', 'office and admin support', '43-0000'],
    ['major', 'architecture and engineering', '17-0000'],
    ['major', 'engineering', '17-0000'],
    ['major', 'education', '25-0000'],
    ['major', 'educational instruction and library', '25-0000'],
    ['major', 'arts design entertainment sports media', '27-0000'],
    ['major', 'life physical social science', '19-0000'],
    ['major', 'farming fishing forestry', '45-0000'],
    ['major', 'sales', '41-0000'],
    ['major', 'transportation', '53-0000'],
    ['major', '23', '23-0000'],
    ['major', 'managment', '11-0000'],
    ['minor', 'legal support', '23-2000', '23-0000'],
    ['minor', 'lawyers judges', '23-1000', '23-0000'],
    ['minor', 'lawyers', '23-1000', '23-0000'],
    ['minor', 'teachers', 'ambiguous', '25-0000'],
    ['minor', 'postsecondary teachers', '25-1000', '25-0000'],
    ['detailed', 'paralegals', '23-2011'],
    ['detailed', 'paralegal', '23-2011'],
    ['detailed', 'paralegel', '23-2011'],
    ['detailed', 'lawyers', '23-1011'],
    ['detailed', 'nurse', 'ambiguous'],
    ['detailed', 'registered nurses', '29-1141'],
    ['detailed', 'rn', '29-1141'],
    ['detailed', 'nurse practitioner', '29-1171'],
    ['detailed', 'software developers', '15-1252'],
    ['detailed', 'computer programmer', '15-1251'],
    ['detailed', 'physician', 'ambiguous'],
    ['detailed', 'physicists', '19-2012'],
    ['detailed', 'secretaries and administrative assistants', '43-6014'],
    ['detailed', 'cashier', '41-2011'],
    ['detailed', 'retail salespersons', '41-2031'],
    ['detailed', 'barbers', '39-5011'],
    ['detailed', 'chefs', '35-1011'],
    ['detailed', 'chief executives', '11-1011'],
    ['detailed', 'ceo', '11-1011'],
    ['detailed', 'accountant', '13-2011'],
    ['detailed', 'manager', 'ambiguous'],
    ['detailed', 'engineer', 'ambiguous'],
    ['detailed', 'zzz', null],
    ['detailed', '23-2011', '23-2011'],
    ['broad', 'paralegals', '23-2010'],
  ];
  const views = new Map();
  for (const [level, guess, want, scope] of cases) {
    const key = scope || '';
    if (!views.has(key)) views.set(key, Tax.view(tax, { scope, levels: tax.levelKeys }));
    const v = views.get(key);
    const cands = v.atLevel(L(level)).filter((n) => !tax.isCatchAll(n));
    const r = Match.match(guess, cands);
    const got = r.node ? r.node.id : r.ambiguous ? 'ambiguous' : null;
    const show = r.node ? `${r.node.id} ${r.node.title}` : r.ambiguous ? `ambiguous (${r.ambiguous.length})` : 'no match';
    check(got === want, `${level} "${guess}" → ${show}, wanted ${want}`);
  }
  console.log(`  ${cases.length} cases`);
}

// ---------- every taxonomy: shape and the fields the UI reads ----------
const EXPECT = {
  'soc-2018': [6, 13, 23, 98, 459, 867],
  'naics-2022': [20, 96, 308, 689, 1012],
  'onet-wa': [4, 9, 41, 332, 2087],
  'napcs-2022': [8, 158, 515, 1477, 3049],
  'cip-2020': [50, 464, 2173],
  'apqc-pcf': [13, 72, 350, 1297, 189],
  'acs-degrees': [5, 15, 174],
  'bea-pce': [2, 3, 16, 52, 123, 93, 26, 9],
  'bea-gov': [9, 19, 12],
  'bea-gdp': [4, 8, 10, 3],
  'atus': [12, 45, 34, 20],
  'us-wealth': [2, 11, 10],
  'us-debt': [5, 4],
  'us-wealth-groups': [5, 65],
  'us-imports': [6, 17, 48, 142],
  'us-exports': [6, 15, 47, 138],
  'us-trade-partners': [7, 231],
  'world-trade': [21, 96, 1228],
  'world': [7, 217],
  'world-industry': [3, 3, 21],
  'world-occupation': [3, 9],
};
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/index.json'), 'utf8'));
const presets = JSON.parse(fs.readFileSync(path.join(root, 'data/presets.json'), 'utf8'));
const taxes = {};
for (const entry of catalog.taxonomies) {
  console.log(entry.id);
  const t = Tax.index(JSON.parse(fs.readFileSync(path.join(root, entry.file), 'utf8')));
  taxes[t.id] = t;
  const all = Tax.view(t, { levels: t.levelKeys });
  if (EXPECT[t.id]) check(t.levels.map((_, i) => all.atLevel(i).length).join() === EXPECT[t.id].join(), `${t.id} level counts`);
  check(catalog.scopes.some((x) => x.key === entry.scope) && entry.group, `${t.id}: has a scope and a group`);
  for (const f of ['label', 'fullName', 'tagline', 'source', 'sourceUrl']) check(t[f], `${t.id}: has ${f}`);
  // Only trees with games need the games' wording and prompts.
  if (!presets.some((p) => (p.taxonomy || catalog.taxonomies[0].id) === t.id)) { console.log(`  ${t.nodes.length} nodes, no games`); continue; }
  check(EXPECT[t.id], `${t.id}: has expected level counts`);
  check(t.terms.every((x) => t.setInfo(x.set).onGroups || t.byId.get(x.id)?.children.length === 0), `${t.id}: every term points at a leaf (unless its set files onto groups)`);
  for (const f of ['label', 'tagline', 'termNoun', 'termNounPlural', 'pools', 'defaultPool', 'boardLevels', 'findPlaceholder', 'example']) {
    check(t[f] != null, `${t.id}: has ${f}`);
  }
  check(t.boardLevels.every((k) => t.levelKeys.includes(k)), `${t.id}: board levels exist`);
  const ex = t.byId.get(t.example.node);
  check(ex && (ex.title === t.example.term || t.terms.some((x) => x.text === t.example.term && x.id === ex.id)),
    `${t.id}: example term resolves`);
  const pool = Tax.promptPool(Tax.view(t), { kinds: t.defaultPool, skip: t.skipTermsByDefault || [] });
  for (const { kind } of t.pools) {
    const n = Tax.promptPool(Tax.view(t), { kinds: [kind] }).length;
    check(n > 0, `${t.id}: pool "${kind}" is empty`);
  }
  check(pool.length > Math.min(100, t.nodes.length / 3), `${t.id}: default pool has targets (${pool.length})`);
  console.log(`  ${t.terms.length.toLocaleString()} terms, default pool ${pool.length} targets`);
}

console.log('matcher, other taxonomies');
{
  const cases = [
    ['naics-2022', 'sector', 'manufacturing', '31-33'],
    ['naics-2022', 'sector', 'retail', '44-45'],
    ['naics-2022', 'sector', 'construction', '23'],
    ['naics-2022', 'sector', 'professional scientific technical', '54'],
    ['naics-2022', 'sector', 'health care', '62'],
    ['naics-2022', 'sector', '31', '31-33'],
    ['naics-2022', 'sector', '72', '72'],
    ['naics-2022', 'subsector', 'food services and drinking places', '722'],
    ['naics-2022', 'national', '722515', '722515'],
    ['naics-2022', 'national', 'snack bars', '722515'],
    ['naics-2022', 'group', 'oilseed and grain farming', '1111'],
    ['onet-wa', 'gwa', 'getting information', '4.A.1.a.1'],
    ['onet-wa', 'gwa', 'thinking creatively', '4.A.2.b.2'],
    ['onet-wa', 'gwa', '1.a.1', '4.A.1.a.1'],
    ['onet-wa', 'gwa', 'information', 'ambiguous'],
    ['napcs-2022', 'group', 'live animals', '111'],
    ['napcs-2022', 'group', 'coffee and tea', '191'],
    ['cip-2020', 'series', 'legal', '22'],
    ['cip-2020', 'series', '51', '51'],
    ['cip-2020', 'program', '48.0508', '48.0508'],
    ['cip-2020', 'program', 'welder', '48.0508'],
    ['cip-2020', 'program', 'welding', 'ambiguous'],
    ['apqc-pcf', 'category', 'manage financial resources', '9.0'],
    ['apqc-pcf', 'category', 'financial', '9.0'],
    ['apqc-pcf', 'category', '9', '9.0'],
    ['apqc-pcf', 'category', 'it', '8.0'],
    ['apqc-pcf', 'group', '9.1', '9.1'],
    ['apqc-pcf', 'process', '1.1.1', '1.1.1'],
  ];
  const views = new Map();
  for (const [id, level, guess, want] of cases) {
    const t = taxes[id];
    if (!views.has(id)) views.set(id, Tax.view(t, { levels: t.levelKeys }));
    const cands = views.get(id).atLevel(t.levelKeys.indexOf(level)).filter((n) => !t.isCatchAll(n));
    const r = Match.match(guess, cands);
    const got = r.node ? r.node.id : r.ambiguous ? 'ambiguous' : null;
    const show = r.node ? `${r.node.id} ${r.node.title}` : r.ambiguous ? `ambiguous (${r.ambiguous.length})` : 'no match';
    check(got === want, `${id} ${level} "${guess}" → ${show}, wanted ${want}`);
  }
  console.log(`  ${cases.length} cases`);
}

console.log('sizes');
{
  const near = (a, b, d = 1e-6) => Math.abs(a - b) < d;
  // Invented numbers on an invented tree. Under A: B is published, C isn't, and D
  // and E only as one figure. Z itself has no figure.
  const toy = Tax.index({
    id: 'toy', name: 'Toy', levels: [{ key: 'a', default: true }, { key: 'b', default: true }], terms: [],
    nodes: [['A', 0, null, 'A', 'A'], ['B', 1, 'A', 'B', 'B'], ['C', 1, 'A', 'C', 'C'], ['D', 1, 'A', 'D', 'D'], ['E', 1, 'A', 'E', 'E'],
      ['Z', 0, null, 'Z', 'Z'], ['Y', 1, 'Z', 'Y', 'Y'], ['X', 1, 'Z', 'X', 'X'], ['W', 1, 'Z', 'W', 'W']],
  });
  const m = (key, kind, unit, more = {}) => ({ key, label: key, unit, kind, year: '2025', source: 's', sourceUrl: 'https://x', note: 'n', ...more });
  const s = Stats.index({
    place: 'Nowhere', defaultMeasure: 'employment',
    measures: [m('employment', 'sum', 'people'), m('pay', 'sum', 'usd'), m('top4', 'rate', '%', { weight: 'employment', rollup: false }), m('growth', 'rate', '%', { weight: 'employment' })],
    values: { A: [100, 1000, null, null], B: [60, 900, 50, -5], Y: [30, 300, 10, 1], X: [10, 50, 20, 5] },
    combined: [{ code: 'D+E', title: 'D and E', parent: 'A', nodes: ['D', 'E'], values: [30, 90, null, 4] }],
  }, toy);
  const v = Tax.view(toy);
  const [A, Z] = v.children(v.root);
  const a = s.split(v, A, 'employment');
  check(a.parts.map((p) => p.node.title).join() === 'B,D and E', 'merged cell stands in for its nodes');
  check(a.missing.map((n) => n.id).join() === 'C' && near(a.rest.share, 0.1), 'gap is kept as "not broken out"');
  const z = s.amount(Z, 'employment');
  check(z.value === 40 && z.partial && !z.own, 'unpublished parent: sum of what is published, marked partial');
  check(near(s.split(v, Z, 'employment').parts[0].share, 0.75) && !s.split(v, Z, 'employment').rest, 'unpublished parent invents no gap');
  check(s.rate(A, 'top4').value === null && near(s.rate(A, 'growth').value, (-5 * 60 + 4 * 30) / 90), 'concentration is never averaged, growth is');
  check(near(s.rate(A, 'payPerJob').value, 10), 'pay per job derived');
  check(Stats.short(-4, s.measure('growth')) === '−4%' && Stats.short(4, s.measure('growth')) === '+4%' && Stats.short(4, s.measure('top4')) === '4%', 'signed rates');
  for (const [x, want] of [[0.9, '90%'], [0.042, '4.2%'], [0.0004, '<0.1%'], [0.996, '99.6%'], [0, '0%']]) check(Stats.pct(x) === want, `pct ${x} → ${Stats.pct(x)}`);
  const coarse = Stats.index({ place: 'x', defaultMeasure: 'h', measures: [m('h', 'sum', 'hours', { step: 0.01 })], values: { A: [0.3], B: [0.14], C: [0.15], Z: [0.3], Y: [0.12] } }, toy);
  check(!coarse.split(v, A, 'h').rest && coarse.split(v, Z, 'h').rest, 'a gap within rounding is not "not broken out"');
  // Something subtracted: exports 30 less imports 40, out of a net 90.
  const net = Stats.index({ place: 'x', defaultMeasure: 'usd', measures: [m('usd', 'sum', 'usd')], values: { A: [90], B: [100], C: [30], D: [-40] } }, toy);
  const nx = net.split(v, A, 'usd');
  check(nx.total === 90 && nx.base === 130 && !nx.rest && nx.below[0].value === -40 && near(nx.parts[0].share, 100 / 130), 'negative values are listed, not drawn');
  check(Stats.short(-1.5e9, net.measure('usd')) === '−$1.5B' && Stats.long(2.35, m('t', 'sum', 'hours')) === '2.35 hours', 'signs and decimals');
  const usd = s.measure('pay');
  check(Stats.short(999999, usd) === '$1M' && Stats.long(1.42e12, usd) === '$1.42 trillion' && Stats.long(1234567, s.measure('employment')) === '1,234,567 people', 'amounts as text');

  // On every real file: bars and pies add up to the whole they claim, and drop nothing.
  for (const entry of catalog.taxonomies.filter((t) => t.stats)) {
    const t = taxes[entry.id];
    const st = Stats.index(JSON.parse(fs.readFileSync(path.join(root, entry.stats), 'utf8')), t);
    for (const x of st.rates) check(!/median/i.test(x.label) || x.rollup === false, `${t.id} ${x.key}: a median needs rollup: false`);
    for (const id of [...(entry.related || []), ...Object.values(entry.links || {})]) check(taxes[id], `${t.id}: links to ${id}, which isn't listed`);
    for (const id of Object.keys(entry.links || {})) check(t.byId.has(id), `${t.id}: links from unknown node ${id}`);
    const tv = Tax.view(t);
    let n = 0;
    for (const x of [tv.root, ...tv.nodes]) for (const { key } of st.sums) {
      const sp = st.split(tv, x, key);
      if (!sp.parts.length || !sp.base) continue;
      n++;
      const whole = sp.parts.reduce((q, p) => q + p.share, 0) + (sp.rest?.share || 0);
      check(near(whole, 1, 0.0031), `${t.id} ${x.id} ${key}: shares add to ${whole}`);
      for (const even of [false, true]) {
        const f = Stats.fit(sp, 600, { even });
        const px = f.shown.reduce((q, p) => q + p.px, 0) + (f.tail?.px || 0) + (f.rest?.px || 0);
        check(near(px, 600, 0.01), `${t.id} ${x.id} ${key}: bar is ${px} px`);
        check(f.shown.length + (f.tail?.parts.length || 0) === sp.parts.length, `${t.id} ${x.id} ${key}: bar drops parts`);
      }
      const pie = Stats.slices(sp);
      check(pie.shown.length + (pie.tail?.count || 0) === sp.parts.length, `${t.id} ${x.id} ${key}: pie drops parts`);
    }
    console.log(`  ${t.id}: ${n} splits`);
  }
  const boxes = Stats.treemap([6, 6, 4, 3, 2, 2, 1], 600, 400);
  check(near(boxes[0].w * boxes[0].h, 60000, 1) && boxes.every((b) => b.x + b.w < 600.01 && b.y + b.h < 400.01), 'treemap areas');
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
