/*
 * Sizes: the shape of the taxonomy by weight. A pie of the whole; click a slice
 * and its own pie opens next to it, with the pies you came through kept as a
 * path. The list beside it is the legend, the exact numbers, and the keyboard
 * and screen-reader route: every slice has a row that does the same thing.
 *
 * Also home to the pieces Explore's sized columns share: colors, the tooltip,
 * and the block of numbers on a node's card.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const { short, long, pct } = Stats;
  let el, v, S, paint, onPath, more;
  let key = null;        // the sum measure the slices are cut by
  let shade = '';        // '' = by group, or a rate measure's key
  let form = 'pie';
  let chain = [];        // [{ node, open, skip }]: open is where node's children fork
  let picked = null;     // a node with nothing below it, shown in the detail card

  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const svg = (tag, attrs) => {
    const n = document.createElementNS(SVG, tag);
    for (const [k, x] of Object.entries(attrs)) n.setAttribute(k, x);
    return n;
  };
  const name = (n) => Board.short(n.title);
  // With a top group missing, shares are of what's there, not of everything.
  const whole = (stats, view, k) => (stats.amount(view.root, k).partial ? 'the total shown' : allOf(view.tax));
  const allOf = (tax) => tax.whole || 'all ' + Tax.lower(tax.label);

  // ---------- shared: color ----------
  // A node wears the hue of its tile on the Map. Siblings also differ
  // by a small fixed step, set by their alphabetical place and never by their
  // size, so changing the measure doesn't repaint them.
  const STEPS = [0, 2, -1, 1, -2];
  function painter(view) {
    const { tax } = view;
    const map = Tax.view(tax, { levels: tax.boardLevels || tax.defaultLevels });
    const hues = new Map(map.children(map.root).map((n, i) => [n.id, Board.hueAt(i)]));
    const spare = new Map(view.children(view.root).map((n, i) => [n.id, Board.hueAt(i)]));
    const hue = (n) => {
      const line = tax.ancestors(n);
      const hit = line.find((m) => hues.has(m.id)) || line.find((m) => spare.has(m.id));
      return hit ? hues.get(hit.id) ?? spare.get(hit.id) : 0;
    };
    return (target, n) => {
      const h = hue(n);
      const row = view.children(view.parent(n) || view.root);
      const kin = row.filter((m) => hue(m) === h);
      target.style.setProperty('--h', h);
      target.style.setProperty('--s', STEPS[kin.length > 1 ? kin.indexOf(n) % STEPS.length : row.indexOf(n) % 3] || 0);
      target.classList.add('sz-fill');
    };
  }

  // ---------- shared: tooltip ----------
  // data-tip holds up to three lines: the number, the name, anything else.
  // It only repeats what the list or the block's label says.
  const setTip = (target, ...lines) => { target.dataset.tip = lines.filter(Boolean).join('\n'); };
  let tipBox = null;
  function tipAt(target, x, y) {
    if (!tipBox) { tipBox = node('div', 'sz-tip'); tipBox.setAttribute('aria-hidden', 'true'); document.body.append(tipBox); }
    tipBox.hidden = !target;
    if (!target) return;
    tipBox.replaceChildren(...target.dataset.tip.split('\n').map((t, i) => node(i ? 'span' : 'b', null, t)));
    const r = tipBox.getBoundingClientRect();
    tipBox.style.left = Math.max(6, Math.min(x + 14, innerWidth - r.width - 6)) + 'px';
    tipBox.style.top = Math.max(6, y + 18 + r.height > innerHeight ? y - r.height - 10 : y + 18) + 'px';
  }
  document.addEventListener('pointermove', (e) => {
    const t = e.pointerType === 'mouse' && e.target.closest?.('[data-tip]');
    if (t || tipBox) tipAt(t || null, e.clientX, e.clientY);
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target.matches?.(':focus-visible[data-tip]') ? e.target : null;
    if (!t) { if (tipBox) tipAt(null); return; }
    const r = t.getBoundingClientRect();
    tipAt(t, r.left, Math.min(r.bottom, innerHeight - 10) - 14);
  });
  for (const ev of ['click', 'scroll', 'focusout']) document.addEventListener(ev, () => tipBox && tipAt(null), true);

  // ---------- shared: a node's numbers ----------
  function numbers(stats, view, n) {
    const box = node('section', 'nums');
    const isRoot = n === view.root;
    const up = isRoot ? null : view.parent(n) || view.root;
    let any = false;
    const cell = stats.cellOf(n);
    if (cell) {
      box.append(node('p', 'num-share', `Published only as one figure for ${cell.merged.map(name).join('; ')}. The figures below are for all of them together.`));
      n = cell;
    }
    for (const m of stats.measures) {
      const isSum = m.kind === 'sum';
      const a = isSum ? stats.amount(n, m.key) : stats.rate(n, m.key);
      const row = node('div', 'num');
      row.append(node('span', 'num-label', `${m.label}, ${stats.place} ${m.year}`));
      row.append(node('b', a.value === null ? 'is-none' : null, long(a.value, m)));
      if (a.value !== null) {
        any = true;
        const say = [];
        if (isSum && !isRoot && !a.partial) {
          const s = stats.shares(view, n, m.key, up);
          if (up !== view.root && s.parent !== null) say.push(`${pct(s.parent)} of ${name(up)}`);
          if (s.whole !== null) say.push(`${pct(s.whole)} of ${whole(stats, view, m.key)}`);
        }
        if (isSum && a.partial) say.push(isRoot ? 'total shown: some parts have no figure' : 'sum of what’s published');
        else if (isSum && !a.own) say.push('added up from the parts below');
        if (!isSum && !a.own) {
          say.push(`average of the parts below, weighted by ${Tax.lower(stats.measure(m.weight).label)}` +
            (a.covered < 0.995 ? ` (covers ${pct(a.covered)})` : ''));
        }
        if (say.length) row.append(node('span', 'num-share', say.join(' · ')));
        // Total pay is easy to misread as payroll, so its caveat isn't folded away.
        if (m.key === 'pay') row.append(node('span', 'num-share num-est', m.note));
      }
      box.append(row);
    }
    if (!any) {
      box.replaceChildren(node('p', 'num-share', 'No sizes are published for this one.'));
      return box;
    }
    const about = node('details', 'num-about');
    about.append(node('summary', null, 'Where these numbers come from'));
    about.append(...notes(stats, stats.measures));
    box.append(about);
    return box;
  }

  // Each measure's note and source, plus any credit line the publisher asks for.
  function notes(stats, ms) {
    const credits = new Set([stats.attribution, ...ms.map((m) => m.attribution)].filter(Boolean));
    return [...ms.map((m) => sourceNote(stats, m)), ...[...credits].map((t) => node('p', null, t))];
  }

  function sourceNote(stats, m) {
    const p = node('p');
    p.append(node('b', null, `${m.label} (${[stats.place, m.year].filter(Boolean).join(', ')}). `), m.note + ' ');
    if (m.derived) p.append('Worked out by us from the source. ');
    if (/^https?:/.test(m.sourceUrl)) {
      const a = node('a', null, m.source);
      a.href = m.sourceUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      p.append(a);
    } else p.append(m.source);
    return p;
  }

  // ---------- the view ----------
  function bind() {
    if (el) return;
    el = {};
    for (const id of ['tax', 'measure', 'shade', 'shade-wrap', 'crumbs', 'path', 'main', 'title', 'sub', 'more', 'fig', 'scale', 'detail', 'list', 'note']) {
      el[id] = $('sz-' + id);
    }
    el.measure.addEventListener('change', () => {
      // Re-walk the path: under another measure it may stop sooner or go further,
      // and "N smaller" is a different N.
      const here = picked || chain.filter((c) => !c.skip).at(-1).node;
      key = el.measure.value;
      openAt(here.id);
    });
    el.shade.addEventListener('change', () => { shade = el.shade.value; render(); });
    for (const r of document.querySelectorAll('input[name="sz-form"]')) {
      r.addEventListener('change', () => {
        form = r.value;
        const cut = chain.findIndex((c) => c.skip);
        if (cut > 0) chain.length = cut;
        render();
      });
    }
    $('view-sizes').addEventListener('click', (e) => {
      const t = e.target.closest('[data-go], [data-skip], [data-back]');
      if (!t || !v) return;
      const byKey = e.detail === 0;   // Enter or Space on a button
      if (t.dataset.back) back(+t.dataset.back);
      else if (t.dataset.skip) push({ ...chain.at(-1), skip: +t.dataset.skip });
      else go(v.tax.byId.get(t.dataset.go));
      if (byKey) (picked ? el.detail : el.title).focus();
    });
    // Pointing at a slice marks its row, and the other way round.
    const mark = (e) => {
      const id = e.target.closest?.('[data-mark]')?.dataset.mark;
      for (const x of $('view-sizes').querySelectorAll('.is-lit')) x.classList.remove('is-lit');
      if (id) for (const x of $('sz-body').querySelectorAll(`[data-mark="${CSS.escape(id)}"]`)) x.classList.add('is-lit');
    };
    for (const ev of ['pointerover', 'focusin']) $('sz-body').addEventListener(ev, mark);
    let width = 0;
    new ResizeObserver(() => {
      if (v && Math.abs(el.fig.clientWidth - width) > 4) { width = el.fig.clientWidth; draw(); }
    }).observe(el.fig);
  }

  function onKey(e) {
    if (e.key !== 'Escape' || e.target.closest?.('select')) return;
    if (picked) { picked = null; render(); } else if (chain.length > 1) back(chain.length - 1);
  }

  function start(view, stats, { at = null, sections = [], linked = () => null, onTaxonomy, onNode = () => {} } = {}) {
    bind();
    v = view;
    S = stats;
    onPath = onNode;
    more = (n) => {
      const t = linked(n.id);
      el.more.hidden = !t;
      if (!t) return;
      const b = node('button', 'ghost-btn', `Related section: ${t.label}`);
      b.type = 'button';
      b.addEventListener('click', () => onTaxonomy(t.id));
      el.more.replaceChildren(b, node('small', null, 'It may count things differently, so don’t expect the totals to match.'));
    };
    paint = painter(v);
    if (!S.sums.some((m) => m.key === key)) key = S.defaultSum;
    if (!S.rates.some((m) => m.key === shade)) shade = '';
    el.tax.replaceChildren(...sections);
    el.tax.value = v.tax.id;
    el.tax.onchange = () => onTaxonomy(el.tax.value);
    el.measure.replaceChildren(...S.sums.map((m) => new Option(m.label, m.key)));
    el.measure.value = key;
    el['shade-wrap'].hidden = !S.rates.length;
    el.shade.replaceChildren(new Option('Group', ''), ...S.rates.map((m) => new Option(m.label, m.key)));
    el.shade.value = shade;
    document.addEventListener('keydown', onKey);
    openAt(at);
  }

  // Put the path back from a link's node id.
  function openAt(id) {
    chain = [{ node: v.root, open: fork(v.root), skip: 0 }];
    picked = null;
    const n = id && v.tax.byId.has(id) ? v.resolve(id) : null;
    if (n) for (const m of v.path(n)) step(m);
    render();
  }

  // The first node at or below n whose children are a real choice, or null.
  function fork(n) {
    let at = n;
    // Pass an only child, unless it's just a piece of its parent.
    while (v.children(at).length === 1 && !S.split(v, at, key).rest) at = v.children(at)[0];
    if (!v.children(at).length) return null;
    const s = S.split(v, at, key);
    return s.parts.length || s.below.length ? at : null;
  }

  function step(n) {
    // An only child was already passed through on the way to the fork.
    if (chain.some((c) => c.open && v.path(c.open).includes(n))) return;
    const open = fork(n);
    if (open) { chain.push({ node: n, open, skip: 0 }); picked = null; } else picked = n;
  }

  function go(n) {
    step(n);
    render();
    if (picked) reveal(el.detail); else reveal(el.main);
  }
  function push(c) { chain.push(c); picked = null; render(); reveal(el.main); }
  function back(depth) { chain.length = depth; picked = null; render(); }
  function reveal(target) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }

  const limits = () => (form === 'pie' ? { max: 10, min: 0.015 } : { max: 40, min: 0.003 });
  const cut = (c) => Stats.slices(S.split(v, c.open || c.node, key), { ...limits(), skip: c.skip });
  const mapOnly = (level) => /\(map only\)/.test(level.name);
  const label = (c) => (c.skip ? `${S.split(v, c.open, key).parts.length - c.skip} smaller` : c.node === v.root ? cap(allOf(v.tax)) : name(c.node));
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  function render() {
    const m = S.measure(key);
    const c = chain.at(-1);
    el.crumbs.replaceChildren(...chain.map((x, i) => {
      const li = node('li');
      const last = i === chain.length - 1;
      const b = node(last ? 'span' : 'button', last ? null : 'sz-crumb', label(x));
      if (last) b.setAttribute('aria-current', 'page');
      else { b.type = 'button'; b.dataset.back = i + 1; }
      li.append(b);
      return li;
    }));

    const s = cut(c);
    el.title.textContent = c.skip ? `${label(c)} in ${c.node === v.root ? allOf(v.tax) : name(c.node)}` : label(c);
    const say = [];
    if (s.base || S.split(v, c.open || c.node, key).below.length) {
      say.push(long(c.skip ? s.base : S.split(v, c.open || c.node, key).total, m));
      if (c.skip) {
        say.push(`${pct(s.base / S.split(v, c.open, key).base)} of ${c.node === v.root ? allOf(v.tax) : name(c.node)}`, 'shares below are of these only');
      } else if (c.node !== v.root && !S.amount(c.node, key).partial) {
        const sh = S.shares(v, c.node, key);
        const up = v.parent(c.node) || v.root;
        if (up !== v.root && sh.parent !== null) say.push(`${pct(sh.parent)} of ${name(up)}`);
        if (sh.whole !== null) say.push(`${pct(sh.whole)} of ${whole(S, v, key)}`);
      }
      if (!c.skip && S.amount(c.open || c.node, key).partial) say[0] += c.node === v.root ? ', total shown' : ', sum of what’s published';
      const rm = !c.skip && S.rateFor(key);
      const r = rm && S.rate(c.node, rm.key);
      if (r && r.value !== null) say.push(`${Tax.lower(rm.label)} ${long(r.value, rm)}${r.own ? '' : ' (weighted average)'}`);
    } else say.push(`No figures for ${Tax.lower(m.label)} here`);

    renderPath();
    draw();
    renderDetail();
    renderList(s);
    const all = S.split(v, c.open || c.node, key);
    if (!c.skip && S.lopsided(all)) say.push(`${all.parts.length ? 'some parts' : 'all parts'} are below zero, so these are bars, not a pie`);
    else if (!c.skip && all.below.length) say.push(`shares are of the ${long(s.base, m)} above zero`);
    el.sub.replaceChildren(node('b', null, `${S.place}, ${m.year}`), ' · ' + say.join(' · '));
    el.note.replaceChildren(...notes(S, [m, S.measure(shade)].filter(Boolean)));
    const top = v.levelInfo(v.levels[0]);
    if (c.node === v.root && !c.skip && mapOnly(top)) {
      el.note.prepend(node('p', null, `These ${v.children(v.root).length} groups are our own, as on the map. The classification itself starts one layer down.`));
    }
    const last = picked || chain.filter((x) => x.node !== v.root).at(-1)?.node;
    more(last || v.root);
    onPath(last ? last.id : null);
  }

  // Colors for one pie: by group, or by where each part's rate falls in this pie.
  function colors(s) {
    const byRate = shade && scale(s);
    return (target, p) => {
      if (!byRate) return paint(target, p.node);
      const r = S.rate(p.node, shade).value;
      if (r === null) { target.classList.add('sz-none'); return; }
      const x = byRate.at(r);
      target.classList.add('sz-seq');
      target.classList.toggle('is-deep', Math.abs(x) > 0.55);
      if (S.measure(shade).signed) target.classList.add(x < 0 ? 'sz-down' : 'sz-up');
      target.style.setProperty('--p', Math.round(Math.abs(x) * 100) + '%');
    };
  }
  function scale(s) {
    const rs = s.shown.map((p) => S.rate(p.node, shade).value).filter((r) => r !== null);
    if (!rs.length) return null;
    const lo = Math.min(...rs);
    const hi = Math.max(...rs);
    if (S.measure(shade).signed) {   // zero stays neutral
      const far = Math.max(-lo, hi) || 1;
      return { lo: -far, hi: far, at: (r) => r / far };
    }
    return { lo, hi, at: (r) => (hi > lo ? (r - lo) / (hi - lo) : 0.5) };
  }

  const mergedNote = (n) => n.merged && `Published together: ${n.merged.map(name).join('; ')}`;
  const tipFor = (p) => {
    const m = S.measure(key);
    const r = S.rates.map((x) => [x, S.rate(p.node, x.key).value]).filter(([, y]) => y !== null)
      .map(([x, y]) => `${x.label}: ${long(y, x)}`);
    return [`${pct(p.share)} · ${p.partial ? 'at least ' : ''}${long(p.value, m)}`, p.node.title, mergedNote(p.node), ...r];
  };

  // Everything one figure draws, in order: parts, the tail, the gap.
  function pieces(s, fill) {
    const m = S.measure(key);
    const out = s.shown.map((p) => ({
      share: p.share, name: name(p.node), mark: p.node.id, id: p.node.id,
      dress: (t) => {
        fill(t, p);
        setTip(t, ...tipFor(p));
        if (p.node.merged) t.classList.add('is-merged'); else t.dataset.go = p.node.id;
      },
    }));
    if (s.tail) {
      out.push({ share: s.tail.share, name: `${s.tail.count} smaller`, mark: '+tail', id: '+tail',
        dress: (t) => { t.classList.add('sz-tail'); setTip(t, `${pct(s.tail.share)} · ${long(s.tail.value, m)}`, `${s.tail.count} smaller, click to open`); t.dataset.skip = s.tail.skip; } });
    }
    if (s.rest) {
      out.push({ share: s.rest.share, name: 'Not broken out', mark: '+rest', id: '+rest',
        dress: (t) => { t.classList.add('sz-rest'); setTip(t, `${pct(s.rest.share)} · ${long(s.rest.value, m)}`, 'Not broken out', 'In the total, but in none of the parts'); } });
    }
    return out;
  }

  // ---------- pies ----------
  function ring(a, b, r, hole) {
    const full = b - a > 0.99999;
    const at = (t, q) => `${(q * Math.sin(2 * Math.PI * t)).toFixed(2)} ${(-q * Math.cos(2 * Math.PI * t)).toFixed(2)}`;
    const mid = (a + b) / 2;
    const big = 0;   // two half arcs each way, so a full ring needs no special case
    return `M${at(a, r)}A${r} ${r} 0 ${big} 1 ${at(mid, r)}A${r} ${r} 0 ${big} 1 ${at(b, r)}` +
      `${full ? 'M' : 'L'}${at(b, hole)}A${hole} ${hole} 0 ${big} 0 ${at(mid, hole)}A${hole} ${hole} 0 ${big} 0 ${at(a, hole)}Z`;
  }

  function wrapText(text, chars, lines) {
    const out = [''];
    for (const w of text.split(' ')) {
      const line = out.at(-1);
      if (!line || (line + ' ' + w).length <= chars) out[out.length - 1] = line ? line + ' ' + w : w;
      else out.push(w);
    }
    if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].slice(0, chars - 1).replace(/[\s,]+$/, '') + '…'; }
    return out.map((l) => (l.length > chars + 2 ? l.slice(0, chars) + '…' : l));
  }

  function pie(s, fill, { r, W, H, labels }) {
    const root = svg('svg', { viewBox: `${-W / 2} ${-H / 2} ${W} ${H}`, width: W, height: H, 'aria-hidden': 'true' });
    const hole = r * 0.46;
    const notes = [];
    let at = 0;
    for (const p of pieces(s, fill)) {
      if (!(p.share > 0)) continue;
      const g = svg('g', { class: 'sz-slice', 'data-mark': p.mark });
      const path = svg('path', { d: ring(at, at + p.share, r, hole), 'fill-rule': 'evenodd' });
      p.dress(path);
      g.append(path);
      const mid = at + p.share / 2;
      const a = 2 * Math.PI * mid;
      const inside = p.share >= 0.055;
      if (labels !== 'none' && inside) {
        const q = (r + hole) / 2;
        const t = svg('text', { x: q * Math.sin(a), y: -q * Math.cos(a) + 4.5, class: 'sz-pct' });
        for (const c of ['is-deep', 'sz-seq', 'sz-rest', 'sz-tail', 'sz-none']) if (path.classList.contains(c)) t.classList.add(c);
        t.textContent = pct(p.share);
        g.append(t);
      }
      if (labels === 'out' && p.share >= 0.025) {
        notes.push({ a, right: Math.sin(a) >= 0, y: -(r + 16) * Math.cos(a), lines: wrapText(inside ? p.name : `${p.name} ${pct(p.share)}`, 19, 2) });
      }
      root.append(g);
      at += p.share;
    }
    // Names around the outside, pushed apart on each side until none touch.
    for (const side of [true, false]) {
      const mine = notes.filter((n) => n.right === side).sort((a, b) => a.y - b.y);
      const tall = (n) => n.lines.length * 14 + 6;
      let floor = -H / 2 + 4;
      for (const n of mine) { n.top = Math.max(floor, n.y - tall(n) / 2); floor = n.top + tall(n); }
      let ceil = H / 2 - 4;
      for (const n of mine.slice().reverse()) { n.top = Math.min(n.top, ceil - tall(n)); ceil = n.top; }
      for (const n of mine) {
        const sign = side ? 1 : -1;
        const y = n.top + tall(n) / 2;
        const x = sign * (r + 20);
        root.append(svg('path', { class: 'sz-lead', d: `M${(r + 2) * Math.sin(n.a)} ${-(r + 2) * Math.cos(n.a)}L${(r + 9) * Math.sin(n.a)} ${-(r + 9) * Math.cos(n.a)}L${x - sign * 4} ${y}` }));
        const t = svg('text', { class: 'sz-name', 'text-anchor': side ? 'start' : 'end' });
        n.lines.forEach((l, i) => {
          const sp = svg('tspan', { x, y: n.top + 14 + i * 14 });
          sp.textContent = l;
          t.append(sp);
        });
        root.append(t);
      }
    }
    return root;
  }

  function renderPath() {
    const m = S.measure(key);
    const out = [];
    chain.slice(0, -1).forEach((c, i) => {
      const s = cut(c);
      const next = chain[i + 1];
      const b = node('button', 'sz-step');
      b.type = 'button';
      b.dataset.back = i + 1;
      const line = next.skip ? [] : v.path(next.node);
      const part = S.split(v, c.open, key).parts.find((p) => line.includes(p.node));
      // A link can land inside a part this pie only counts among its smaller ones.
      const chosen = part && s.shown.some((p) => p.node === part.node) ? part.node.id : '+tail';
      const fig = pie(s, colors(s), { r: 52, W: 112, H: 112, labels: 'none' });
      for (const g of fig.querySelectorAll('.sz-slice')) {
        g.classList.toggle('is-off', g.dataset.mark !== chosen);
        const p = g.firstChild;
        for (const k of ['go', 'skip', 'tip']) delete p.dataset[k];
        delete g.dataset.mark;
      }
      const whole = c.skip ? s.base : S.split(v, c.open, key).total;
      b.append(fig, node('span', 'sz-step-name', label(c)), node('span', 'sz-step-n', short(whole, m)));
      b.setAttribute('aria-label', `Back to ${label(c)}, ${long(whole, m)}`);
      const link = node('span', 'sz-link', next.skip ? pct(s.tail?.share) : part ? pct(part.value / s.base) : '');
      link.setAttribute('aria-hidden', 'true');
      out.push(b, link);
    });
    el.path.hidden = !out.length;
    el.path.replaceChildren(...out);
    el.path.scrollLeft = el.path.scrollWidth;
  }

  function draw() {
    if (!v) return;
    const c = chain.at(-1);
    const s = cut(c);
    const m = S.measure(key);
    const fill = colors(s);
    const W = Math.max(240, el.fig.clientWidth || 480);
    el.fig.classList.toggle('is-blocks', form !== 'pie');
    const all = S.split(v, c.open || c.node, key);
    if (!c.skip && S.lopsided(all)) el.fig.replaceChildren(signedBars(all));
    else if (!s.base) el.fig.replaceChildren(node('p', 'sz-empty', 'Nothing to draw for this measure.'));
    else if (form === 'pie') {
      const out = W >= 480;
      const r = out ? Math.min(170, (W - 290) / 2) : Math.min(165, W / 2 - 6);
      const H = out ? Math.max(2 * r + 70, 330) : 2 * r + 8;
      const mid = node('div', 'sz-mid');
      mid.append(node('b', null, short(c.skip ? s.base : S.split(v, c.open || c.node, key).total, m)), node('span', null, m.label), node('span', null, S.place));
      mid.style.width = r * 0.84 + 'px';
      el.fig.replaceChildren(pie(s, fill, { r, W, H, labels: out ? 'out' : 'in' }), mid);
    } else el.fig.replaceChildren(blocks(s, fill, W));
    if (picked && s.shown.some((p) => p.node === picked)) for (const x of el.fig.querySelectorAll('[data-mark]')) x.classList.toggle('is-off', x.dataset.mark !== picked.id);

    const sc = shade && scale(s);
    el.scale.hidden = !sc;
    if (sc) {
      const rm = S.measure(shade);
      el.scale.replaceChildren(node('span', null, rm.label), node('span', null, short(sc.lo, rm)), node('i'), node('span', null, short(sc.hi, rm)));
      el.scale.classList.toggle('is-signed', rm.signed);
    }
  }

  // Parts on both sides of zero, as bars from one baseline.
  function signedBars(s) {
    const m = S.measure(key);
    const rows = [...s.parts, ...s.below];
    const hi = Math.max(0, ...rows.map((p) => p.value));
    const lo = Math.min(0, ...rows.map((p) => p.value));
    const box = node('div', 'sz-signed');
    box.setAttribute('aria-hidden', 'true');
    for (const p of rows) {
      const b = node('div', 'sz-signed-row');
      b.dataset.mark = p.node.id;
      b.dataset.go = p.node.id;
      setTip(b, long(p.value, m), p.node.title);
      const track = node('span', 'sz-track');
      const bar = node('i');
      paint(bar, p.node);
      bar.style.left = 100 * (Math.min(0, p.value) - lo) / (hi - lo || 1) + '%';
      bar.style.width = 100 * Math.abs(p.value) / (hi - lo || 1) + '%';
      const zero = node('u');
      zero.style.left = 100 * -lo / (hi - lo || 1) + '%';
      track.append(bar, zero);
      b.append(node('span', null, name(p.node)), track, node('b', null, short(p.value, m)));
      box.append(b);
    }
    return box;
  }

  function blocks(s, fill, W) {
    const H = Math.round(Math.max(320, Math.min(460, W * 0.68)));
    const box = node('div', 'sz-blocks');
    box.style.height = H + 'px';
    box.setAttribute('aria-hidden', 'true');
    const ps = pieces(s, fill).filter((p) => p.share > 0);
    Stats.treemap(ps.map((p) => p.share), W, H).forEach((q, i) => {
      const p = ps[i];
      const b = node('div', 'sz-tile');
      Object.assign(b.style, { left: q.x + 'px', top: q.y + 'px', width: q.w + 'px', height: q.h + 'px' });
      const inner = node('div');
      p.dress(inner);
      if (q.w > 40 && q.h > 22) {
        if (q.w > 78 && q.h > 40) {
          const t = node('span', null, p.name);
          t.style.webkitLineClamp = Math.max(1, Math.floor((q.h - 26) / 15));
          inner.append(t);
        }
        inner.append(node('b', null, pct(p.share)));
      }
      b.dataset.mark = p.mark;
      b.append(inner);
      box.append(b);
    });
    return box;
  }

  function renderDetail() {
    el.detail.hidden = !picked;
    if (!picked) return;
    const level = node('p', 'ex-level', v.levelInfo(picked.level).name);
    const h = node('h3');
    if (picked.code) h.append(node('span', 'code', picked.code));
    h.append(picked.title);
    el.detail.replaceChildren(level, h);
    if (picked.def) el.detail.append(node('p', 'def', picked.def));
    // Nothing to draw below: say why, offer a measure that can, and keep the names reachable.
    const kids = v.children(picked);
    if (kids.length) {
      const m = S.measure(key);
      el.detail.append(node('p', 'def', S.split(v, picked, key).together
        ? 'The groups below this are published only together, as one figure.'
        : `There are no figures for “${m.label}” below this group.`));
      const other = S.sizedBy(v, picked)[0];
      if (other) {
        const b = node('button', 'ghost-btn sz-switch', `Size by “${other.label}” instead`);
        b.type = 'button';
        b.addEventListener('click', () => { key = el.measure.value = other.key; openAt(picked.id); });
        el.detail.append(b);
      }
      const ul = node('ul', 'sz-kids');
      for (const k of kids) {
        const li = node('li');
        const b = node('button', 'sz-crumb', name(k));
        b.type = 'button';
        b.dataset.go = k.id;
        li.append(b);
        ul.append(li);
      }
      el.detail.append(ul);
    }
    el.detail.append(numbers(S, v, picked));
  }

  function renderList(s) {
    const m = S.measure(key);
    const rm = S.measure(shade) || S.rateFor(key);
    const fill = colors(s);
    const line = (tag, { mark, title, code, value, share, extra, dress }) => {
      const li = node('li');
      const b = node(tag, 'sz-row');
      if (tag === 'button') b.type = 'button';
      if (mark) b.dataset.mark = mark;
      const sw = node('i', 'sz-sw');
      dress?.(sw);
      for (const k of ['tip', 'go', 'skip']) if (sw.dataset[k]) { if (k !== 'tip') b.dataset[k] = sw.dataset[k]; delete sw.dataset[k]; }
      const t = node('span', 'sz-row-t', title);
      if (code) t.prepend(node('span', 'code', code));
      if (extra) t.append(node('small', null, extra));
      b.append(sw, t, node('span', 'sz-row-v', value), node('span', 'sz-row-s', share));
      li.append(b);
      return li;
    };
    const ps = pieces(s, fill);
    const rows = s.shown.map((p, i) => {
      const r = rm && S.rate(p.node, rm.key).value;
      const li = line(p.node.merged ? 'div' : 'button', {
        ...ps[i], title: name(p.node), code: p.node.code, value: (p.partial ? '≥ ' : '') + short(p.value, m), share: S.lopsided(S.split(v, chain.at(-1).open || chain.at(-1).node, key)) ? '' : pct(p.share),
        extra: [mergedNote(p.node), r != null && `${rm.label}: ${long(r, rm)}`].filter(Boolean).join('. '),
      });
      li.firstChild.classList.toggle('is-open', picked === p.node);
      return li;
    });
    if (s.tail) {
      rows.push(line('button', { ...ps[s.shown.length], title: `${s.tail.count} smaller`, value: short(s.tail.value, m), share: pct(s.tail.share), extra: 'Open them as their own pie' }));
      if (form !== 'pie') rows.at(-1).querySelector('small').textContent = 'Open them on their own';
    }
    if (s.rest) {
      rows.push(line('div', { ...ps.at(-1), title: 'Not broken out', value: short(s.rest.value, m), share: pct(s.rest.share), extra: 'In the total, but in none of the parts' }));
    }
    const ol = node('ol', 'sz-rows');
    ol.append(...rows);
    el.list.replaceChildren(ol);
    const c = chain.at(-1);
    const { below, missing } = S.split(v, c.open || c.node, key);
    if (below.length && !c.skip) {
      const ul = node('ul', 'sz-rows');
      ul.append(...below.map((p) => line('button', { title: name(p.node), code: p.node.code, value: short(p.value, m), share: '', mark: p.node.id, dress: (t) => { t.dataset.go = p.node.id; if (S.lopsided(S.split(v, c.open || c.node, key))) paint(t, p.node); } })));
      el.list.append(node('p', 'sz-under', S.lopsided(S.split(v, c.open || c.node, key)) ? 'Below zero' : 'Below zero, so subtracted and not in the chart'), ul);
    }
    const gone = c.skip ? [] : missing;
    if (gone.length) {
      const d = node('details', 'sz-gone');
      d.append(node('summary', null, `${gone.length} with no figure`));
      d.open = gone.length <= 3;
      const ul = node('ul', 'sz-rows');
      ul.append(...gone.map((n) => line('button', { title: name(n), code: n.code, value: 'no figure', share: '', dress: (t) => { t.dataset.go = n.id; } })));
      d.append(ul);
      el.list.append(d);
    }
  }

  window.Sizes = {
    start, openAt, painter, setTip, numbers, notes,
    stop() {
      v = null;
      document.removeEventListener('keydown', onKey);
      if (tipBox) tipBox.hidden = true;
      if (el) for (const k of ['path', 'fig', 'list', 'detail']) el[k].replaceChildren();
    },
  };
})();
