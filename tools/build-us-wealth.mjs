/* What U.S. households own, what they owe, and who holds it. Writes three small sections:
 *   us-wealth         assets by kind         Fed Financial Accounts (Z.1), table S14.b
 *   us-debt           debts by kind          same table, plus S14's consumer credit detail (F4.3.s)
 *   us-wealth-groups  assets by wealth group Fed Distributional Financial Accounts (DFA)
 *   node tools/build-us-wealth.mjs
 *
 * Assets and debts are separate files, so they can never be slices of one pie.
 * Dollar figures in the first two are Z.1 only and in the third DFA only. The shares
 * held by the top 1% and the bottom half, on the first two, are DFA measures of their own.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cached, root, writeTaxonomy } from './download.mjs';

const Q = '2025:Q4';          // S14.b is annual, so all three use year-end
const YEAR = 'end of 2025';
const Z1 = 'https://www.federalreserve.gov/releases/z1/current/z1_csv_files.zip';
const DFA = 'https://www.federalreserve.gov/releases/z1/dataviz/download/zips/dfa.zip';
const Z1_PAGE = 'https://www.federalreserve.gov/releases/z1/current/default.htm';
const DFA_PAGE = 'https://www.federalreserve.gov/releases/z1/dataviz/dfa/';
const M = 1e6;                // both sources publish millions of dollars

const z1Zip = await cached(Z1, 'z1_csv_files.zip');
const dfaZip = await cached(DFA, 'dfa.zip');
const unzip = (zip, entry) => execFileSync('unzip', ['-p', zip, entry], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
const table = (text) => {
  const [head, ...rows] = text.trim().split(/\r?\n/).map((l) => l.split(','));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]])));
};
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const near = (a, b, tol, what) => need(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);

// ---------- Z.1 ----------
// A table → value by series, for the wanted date, with each series' description to check against.
function z1(name, date) {
  const row = table(unzip(z1Zip, `csv/${name}.csv`)).find((r) => r.date === date);
  need(row, `${name}: no ${date}`);
  const says = new Map(unzip(z1Zip, `data_dictionary/${name}.txt`).trim().split(/\r?\n/)
    .map((l) => l.split('\t')).map(([id, text]) => [id, text.trim()]));
  return (id, words) => {
    need(says.get(id)?.includes(words), `${name} ${id}: is "${says.get(id)}", expected "${words}"`);
    need(/^-?\d+$/.test(row[id]), `${name} ${id}: no figure`);
    return +row[id];
  };
}
const hh = z1('S14_b', '2025');
const credit = z1('F4_3_s', Q);
const pension = z1('S129_s', Q);
const insured = z1('F6_2_s', Q);

// ---------- DFA ----------
const levels = table(unzip(dfaZip, 'dfa-networth-levels-detail.csv'));
const GROUPS = ['TopPt1', 'RemainingTop1', 'Next9', 'Next40', 'Bottom50'];
const dfa = Object.fromEntries(GROUPS.map((g) => [g, levels.find((r) => r.Date === Q && r.Category === g)]));
need(GROUPS.every((g) => dfa[g]), `DFA: ${Q} is missing`);
const held = (g, ...cols) => cols.reduce((a, c) => { need(/^-?\d+$/.test(dfa[g][c]), `DFA ${g} ${c}`); return a + +dfa[g][c]; }, 0);
const all = (...cols) => GROUPS.reduce((a, g) => a + held(g, ...cols), 0);
const pct = (gs, cols) => { const t = all(...cols); return t ? +(100 * gs.reduce((a, g) => a + held(g, ...cols), 0) / t).toFixed(1) : null; };
// Lowest net worth in each group; the Fed gives it only for some quarters.
const cutDate = levels.filter((r) => r.Category === 'Next9' && r['Minimum Wealth Cutoff'] && r.Date <= Q).at(-1).Date;
const cutoff = Object.fromEntries(levels.filter((r) => r.Date === cutDate).map((r) => [r.Category, +r['Minimum Wealth Cutoff']]));

// ---------- trees: [id, title, definition, millions of dollars, DFA columns, children] ----------
const insurers = insured('FL543150005.Q', 'Life insurance companies; pension entitlements') + insured('FL263150005.Q', 'non-U.S. reinsurers')
  - insured('FL543050005.Q', 'reserve credit from reinsurers; asset') - insured('FL543151905.Q', 'assumed pension entitlement');
const stocks = hh('LM193064105.A', 'corporate equities and mutual fund shares');
const hedge = hh('LM193064703.A', 'hedge fund');
const privateDebt = hh('LM193064505.A', 'private debt fund');

const OWN = [
  ['nonfinancial', 'Things: homes and durable goods', 'The Fed calls these nonfinancial assets. In plain words: things a household owns and can use.',
    hh('LM192010005.A', 'nonfinancial assets'), ['Nonfinancial assets'], [
      ['real-estate', 'Homes and land (real estate)', 'All types of owner-occupied housing including farm houses and mobile homes, as well as second homes that are not rented, vacant homes for sale, and vacant land, at market value. In plain words: the full price of the home, before subtracting the mortgage. Homes rented out to others are under private businesses.',
        hh('LM155035015.A', 'owner-occupied real estate'), ['Real estate']],
      ['durables', 'Consumer durable goods', 'Cars, furniture, appliances, computers, boats, books, jewelry and other lasting goods, on a current cost basis.',
        hh('LM155111005.A', 'consumer durable goods'), ['Consumer durables']],
    ]],
  ['financial', 'Financial assets', 'In plain words: money, investments, and claims on future payments such as pensions.',
    hh('FL194090005.A', 'total financial assets'), ['Financial assets'], [
      ['deposits', 'Bank deposits and cash', 'Checkable deposits, currency, savings and time deposits.', null, ['Deposits'], [
        ['checkable', 'Checking accounts and cash', 'Checkable deposits and currency.', hh('FL193020005.A', 'checkable deposits and currency')],
        ['savings', 'Savings and time deposits', 'Other deposits including time and savings deposits. In plain words: savings accounts and certificates of deposit.', hh('FL193030205.A', 'other deposits')],
      ]],
      ['money-market', 'Money market fund shares', 'In plain words: funds that hold very short-term loans and pay interest, used much like a savings account.',
        hh('FL193034005.A', 'money market fund shares'), ['Money market fund shares']],
      ['bonds', 'Bonds (debt securities)', 'U.S. government and municipal bonds. The Fed’s table also has a line for corporate and foreign bonds, but it is zero for households at this date.',
        hh('LM194022005.A', 'debt securities'), ['Debt securities']],
      ['loans-made', 'Loans households have made', 'Money owed to households: other loans and advances, and mortgages they hold.',
        hh('FL194035005.A', 'loans; asset'), ['Loans (Assets)'], [
          ['advances', 'Other loans and advances', null, hh('FL193069005.A', 'other loans and advances')],
          ['mortgages-held', 'Mortgages owed to households', null, hh('FL193065005.A', 'total mortgages; asset')],
        ]],
      ['stocks', 'Stocks and investment funds', 'Shares and funds that households hold directly. Funds inside pensions and 401(k) plans are under pensions. This grouping adds up three lines of the Fed’s table, as its wealth-group data does.',
        stocks + hedge + privateDebt, ['Corporate equities and mutual fund shares'], [
          ['equities', 'Stocks and mutual funds', 'Corporate equities and mutual fund shares.', stocks],
          ['hedge-funds', 'Hedge funds', null, hedge],
          ['private-debt', 'Private debt funds', 'In plain words: funds that lend directly to companies.', privateDebt],
        ]],
      ['business', 'Private businesses (other equity)', 'Proprietors’ equity in noncorporate business. Includes non-publicly traded businesses and real estate owned by households for renting out to others.',
        hh('LM153081115.A', 'other equity'), ['Miscellaneous other equity']],
      ['life-insurance', 'Life insurance reserves', 'In plain words: the value built up in life insurance policies.',
        hh('FL153040005.A', 'life insurance reserves'), ['Life insurance reserves']],
      ['pensions', 'Pensions and retirement plans', 'Pension entitlements. Individual retirement accounts (IRAs) are mostly not here: what they hold is counted under stocks, deposits and so on.',
        hh('FL153050005.A', 'pension entitlements'), ['Annuities', 'DC pension entitlements', 'DB pension entitlements'], [
          ['db', 'Pensions with a promised benefit', 'Defined benefit pension entitlements: benefits already earned and to be paid in the future, whether or not the plan has the money set aside.',
            pension('FL594190045.Q', 'Defined benefit pension funds; pension entitlements')],
          ['dc', '401(k)s and similar accounts', 'Defined contribution pension funds. In plain words: retirement accounts at work, worth whatever has been paid in and earned.',
            pension('FL594090055.Q', 'Defined contribution pension funds; total financial assets')],
          ['insured', 'Annuities and pensions at life insurers', 'Pension entitlements owed by life insurance companies, net of reinsurance. Our subtraction from four lines of the Fed’s table F6.2.s.', insurers],
        ]],
      ['misc', 'Miscellaneous assets', 'Total miscellaneous assets in the Fed’s table, not described further there.',
        hh('FL193090005.A', 'total miscellaneous assets'), ['Miscellaneous assets']],
    ]],
];
OWN[1][5][0][3] = OWN[1][5][0][5].reduce((a, c) => a + c[3], 0);   // deposits: the Fed prints only the two lines

const OWE = [
  ['mortgages', 'Home mortgages', 'One-to-four-family residential mortgages, including home equity loans and lines of credit.',
    hh('FL153165105.A', 'one-to-four-family residential mortgages'), ['Home mortgages']],
  ['consumer', 'Consumer credit', 'In plain words: borrowing that is not secured by a home, such as car loans, student loans and credit cards.',
    hh('FL153166000.A', 'consumer credit'), ['Consumer credit'], [
      ['cards', 'Credit cards and other revolving credit', 'Revolving consumer credit.', credit('FL153166100.Q', 'revolving consumer credit')],
      ['cars', 'Car loans', 'Consumer credit, automobile loans.', credit('FL153166400.Q', 'automobile loans')],
      ['students', 'Student loans', 'Consumer credit, student loans.', credit('FL153166220.Q', 'student loans')],
      ['other-credit', 'Other consumer loans', 'Other non-revolving consumer credit.', credit('FL153166205.Q', 'other non-revolving')],
    ]],
  ['bank-loans', 'Other loans from banks', 'Depository institution loans not elsewhere classified.', hh('FL193168005.A', 'depository institution loans'), ['Depository institutions loans n.e.c.']],
  ['other-loans', 'Other loans and advances', null, hh('FL193169005.A', 'other loans and advances; liability'), ['Other loans and advances (Liabilities)']],
  ['premiums', 'Life insurance premiums not yet paid', 'Deferred and unpaid life insurance premiums.', hh('FL543077073.A', 'deferred and unpaid life insurance premiums'), ['Deferred and unpaid life insurance premiums']],
];

const totalAssets = hh('FL192000005.A', 'total assets');
const totalDebts = hh('FL194190005.A', 'total liabilities');
const sum = (list) => list.reduce((a, n) => a + n[3], 0);

// ---------- checks ----------
(function add(list, whole, name) {
  near(sum(list), whole, 5, `parts of ${name}, $ millions`);
  for (const n of list) if (n[5]) add(n[5], n[3], n[1]);
})(OWN, totalAssets, 'assets');
near(sum(OWE), totalDebts, 5, 'debts, $ millions');
near(sum(OWE[1][5]), OWE[1][3], 5, 'consumer credit, $ millions');
near(totalAssets - totalDebts, hh('FL192090005.A', 'net worth'), 5, 'net worth, $ millions');
// The two sources are built to agree. If they stop agreeing, the shares no longer describe the amounts.
for (const n of [...OWN, ...OWN.flatMap((x) => x[5]), ...OWE]) if (n[4]) near(all(...n[4]), n[3], 10, `DFA vs Z.1, ${n[1]}`);
near(all('Assets'), 192620804, 5, 'DFA total assets as first read');
need(dfa.Bottom50['Household count'] === '67473434', 'DFA household count changed: the release was revised');

// ---------- write ----------
const LICENSE = 'Board of Governors of the Federal Reserve System';
const shared = {
  termSets: [], terms: [], skipTermsByDefault: [], catchAll: null, source: LICENSE,
};
const pools = [{ kind: 'leaves', label: 'The most detailed items' }, { kind: 'groups', label: 'Group names (you also pick the layer)' }];
const flatten = (list, level = 0, parent = null) => list.flatMap(([id, title, def, , , kids]) =>
  [[id, level, parent, title, '', def], ...flatten(kids || [], level + 1, id)]);
const every = (list) => list.flatMap((n) => [n, ...every(n[5] || [])]);
function save(stats) {
  const out = path.join(root, `data/stats/${stats.taxonomy}.json`);
  fs.writeFileSync(out, JSON.stringify(stats));
  console.log(`wrote data/stats/${stats.taxonomy}.json: ${Object.keys(stats.values).length} nodes`);
}
const CREDIT = 'Source: Board of Governors of the Federal Reserve System, Financial Accounts of the United States (Z.1) and Distributional Financial Accounts.';
const NONPROFIT = 'Households only. Nonprofit organizations are taken out of the total and of most lines, but the Fed does not separate them for';
const shares = (verb) => [
  { key: 'top1', label: `Share ${verb} by the richest 1%`, unit: '%', kind: 'rate', weight: 'value', rollup: false, year: YEAR,
    source: 'Federal Reserve Distributional Financial Accounts', sourceUrl: DFA_PAGE, derived: true,
    note: 'The top 0.1% and the next 0.9% of households by net worth, added together. A Fed estimate that combines its accounts with the Survey of Consumer Finances. Not available for the finest split.' },
  { key: 'bottom50', label: `Share ${verb} by the bottom half`, unit: '%', kind: 'rate', weight: 'value', rollup: false, year: YEAR,
    source: 'Federal Reserve Distributional Financial Accounts', sourceUrl: DFA_PAGE, derived: true,
    note: 'The half of households with the lowest net worth. A Fed estimate that combines its accounts with the Survey of Consumer Finances. Not available for the finest split.' },
];
const valuesOf = (list) => Object.fromEntries(every(list).map(([id, , , v, cols]) =>
  [id, [v * M, cols ? pct(['TopPt1', 'RemainingTop1'], cols) : null, cols ? pct(['Bottom50'], cols) : null]]));

writeTaxonomy({
  ...shared, id: 'us-wealth', name: 'Household assets', label: 'What households own',
  fullName: 'Balance sheet of U.S. households: assets (Fed Financial Accounts, table S14.b)', subject: 'things households own',
  tagline: 'Homes, stocks, pensions: what American households own.',
  blurb: 'The Federal Reserve adds up everything U.S. households own, from homes and cars to stocks and pensions. ' +
    'Nothing is subtracted here: debts have a section of their own.',
  termNoun: 'kind of asset', termNounPlural: 'kinds of asset', fileNoun: 'asset',
  termExamples: ['Car', 'Savings account'], pools, defaultPool: ['leaves', 'groups'],
  findPlaceholder: 'Find an asset: home, stocks, pension…', boardLevels: ['class', 'item', 'detail'],
  example: { term: 'Stocks and mutual funds', node: 'equities' }, sourceUrl: Z1_PAGE,
  levels: [
    { key: 'class', name: 'Class', plural: 'classes', default: true },
    { key: 'item', name: 'Kind of asset', plural: 'kinds of asset', default: true },
    { key: 'detail', name: 'Detail', plural: 'details', default: true },
  ],
  nodes: flatten(OWN),
});
save({
  taxonomy: 'us-wealth', place: 'United States', defaultMeasure: 'value',
  measures: [
    { key: 'value', label: 'Value owned', unit: 'usd', kind: 'sum', year: YEAR,
      source: 'Federal Reserve Financial Accounts (Z.1), table S14.b, with S129.s and F6.2.s for pensions', sourceUrl: Z1_PAGE,
      note: `What things are worth, before subtracting debts. ${NONPROFIT} durable goods, private businesses, life insurance and pensions. Social Security is not counted.` },
    ...shares('held'),
  ],
  attribution: CREDIT, values: valuesOf(OWN),
});

writeTaxonomy({
  ...shared, id: 'us-debt', name: 'Household debts', label: 'What households owe',
  fullName: 'Balance sheet of U.S. households: liabilities (Fed Financial Accounts, table S14.b)', subject: 'household debts',
  tagline: 'Mortgages, student loans, credit cards: what American households owe.',
  blurb: 'The Federal Reserve adds up everything U.S. households owe. Homes come first by far: mortgages are more than two thirds of it.',
  termNoun: 'kind of debt', termNounPlural: 'kinds of debt', fileNoun: 'debt',
  termExamples: ['Car loan', 'Mortgage'], pools, defaultPool: ['leaves', 'groups'],
  findPlaceholder: 'Find a debt: mortgage, student loan…', boardLevels: ['item', 'detail'],
  example: { term: 'Student loans', node: 'students' }, sourceUrl: Z1_PAGE,
  levels: [
    { key: 'item', name: 'Kind of debt', plural: 'kinds of debt', default: true },
    { key: 'detail', name: 'Detail', plural: 'details', default: true },
  ],
  nodes: flatten(OWE),
});
save({
  taxonomy: 'us-debt', place: 'United States', defaultMeasure: 'value',
  measures: [
    { key: 'value', label: 'Amount owed', unit: 'usd', kind: 'sum', year: YEAR,
      source: 'Federal Reserve Financial Accounts (Z.1), tables S14.b and F4.3.s', sourceUrl: Z1_PAGE,
      note: `Balances owed at the end of the year, not new borrowing. ${NONPROFIT} mortgages and consumer credit.` },
    ...shares('owed'),
  ],
  attribution: CREDIT, values: valuesOf(OWE),
});

// ---------- who holds it: DFA only ----------
const usd = (n) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(1) + ' million' : Math.round(n / 1000) + ',000');
const from = (g) => `In ${cutDate.replace(/(\d+):Q3/, 'the third quarter of $1')}, a household needed about ${usd(cutoff[g])} in net worth to be in this group.`;
const WHO = [
  ['TopPt1', 'Top 0.1%', `The richest 1 in 1,000 households by net worth. ${from('TopPt1')}`],
  ['RemainingTop1', 'Next 0.9%', `The rest of the richest 1%. ${from('RemainingTop1')}`],
  ['Next9', 'Next 9%', `The rest of the richest 10%. ${from('Next9')}`],
  ['Next40', 'Next 40%', `Households above the middle but below the richest 10%. ${from('Next40')}`],
  ['Bottom50', 'Bottom 50%', 'The half of households with the lowest net worth.'],
];
const ITEMS = [
  ['Real estate', 'Homes and land (real estate)'], ['Consumer durables', 'Consumer durable goods'], ['Deposits', 'Bank deposits and cash'],
  ['Money market fund shares', 'Money market fund shares'], ['Debt securities', 'Bonds (debt securities)'], ['Loans (Assets)', 'Loans households have made'],
  ['Corporate equities and mutual fund shares', 'Stocks and investment funds'], ['Life insurance reserves', 'Life insurance reserves'],
  ['Annuities', 'Annuities'], ['DC pension entitlements', '401(k)s and similar accounts'], ['DB pension entitlements', 'Pensions with a promised benefit'],
  ['Miscellaneous other equity', 'Private businesses (other equity)'], ['Miscellaneous assets', 'Miscellaneous assets'],
];
const ITEM_DEF = {
  'DC pension entitlements': 'Defined contribution (DC) pension plans.',
  'DB pension entitlements': 'Accrued benefits to be paid in the future from defined benefit (DB) plans.',
  Annuities: 'Annuities sold by life insurers directly to individuals.',
};
const defOf = new Map(every(OWN).flatMap((n) => (n[4]?.length === 1 ? [[n[4][0], n[2]]] : [])));
const slug = (g, c) => `${g}.${c.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')}`;
const values = {};
for (const [g] of WHO) {
  near(held(g, ...ITEMS.map((i) => i[0])), held(g, 'Assets'), 10, `DFA assets of ${g}`);
  near(held(g, 'Assets') - held(g, 'Liabilities'), held(g, 'Net worth'), 5, `DFA net worth of ${g}`);
  const homes = held(g, 'Household count');
  values[g] = [held(g, 'Assets') * M, held(g, 'Net worth') * M, held(g, 'Liabilities') * M, homes, Math.round(held(g, 'Net worth') * M / homes)];
  for (const [c] of ITEMS) values[slug(g, c)] = [held(g, c) * M, null, null, null, null];
}
writeTaxonomy({
  ...shared, id: 'us-wealth-groups', name: 'Who owns it', label: 'Who owns it',
  fullName: 'Household wealth by wealth group (Fed Distributional Financial Accounts)', subject: 'wealth groups',
  tagline: 'The richest 1% mostly own stocks and businesses. The bottom half mostly owns homes.',
  blurb: 'The Federal Reserve splits U.S. households into five groups by net worth, which is what they own minus what they owe. ' +
    'Open a group to see what its wealth is made of.',
  termNoun: 'kind of asset', termNounPlural: 'kinds of asset', fileNoun: 'asset',
  termExamples: ['Homes', 'Stocks'], pools: [{ kind: 'groups', label: 'Wealth groups' }], defaultPool: ['groups'],
  findPlaceholder: 'Find a group or an asset…', boardLevels: ['group', 'item'],
  example: { term: 'Homes and land (real estate)', node: 'Bottom50.real-estate' }, sourceUrl: DFA_PAGE,
  levels: [
    { key: 'group', name: 'Wealth group', plural: 'wealth groups', default: true },
    { key: 'item', name: 'Kind of asset', plural: 'kinds of asset', default: true },
  ],
  nodes: WHO.flatMap(([g, title, def]) => [[g, 0, null, title, '', def],
    ...ITEMS.map(([c, t]) => [slug(g, c), 1, g, t, '', ITEM_DEF[c] || defOf.get(c) || null])]),
});
const src = { year: YEAR, source: 'Federal Reserve Distributional Financial Accounts', sourceUrl: DFA_PAGE };
const EST = 'A Fed estimate: its national accounts, split up with the Survey of Consumer Finances. Households only, without nonprofit organizations.';
save({
  taxonomy: 'us-wealth-groups', place: 'United States', defaultMeasure: 'assets',
  measures: [
    { key: 'assets', label: 'Value owned', unit: 'usd', kind: 'sum', ...src, note: `Everything the group owns, before subtracting its debts. ${EST}` },
    { key: 'netWorth', label: 'Net worth', unit: 'usd', kind: 'sum', ...src, note: `What the group owns minus what it owes. It cannot be split by kind of asset. ${EST}` },
    { key: 'debts', label: 'Debts', unit: 'usd', kind: 'sum', ...src, note: `Everything the group owes. See what households owe for the kinds of debt. ${EST}` },
    { key: 'households', label: 'Households', unit: 'households', kind: 'sum', ...src, note: 'Estimated number of households in the group. Groups are ranked by net worth.' },
    { key: 'perHousehold', label: 'Average net worth per household', unit: 'usd', kind: 'rate', weight: 'households', derived: true, ...src,
      note: 'Net worth divided by households. An average, so a few very rich households pull it up.' },
  ],
  attribution: CREDIT, values,
});
