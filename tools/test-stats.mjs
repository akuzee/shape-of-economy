// Checks data/stats/<taxonomy>.json files. `node tools/test-stats.mjs [taxonomy-id]`
// Format: see DECISIONS.md, "Sizes".
import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('..', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root)));
const only = process.argv[2];
let bad = 0;
const fail = (m) => { bad++; if (bad < 40) console.error('  ✗ ' + m); };
for (const f of readdirSync(new URL('data/stats/', root)).filter((f) => f.endsWith('.json') && (!only || f === only + '.json'))) {
  const s = read('data/stats/' + f), tax = read(`data/taxonomies/${s.taxonomy}.json`);
  const nodes = new Map(tax.nodes.map((n) => [n[0], n])), kids = new Map();
  for (const n of tax.nodes) if (n[2]) kids.set(n[2], [...(kids.get(n[2]) || []), n[0]]);
  const keys = s.measures.map((m) => m.key);
  for (const m of s.measures) {
    for (const k of ['key', 'label', 'unit', 'kind', 'year', 'source', 'sourceUrl', 'note']) if (!m[k]) fail(`${f} ${m.key}: no ${k}`);
    if (!['sum', 'rate'].includes(m.kind)) fail(`${f} ${m.key}: kind ${m.kind}`);
    if (m.kind === 'rate' && !keys.includes(m.weight)) fail(`${f} ${m.key}: a rate needs a weight measure`);
  }
  if (!keys.includes(s.defaultMeasure)) fail(`${f}: defaultMeasure`);
  for (const [id, row] of Object.entries(s.values)) {
    if (!nodes.has(id)) { fail(`${f}: ${id} is not in the taxonomy`); continue; }
    if (row.length !== keys.length) fail(`${f} ${id}: ${row.length} values for ${keys.length} measures`);
    row.forEach((v, i) => { if (v !== null && !Number.isFinite(v)) fail(`${f} ${id} ${keys[i]}: ${v}`); });
  }
  s.measures.forEach((m, i) => {
    const has = (id) => s.values[id]?.[i] ?? null;
    if (m.kind === 'sum') for (const [p, cs] of kids) {
      const v = has(p); if (v === null) continue;
      const sum = cs.reduce((a, c) => a + (has(c) || 0), 0);
      // Children may fall short (suppressed cells); they may not exceed the parent.
      if (sum > v + Math.abs(v) * 0.02 + 100) fail(`${f} ${m.key}: children of ${p} add to ${sum}, parent is ${v}`);
    }
    const cover = tax.levels.map((l, L) => { const at = tax.nodes.filter((n) => n[1] === L); return `${l.key} ${at.filter((n) => has(n[0]) !== null).length}/${at.length}`; });
    console.log(`${s.taxonomy} · ${m.key} (${m.year}): ${cover.join(', ')}`);
  });
}
if (bad) { console.error(`${bad} problems`); process.exit(1); }
console.log('stats OK');
