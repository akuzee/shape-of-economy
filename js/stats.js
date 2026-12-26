/*
 * Sizes for a taxonomy (data/stats/<id>.json) — no DOM. Runs in the browser
 * (window.Stats) and in node (module.exports).
 *
 * Two kinds of measure, never mixed up:
 *   sum   people, dollars: parts add up, so a share of the parent means something
 *   rate  median pay: parts don't add up; a missing parent is a weighted average
 *
 * A null means "not published". Children may add up to less than their parent;
 * that gap is `rest` ("not broken out") and is always shown, never spread over
 * the children.
 *
 * `combined` lists cells the source publishes only merged: one figure for several
 * nodes. If the merged cell is a whole parent, the figure is already on it
 * (`together` in split). Otherwise it is one part standing in for its nodes.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Stats = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  // Gaps smaller than this share of the parent are rounding, not missing data.
  const ROUNDING = 0.003;

  function index(raw, tax) {
    const at = new Map(raw.measures.map((m, i) => [m.key, i]));
    const measures = raw.measures.map((m, i) => {
      const signed = m.kind === 'rate' && Object.values(raw.values).some((row) => row[i] < 0);
      // Pay and growth average over a group; a share held by the four largest firms
      // doesn't. The file says so with `rollup: false` (or `average: false`); without it, a percentage
      // that isn't a change is only shown where published.
      return { ...m, signed, rollup: m.rollup ?? m.average ?? (m.kind === 'sum' || signed || !isPct(m.unit)) };
    });
    const perJob = payPerJob(measures);
    if (perJob) measures.push(perJob);
    const byKey = new Map(measures.map((m) => [m.key, m]));

    // A merged cell poses as a childless node, so everything below can size it.
    const merged = (raw.combined || []).map((c) => ({
      id: '+' + c.code, code: c.code, title: c.title, parent: c.parent, children: [],
      merged: c.nodes.map((id) => tax.byId.get(id)), values: c.values,
    }));
    const cells = new Map();
    for (const c of merged) for (const n of c.merged) cells.set(n.id, c);

    const own = (n, key) => {
      const { ratio } = byKey.get(key);
      if (ratio) {
        const [a, b] = ratio.map((k) => own(n, k));
        return a !== null && b ? a / b : null;
      }
      return (n.merged ? n.values : raw.values[n.id])?.[at.get(key)] ?? null;
    };
    const top = { id: '', children: tax.roots };
    const real = (n) => (n.merged ? n : n.id ? tax.byId.get(n.id) : top);
    // Swap children that have no figure of their own for the merged cell holding them.
    const withCells = (n, kids, key) => {
      const out = [];
      for (const k of kids) {
        const c = cells.get(k.id);
        const use = c && c.code !== n.id && own(k, key) === null && own(c, key) !== null;
        if (!use) out.push(k); else if (!out.includes(c)) out.push(c);
      }
      return out;
    };
    const memo = (fn) => {
      const seen = new Map();
      return (n, key) => {
        const k = key + ' ' + n.id;
        if (!seen.has(k)) seen.set(k, fn(real(n), key));
        return seen.get(k);
      };
    };

    // → { value, own, partial }. Without a published figure the children are
    // added up; `partial` says some of them are missing, so it's a lower bound.
    const amount = memo((n, key) => {
      const v = own(n, key);
      if (v !== null) return { value: v, own: true, partial: false };
      if (!byKey.get(key).rollup) return { value: null, own: false, partial: false };
      const kids = withCells(n, n.children, key).map((c) => amount(c, key));
      const known = kids.filter((k) => k.value !== null);
      return {
        value: known.length ? known.reduce((a, k) => a + k.value, 0) : null,
        own: false,
        partial: known.length < kids.length || known.some((k) => k.partial),
      };
    });

    // → { value, own, covered }. Without a published figure: the children's rates
    // averaged by the measure's weight. `covered` is the share of weight they hold.
    const rate = memo((n, key) => {
      const v = own(n, key);
      if (v !== null) return { value: v, own: true, covered: 1 };
      if (!byKey.get(key).rollup) return { value: null, own: false, covered: 0 };
      const w = byKey.get(key).weight;
      let sum = 0;
      let weight = 0;
      for (const c of withCells(n, n.children, w)) {
        const r = rate(c, key);
        const a = amount(c, w).value;
        if (r.value === null || !a) continue;
        sum += r.value * a;
        weight += a;
      }
      const all = amount(n, w).value;
      return { value: weight ? sum / weight : null, own: false, covered: weight && all ? Math.min(1, weight / all) : 0 };
    });

    const measure = (key) => byKey.get(key) || null;

    /*
     * A node's children in view, biggest first:
     *   base     what 100% means here
     *   parts    [{ node, value, share, partial }]   (partial: at least this much)
     *   missing  children with no figure
     *   below    [{ node, value }] children under zero, which no slice can show; with
     *            any of those, the parts' shares are of what's above zero
     *   total    the node's own figure (under base when something is subtracted)
     *   rest     { value, share } published for the parent but for none of the children, or null
     *   own      the base is a published total, not our sum
     *   together the children are only published as one figure, which is the parent's
     */
    function split(v, n, key) {
      const total = amount(n, key);
      const parts = [];
      const missing = [];
      const below = [];
      for (const c of withCells(n, v.children(n), key)) {
        const a = amount(c, key);
        if (a.value === null) missing.push(c);
        else if (a.value < 0) below.push({ node: c, value: a.value });
        else parts.push({ node: c, value: a.value, partial: a.partial });
      }
      parts.sort((a, b) => b.value - a.value);
      const sum = parts.reduce((a, p) => a + p.value, 0);
      const net = sum + below.reduce((a, p) => a + p.value, 0);
      let gap = Math.max(0, (total.value || 0) - net);
      // Each printed figure can be off by half a step, and the errors add up.
      const slack = (byKey.get(key).step || 0) / 2 * (parts.length + below.length + 1);
      if (gap <= slack + 1e-9) gap = 0;
      const base = sum + gap;
      for (const p of parts) p.share = base ? p.value / base : 0;
      const rest = base && gap / base > ROUNDING ? { value: gap, share: gap / base } : null;
      return { node: n, key, base, total: total.value ?? base, below, own: total.own, partial: total.partial, parts, missing, rest, together: merged.some((c) => c.code === n.id) };
    }

    // Share of the parent in view and of the whole; null where there's no figure.
    function shares(v, n, key, up = v.parent(n) || v.root) {
      const a = amount(n, key);
      const of = (m) => {
        const { base: t, below } = split(v, m, key);
        // Where something is subtracted, the parts' shares aren't shares of the total.
        if (below.length) return null;
        return a.value === null || a.value < 0 || !t ? null : a.value / t;
      };
      return { parent: n === v.root ? null : of(up), whole: n === v.root ? null : of(v.root) };
    }

    return {
      ...raw, measures, measure, amount, rate, split, shares,
      value: (n, key) => (measure(key).kind === 'sum' ? amount(n, key) : rate(n, key)).value,
      // The merged cell a node's figure is hidden in, if any.
      cellOf: (n) => (own(n, raw.defaultMeasure) === null && cells.get(n.id)) || null,
      // The rate that goes with a sum: the one averaged by it, else pay, else the first.
      rateFor(key) {
        const rates = measures.filter((m) => m.kind === 'rate');
        return rates.find((m) => m.weight === key) || rates.find((m) => money(m.unit)) || rates[0] || null;
      },
      // Sum measures that do have figures for a node's children in view.
      // Only one part above zero and some below: a pie would be one full circle.
      lopsided: (s) => s.below.length > 0 && s.parts.length < 2,
      sizedBy: (v, n) => measures.filter((m) => m.kind === 'sum' && split(v, n, m.key).parts.length),
      sums: measures.filter((m) => m.kind === 'sum'),
      rates: measures.filter((m) => m.kind === 'rate'),
      defaultSum: (measure(raw.defaultMeasure)?.kind === 'sum' && raw.defaultMeasure) ||
        measures.find((m) => m.kind === 'sum')?.key || null,
    };
  }

  // Average pay, where a file has total pay and jobs from one source and year but no wage.
  function payPerJob(measures) {
    const get = (k) => measures.find((m) => m.key === k);
    const pay = get('pay');
    const jobs = get('employment');
    if (!pay || !jobs || get('wage') || pay.kind !== 'sum' || jobs.kind !== 'sum' || pay.year !== jobs.year) return null;
    return {
      key: 'payPerJob', label: 'Average pay per job', unit: pay.unit + '/yr', kind: 'rate', weight: 'employment',
      ratio: ['pay', 'employment'], derived: true, rollup: true, signed: false,
      year: pay.year, source: pay.source, sourceUrl: pay.sourceUrl,
      note: `${pay.label} divided by ${jobs.label.toLowerCase()}, where both are published.`,
    };
  }

  // "Evened out": close to a log scale, but zero stays zero. 90% : 1% : 0.1%
  // comes out near 15 : 4 : 1.
  const compress = (share) => Math.log1p(share / 0.002);

  /*
   * A bar `px` tall. Parts too short to hold a label (`min` px) go into one tail.
   * → { shown: [{…part, px}], tail: { parts, share, px } | null, rest: {…, px} | null }
   */
  function fit(s, px, { min = 24, even = false } = {}) {
    const f = even ? compress : (x) => x;
    const live = s.parts.filter((p) => p.share > 0);
    const known = live.reduce((a, p) => a + p.share, 0);
    const restW = s.rest ? f(s.rest.share) : 0;
    let k = live.length;
    let head = live.reduce((a, p) => a + f(p.share), 0);
    let headShare = known;
    let tailW = 0;
    for (; k > 0; k--) {
      tailW = k < live.length ? f(Math.max(0, known - headShare)) : 0;
      if (px * f(live[k - 1].share) / (head + tailW + restW) >= min) break;
      head -= f(live[k - 1].share);
      headShare -= live[k - 1].share;
    }
    if (!k) tailW = live.length ? f(known) : 0;
    const sum = (k ? head : 0) + tailW + restW || 1;
    const size = (w) => px * w / sum;
    const small = s.parts.slice(k);
    return {
      shown: live.slice(0, k).map((p) => ({ ...p, px: size(f(p.share)) })),
      tail: small.length ? { parts: small, share: small.reduce((a, p) => a + p.share, 0), px: size(tailW) } : null,
      rest: s.rest ? { ...s.rest, px: size(restW) } : null,
    };
  }

  /*
   * One pie: at most `max` slices of at least `min`, then a tail. `skip` starts
   * after the parts an earlier pie already showed; that pie is only of the
   * leftovers, so its 100% is their sum (`base`) and it has no `rest`.
   */
  function slices(s, { skip = 0, max = 10, min = 0.015 } = {}) {
    const pool = s.parts.slice(skip);
    const base = skip ? pool.reduce((a, p) => a + p.value, 0) : s.base;
    const of = (p) => ({ ...p, share: base ? p.value / base : 0 });
    let k = 0;
    while (k < pool.length && k < max && (k < 3 || pool[k].value / base >= min)) k++;
    if (pool.length - k === 1) k++;   // "1 smaller" is just that one, by name
    const small = pool.slice(k);
    const value = small.reduce((a, p) => a + p.value, 0);
    return {
      base,
      shown: pool.slice(0, k).map(of),
      tail: small.length ? { count: small.length, skip: skip + k, value, share: base ? value / base : 0 } : null,
      rest: skip ? null : s.rest,
    };
  }

  // Squarified treemap: items [{ w }] in descending order → [{ x, y, w, h }] in the same order.
  function treemap(weights, W, H) {
    const total = weights.reduce((a, b) => a + b, 0);
    const out = [];
    if (!total) return weights.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
    const area = weights.map((w) => w * W * H / total);
    let x = 0, y = 0, w = W, h = H, i = 0;
    const worst = (sum, big, small, side) =>
      Math.max(side * side * big / (sum * sum), small ? sum * sum / (side * side * small) : Infinity);
    while (i < area.length) {
      const side = Math.min(w, h);
      let sum = area[i];
      let j = i + 1;
      while (j < area.length &&
        worst(sum + area[j], area[i], area[j], side) <= worst(sum, area[i], area[j - 1], side)) sum += area[j++];
      const thick = side ? sum / side : 0;
      let at = 0;
      for (; i < j; i++) {
        const len = thick ? area[i] / thick : 0;
        out.push(w >= h ? { x, y: y + at, w: thick, h: len } : { x: x + at, y, w: len, h: thick });
        at += len;
      }
      if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    }
    return out;
  }

  // ---------- numbers as text ----------
  const trim = (x) => (x >= 100 ? Math.round(x).toLocaleString('en-US') : String(+x.toFixed(x >= 10 ? 1 : 2)));
  function scaled(v, names) {
    const a = Math.abs(v);
    for (const [size, name] of [[1e12, names[3]], [1e9, names[2]], [1e6, names[1]], [1e3, names[0]]]) {
      // Compare after rounding, so 999,999 reads "1M" and not "1,000K".
      if (name && a >= size * 0.9995) return trim(v / size) + name;
    }
    return plain(v);
  }
  // Hours a day need their decimals; heads don't.
  const plain = (v) => (Math.abs(v) < 100 ? String(+v.toFixed(2)) : Math.round(v).toLocaleString('en-US'));
  const money = (unit) => /^(usd|cad)(?:\/(.+))?$/.exec(unit);
  const SIGN = { usd: '$', cad: 'C$' };
  const PER = { yr: 'a year', hr: 'an hour' };
  const isPct = (unit) => unit === '%' || unit === 'percent';

  // Short form for charts and lists: "3.2M", "$1.4T", "$48,060".
  function short(v, m) {
    if (v === null || v === undefined) return 'n/a';
    if (isPct(m.unit)) {
      const n = +v.toFixed(1);
      return (n < 0 ? '−' : m.signed && n > 0 && /change|growth/i.test(m.label) ? '+' : '') + Math.abs(n) + '%';
    }
    if (m.unit === 'hours') return plain(v) + ' h';
    const c = money(m.unit);
    if (m.kind === 'rate') {
      const n = Math.abs(v) < 100 && !Number.isInteger(v) ? v.toFixed(2) : Math.round(v).toLocaleString('en-US');
      return (c ? SIGN[c[1]] : '') + n;
    }
    return (v < 0 ? '−' : '') + (c ? SIGN[c[1]] : '') + scaled(Math.abs(v), ['K', 'M', 'B', 'T']);
  }
  // Long form with its unit: "3,185,450 people", "$1.42 trillion", "$48,060 a year".
  function long(v, m) {
    if (v === null || v === undefined) return 'not published';
    if (isPct(m.unit)) return short(v, m);
    const c = money(m.unit);
    if (c && c[2]) return `${short(v, m)} ${PER[c[2]] || 'per ' + c[2]}`;
    if (c) return (v < 0 ? '−' : '') + SIGN[c[1]] + (m.kind === 'rate' ? short(v, m).replace(/^\D+/, '') : scaled(Math.abs(v), [null, ' million', ' billion', ' trillion']));
    return `${m.kind === 'rate' && m.unit !== 'hours' ? short(v, m) : plain(v)} ${m.unit}`;
  }
  function pct(share) {
    if (share === null || share === undefined) return '';
    const p = share * 100;
    if (p > 0 && p < 0.1) return '<0.1%';
    if (p < 9.95) return +p.toFixed(1) + '%';
    if (p > 99 && p < 99.95) return p.toFixed(1) + '%';
    return Math.round(p) + '%';
  }

  return { index, compress, fit, slices, treemap, short, long, pct };
});
