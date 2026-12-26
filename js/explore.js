/*
 * Explore: click through the tree with nothing at stake. Same columns as File it:
 * clicking a node opens its children to the right, and a card at the end
 * describes whatever was clicked last. Single-child chains open all the way
 * down, as in File it, so a broad occupation lands on its detailed one.
 *
 * With "Size by" on (only where the taxonomy has data/stats), a column is one
 * full-height bar split among the children by size instead of a list. The bar
 * stays true to scale: parts too thin to label are listed underneath it.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  let el, v, S, paint;
  let last = null;          // the node opened last, so a new setting keeps your place
  // Settings outlast one visit to Explore, but not the page.
  const size = { by: '', beside: '', even: false };

  function bind() {
    if (el) return;
    el = { board: $('ex-board'), size: $('ex-size'), by: $('ex-by'), beside: $('ex-beside'), besideWrap: $('ex-beside-wrap'), scale: $('ex-scale'), hint: $('ex-hint'), notes: $('ex-notes') };
    el.board.addEventListener('click', (e) => {
      const more = e.target.closest('.ex-more');
      if (more) return toggleSmall(more.closest('.pi-col'));
      const btn = e.target.closest('.pi-item[data-id]');
      if (btn && v) open(+btn.closest('.pi-col').dataset.depth, v.tax.byId.get(btn.dataset.id));
    });
    el.by.addEventListener('change', () => { size.by = el.by.value; settings(); });
    el.beside.addEventListener('change', () => { size.beside = el.beside.value; settings(); });
    for (const i of el.scale.querySelectorAll('input')) {
      i.addEventListener('change', () => { size.even = i.value === 'even'; settings(); });
    }
    let tall = 0;
    new ResizeObserver(() => {
      if (!v || !sized() || Math.abs(el.board.clientHeight - tall) < 3) return;
      tall = el.board.clientHeight;
      for (const c of el.board.querySelectorAll('.ex-sized')) c.refit();
    }).observe(el.board);
  }

  const sized = () => S && size.by;

  function controls() {
    el.size.hidden = !S;
    el.notes.hidden = true;
    if (!S) return;
    const keys = S.sums.map((m) => m.key);
    if (!keys.includes(size.by)) size.by = '';
    if (!keys.includes(size.beside) || size.beside === size.by || !size.by) size.beside = '';
    const opt = (m) => new Option(m.label, m.key);
    el.by.replaceChildren(new Option('Off', ''), ...S.sums.map(opt));
    el.by.value = size.by;
    el.beside.replaceChildren(new Option('Nothing', ''), ...S.sums.filter((m) => m.key !== size.by).map(opt));
    el.beside.value = size.beside;
    el.besideWrap.hidden = !size.by || keys.length < 2;
    el.scale.hidden = !size.by;
    for (const i of el.scale.querySelectorAll('input')) i.checked = (i.value === 'even') === size.even;
    el.hint.hidden = !size.by || !size.even;
    // What a measure leaves out belongs beside its shares, not behind a click.
    const used = [size.by, size.beside].filter(Boolean).map(S.measure);
    el.notes.hidden = !used.length;
    el.notes.replaceChildren(...Sizes.notes(S, used));
  }

  function settings() {
    controls();
    const at = last;
    el.board.replaceChildren(...first());
    if (at) v.path(at).forEach((n, i) => { if (!isOpen(n)) open(i, n); });
  }

  const isOpen = (n) => !!el.board.querySelector(`.pi-item.is-open[data-id="${CSS.escape(n.id)}"]`);

  function first() {
    const col = column(v.root, 0);
    requestAnimationFrame(() => col.refit?.());
    return [col, card(v.root)];
  }

  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const levelName = (l, plural) => (plural ? v.levelInfo(l).plural : v.levelInfo(l).name);

  function start(view, stats = null) {
    bind();
    v = view;
    S = stats;
    last = null;
    paint = S && Sizes.painter(v);
    controls();
    el.board.replaceChildren(...first());
  }

  function open(depth, n) {
    for (const c of [...el.board.children]) {
      if (!c.classList.contains('pi-col') || +c.dataset.depth > depth) c.remove();
    }
    mark(depth, n);
    let at = n;
    let d = depth;
    while (v.children(at).length) {
      el.board.append(column(at, d + 1));
      const kids = v.children(at);
      if (kids.length > 1) break;
      at = kids[0];
      mark(++d, at);
    }
    last = at;
    const info = card(at);
    el.board.append(info);
    for (const c of el.board.querySelectorAll('.ex-sized')) if (+c.dataset.depth > depth) c.refit();
    requestAnimationFrame(() => info.scrollIntoView({ inline: 'end', block: 'nearest', behavior: 'smooth' }));
  }

  function mark(depth, n) {
    const col = el.board.querySelector(`.pi-col[data-depth="${depth}"]`);
    col.classList.add('has-open');
    col.dataset.open = n.id;
    for (const b of col.querySelectorAll('.pi-item')) b.classList.toggle('is-open', b.dataset.id === n.id);
  }

  function item(c) {
    const b = node('button', 'pi-item');
    b.type = 'button';
    b.dataset.id = c.id;
    if (c.code) b.append(node('span', 'code', c.code));
    b.append(node('span', 't', c.title));
    const n = v.children(c).length;
    if (n) b.append(node('span', 'n', n + ' ›'));
    return b;
  }

  function column(parent, depth) {
    const kids = v.children(parent);
    const col = node('section', 'pi-col is-active ex-col');
    col.dataset.depth = depth;
    col.style.setProperty('--lvl', `var(--lvl-${Math.min(kids[0].level, 5)})`);
    const head = node('header', 'pi-col-head');
    head.append(node('span', 'lvl', levelName(kids[0].level, kids.length > 1)), node('span', 'count', String(kids.length)));
    const list = node('ol', 'pi-list');
    for (const c of kids) {
      const li = node('li');
      li.append(item(c));
      list.append(li);
    }
    if (sized()) {
      const s = S.split(v, parent, size.by);
      if (s.parts.length && s.base && !S.lopsided(s)) return sizedColumn(col, head, s);
      const a = S.amount(parent, size.by);
      const m = S.measure(size.by);
      const note = node('p', 'ex-scale-note', s.together && a.value !== null
        ? `Published only together: ${Stats.long(a.value, m)} for all of these.`
        : `No figures for “${m.label}” here, so this is the plain list.`);
      if (s.below.length) {
        note.textContent = (s.parts.length ? 'Some' : 'All') + ' of these are below zero, so they’re listed and not drawn.';
        for (const p of [...s.parts, ...s.below]) {
          const b = [...list.querySelectorAll('.pi-item')].find((x) => x.dataset.id === p.node.id);
          b.querySelector('.n')?.remove();
          b.append(node('span', 'n', Stats.short(p.value, m)));
        }
      }
      const other = !s.below.length && S.sizedBy(v, parent)[0];
      if (other) {
        const b = node('button', 'sz-crumb', `Size by “${other.label}” instead`);
        b.type = 'button';
        b.addEventListener('click', () => { size.by = other.key; settings(); });
        note.append(' ', b);
      }
      col.append(head, note, list);
      return col;
    }
    col.append(head, list);
    return col;
  }

  // ---------- sized columns ----------
  function sizedColumn(col, head, s) {
    const m = S.measure(size.by);
    const m2 = size.beside ? S.measure(size.beside) : null;
    const s2 = m2 ? S.split(v, s.node, m2.key) : null;
    const of2 = s2 && new Map(s2.parts.map((p) => [p.node.id, p]));
    const rateM = S.rateFor(m.key);
    const pay = rateM && /^(usd|cad)/.test(rateM.unit);   // a bare "23%" on a block would read as a share
    col.classList.add('ex-sized');
    const note = node('p', 'ex-scale-note');
    note.append(node('b', null, Stats.long(s.total, m)), s.below.length ? `. Shares are of the ${Stats.long(s.base, m)} above zero` : '', s.partial ? (s.node === v.root ? ' in the total shown' : ', sum of what’s published') : '', s.node === v.root ? `. ${S.place}, ${m.year}` : '');
    if (size.even) note.append(node('span', 'ex-warn', 'Heights evened out, not true shares'));
    const body = node('div', 'ex-body');
    const small = node('div', 'ex-small');
    const heads = node('div', 'ex-bar-heads');
    if (s2) heads.append(node('span', null, m.label), node('span', null, m2.label));
    const bars = node('div', 'ex-bars');
    body.append(bars, small);
    col.append(head, note, ...(s2 ? [heads] : []), body);

    const facts = (p) => {
      const q = of2?.get(p.node.id);
      const r = rateM && S.rate(p.node, rateM.key).value;
      return [
        `${Stats.pct(p.share)} · ${p.partial ? 'at least ' : ''}${Stats.long(p.value, m)}`, p.node.title,
        p.node.merged && `Published together: ${p.node.merged.map((x) => x.title).join('; ')}`,
        q && `${m2.label}: ${Stats.pct(q.share)} · ${Stats.long(q.value, m2)}`,
        r != null && `${rateM.label}: ${Stats.long(r, rateM)}`,
      ];
    };

    // Needs the column's real height, so it runs once the column is on the page.
    col.refit = () => {
      if (!col.isConnected) return;
      small.replaceChildren();
      bars.replaceChildren();
      const probe = Stats.fit(s, Math.max(220, body.clientHeight - 14), { even: size.even, min: 27 });
      const foot = probe.tail || s.below.length || s.missing.length || s.parts.some((p) => p.node.merged) ? 40 : 0;
      const px = Math.max(220, body.clientHeight - foot - 14);
      const f = Stats.fit(s, px, { even: size.even, min: 27 });
      const bar = node('div', 'ex-stack');
      bar.style.height = px + 'px';
      for (const p of f.shown) {
        const b = node(p.node.merged ? 'div' : 'button', 'pi-item ex-block');
        if (p.node.merged) b.classList.add('is-merged');
        else { b.type = 'button'; b.dataset.id = p.node.id; }
        b.style.height = p.px + 'px';
        paint(b, p.node);
        const t = node('span', 't', Board.short(p.node.title));
        const more = p.px > 62 ? 17 : 0;
        t.style.webkitLineClamp = Math.max(1, Math.floor((p.px - 10 - more) / 17));
        b.append(t, node('span', 'n', Stats.pct(p.share)));
        const r = rateM && S.rate(p.node, rateM.key).value;
        if (more) b.append(node('span', 'ex-amount', [Stats.short(p.value, m), pay && r != null && Stats.long(r, rateM)].filter(Boolean).join(' · ')));
        const kids = p.node.merged ? 0 : v.children(p.node).length;
        const say = facts(p).filter(Boolean);
        Sizes.setTip(b, ...say, kids > 1 && `${kids} parts inside`);
        if (!p.node.merged) b.setAttribute('aria-label', [say[1], say[0], ...say.slice(2)].join(', '));
        bar.append(b);
      }
      if (f.tail) bar.append(filler('sz-tail', f.tail, `${f.tail.parts.length} smaller`, Stats.long(f.tail.share * s.base, m)));
      if (f.rest) bar.append(filler('sz-rest', f.rest, 'Not broken out', Stats.long(f.rest.value, m), 'In the total, but in none of the parts'));
      bars.append(bar);
      if (s2?.base) bars.append(strip(f, px));

      // A merged block can't be opened, so the nodes inside it are listed below.
      const inside = [...f.shown, ...(f.tail?.parts || [])].flatMap((p) => p.node.merged || []);
      const tail = (f.tail?.parts || []).filter((p) => !p.node.merged);
      const n = (f.tail?.parts.length || 0) + s.missing.length + inside.length + s.below.length;
      if (n) {
        const more = node('button', 'ex-more');
        more.type = 'button';
        more.setAttribute('aria-expanded', 'false');
        more.append(node('span', null, [f.tail && `${f.tail.parts.length} smaller`, inside.length && `${inside.length} published together`,
          s.below.length && `${s.below.length} below zero`, s.missing.length && `${s.missing.length} with no figure`].filter(Boolean).join(', ')),
          node('span', 'n', f.tail ? Stats.pct(f.tail.share) : ''));
        const list = node('ol', 'pi-list ex-small');
        list.hidden = true;
        for (const p of [...tail, ...inside.map((x) => ({ node: x, joint: true })), ...s.below, ...s.missing.map((x) => ({ node: x }))]) {
          const b = item(p.node);
          b.querySelector('.n')?.remove();
          b.append(node('span', 'n', p.joint ? 'joint figure' : p.value < 0 ? Stats.short(p.value, m) : p.share === undefined ? 'no figure' : `${Stats.short(p.value, m)} · ${Stats.pct(p.share)}`));
          if (p.share !== undefined) Sizes.setTip(b, ...facts(p));
          const li = node('li');
          li.append(b);
          list.append(li);
        }
        small.append(more, list);
        if (col.dataset.small === 'open') toggleSmall(col, true);
      }
      small.hidden = !n;
      if (col.dataset.open) {
        for (const b of col.querySelectorAll('.pi-item')) b.classList.toggle('is-open', b.dataset.id === col.dataset.open);
        const inList = small.querySelector('.pi-item.is-open');
        if (inList && small.lastChild.hidden) toggleSmall(col, true);
      }
    };

    // The second measure as a slim bar in the same order and colors.
    function strip(f, px) {
      const g = size.even ? Stats.compress : (x) => x;
      const shown = f.shown.map((p) => ({ p, share: of2.get(p.node.id)?.share || 0 }));
      const tail = (f.tail?.parts || []).reduce((a, p) => a + (of2.get(p.node.id)?.share || 0), 0);
      const rest = Math.max(0, 1 - tail - shown.reduce((a, x) => a + x.share, 0));
      const all = shown.reduce((a, x) => a + g(x.share), 0) + g(tail) + g(rest > 0.003 ? rest : 0);
      const box = node('div', 'ex-stack ex-strip');
      box.style.height = px + 'px';
      box.setAttribute('aria-hidden', 'true');   // each block's label already says both
      const add = (share, dress, what) => {
        if (!share) return;
        const d = node('div');
        d.style.height = px * g(share) / all + 'px';
        if (px * g(share) / all >= 20) d.append(Stats.pct(share));
        dress(d);
        Sizes.setTip(d, `${Stats.pct(share)} · ${Stats.long(share * s2.base, m2)}`, what, m2.label);
        box.append(d);
      };
      for (const { p, share } of shown) add(share, (d) => paint(d, p.node), p.node.title);
      add(tail, (d) => d.classList.add('sz-tail'), `${f.tail?.parts.length} smaller`);
      add(rest > 0.003 ? rest : 0, (d) => d.classList.add('sz-rest'), 'Not broken out');
      return box;
    }
    return col;
  }

  function filler(cls, part, label, amount, why) {
    const isTail = cls === 'sz-tail';
    const d = node(isTail ? 'button' : 'div', `ex-filler ${cls}${isTail ? ' ex-more' : ''}`);
    if (isTail) { d.type = 'button'; d.tabIndex = -1; d.setAttribute('aria-hidden', 'true'); }   // the button under the bar is the same
    d.style.height = part.px + 'px';
    if (part.px >= 20) d.append(node('span', null, label), node('span', 'n', Stats.pct(part.share)));
    Sizes.setTip(d, `${Stats.pct(part.share)} · ${amount}`, label, why);
    return d;
  }

  function toggleSmall(col, on) {
    const list = col.querySelector('ol.ex-small');
    if (!list) return;
    list.hidden = on === undefined ? !list.hidden : !on;
    col.dataset.small = list.hidden ? '' : 'open';
    col.querySelector('.ex-small > .ex-more').setAttribute('aria-expanded', String(!list.hidden));
    if (!list.hidden) {
      const body = col.querySelector('.ex-body');
      const at = list.querySelector('.is-open') || list.previousSibling;
      body.scrollTop += at.getBoundingClientRect().top - body.getBoundingClientRect().top - (at === list.previousSibling ? body.clientHeight * 0.35 : 60);
    }
  }

  // Everything in the view below n, counted per layer.
  function holds(n) {
    const counts = new Map();
    (function walk(m) {
      for (const c of v.children(m)) {
        counts.set(c.level, (counts.get(c.level) || 0) + 1);
        walk(c);
      }
    })(n);
    return [...counts].map(([l, k]) => `${k.toLocaleString()} ${Tax.lower(levelName(l, k !== 1))}`);
  }

  function termsUnder(n) {
    const out = [];
    (function walk(m) {
      out.push(...(v.tax.termsByNode.get(m.id) || []));
      m.children.forEach(walk);
    })(n);
    return out;
  }

  function card(n) {
    const c = node('section', 'pi-result ex-card');
    const isRoot = n === v.root;
    c.append(node('p', 'ex-level', isRoot ? v.tax.fullName : levelName(n.level)));
    const h = node('h3');
    if (n.code) h.append(node('span', 'code', n.code));
    h.append(isRoot ? v.tax.name : n.title);
    c.append(h);
    if (!isRoot) {
      // The path doubles as navigation: on a phone the earlier columns are off-screen.
      const trail = node('div', 'trail');
      v.path(n).forEach((m, i) => {
        const b = node('button', 'trail-link', m.code || m.title);
        b.type = 'button';
        b.title = m.title;
        b.addEventListener('click', () => open(i, m));
        trail.append(b);
      });
      c.append(trail);
    }
    if (S) c.append(Sizes.numbers(S, v, n));
    if (n.def) c.append(node('p', 'def', n.def));
    const h2 = holds(n);
    if (h2.length) c.append(node('p', 'def', `Holds ${h2.join(', ')}.`));
    if (isRoot) c.append(node('p', 'is-a', 'Click any group to open it. Nothing here is scored.'));

    const terms = termsUnder(n);
    for (const set of v.tax.termSets) {
      const mine = terms.filter((t) => t.set === set.key);
      if (!mine.length) continue;
      const plural = set.nounPlural || v.tax.termNounPlural || 'terms';
      if (v.isLeaf(n)) {
        const p = node('p', 'also');
        const shown = mine.sort((a, b) => b.flag - a.flag).slice(0, 40);
        p.append(node('b', null, `${mine.length.toLocaleString()} ${plural} filed here: `),
          shown.map((t) => t.text).join(set.long ? ' · ' : ', ') + (mine.length > shown.length ? ' …' : ''));
        c.append(p);
      } else {
        c.append(node('p', 'also', `${mine.length.toLocaleString()} ${plural} are filed somewhere below.`));
      }
    }
    return c;
  }

  window.Explore = {
    start,
    stop() {
      v = null;
      S = null;
      if (el) el.board.replaceChildren();
    },
  };
})();
