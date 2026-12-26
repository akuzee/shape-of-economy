/* Shared by the build-bea-*.mjs scripts: the BEA national accounts workbooks.
 * One workbook per section, one sheet per table, millions of dollars, the
 * hierarchy given only by leading spaces (two per layer). Public domain.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readSheet } from './xlsx.mjs';
import { cached, root } from './download.mjs';

const BASE = 'https://apps.bea.gov/national/Release/XLS/';
export const refresh = process.argv.includes('--refresh');
export const ATTRIBUTION = 'Source: U.S. Bureau of Economic Analysis.';
export const FILES = {
  s1: ['Survey/Section1All_xls.xlsx', 'bea_Section1All.xlsx'],
  s2u: ['Underlying/Section2All_xls.xlsx', 'bea_Section2All_underlying.xlsx'],
  s3: ['Survey/Section3All_xls.xlsx', 'bea_Section3All.xlsx'],
};

export function check(what, got, want) {
  if (got !== want) throw new Error(`${what}: got ${got}, expected ${want}. The source changed; review before updating.`);
}

// Sheet positions move between releases, so sheets are looked up by name.
function sheetNumber(file, name) {
  const part = (p) => execFileSync('unzip', ['-p', file, p]).toString('utf8');
  const tag = [...part('xl/workbook.xml').matchAll(/<sheet [^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`name="${name}"`));
  if (!tag) throw new Error(`no sheet ${name} in ${file}`);
  const rid = /r:id="([^"]+)"/.exec(tag)[1];
  const rel = [...part('xl/_rels/workbook.xml.rels').matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`));
  return +/sheet(\d+)\.xml/.exec(rel)[1];
}

// → { title, published, rows: [{ line, depth, title, id, at(year) }] }, in dollars or percent.
export async function table(which, sheet, { unit = '[Millions of dollars' } = {}) {
  const file = await cached(BASE + FILES[which][0], FILES[which][1], { refresh });
  const raw = readSheet(file, sheetNumber(file, sheet));
  const head = raw.findIndex((r) => r[0] === 'Line');
  const top = raw.slice(0, head).map((r) => String(r[0] ?? ''));
  if (!top.some((t) => t.startsWith(unit))) throw new Error(`${sheet}: not in ${unit}`);
  const dollars = unit.includes('dollars');
  const col = new Map(raw[head].map((y, i) => [String(y), i]));
  const rows = [];
  for (const r of raw.slice(head + 1)) {
    if (!/^\d+$/.test(String(r[0] ?? '')) || !r[1]) continue;
    rows.push({
      line: +r[0],
      depth: /^ */.exec(r[1])[0].length / 2,
      // Drop footnote marks: "Interest payments\2\"
      title: String(r[1]).replace(/\\[\d,]+\\/g, '').trim(),
      id: r[2],
      at(year) {
        const v = r[col.get(String(year))];
        if (v === null || v === undefined || !Number.isFinite(+v)) return null;
        return dollars ? Math.round(+v) * 1e6 : +(+v).toFixed(1);
      },
    });
  }
  return { title: top[0], published: top.find((t) => t.startsWith('Data published')), rows };
}

// Parts must equal the published parent, give or take rounding.
export function addsUp(nodes, value) {
  const kids = new Map();
  for (const [id, , parent] of nodes) if (parent) kids.set(parent, [...(kids.get(parent) ?? []), id]);
  let worst = 0;
  for (const [p, ids] of kids) {
    if (value(p) === null || ids.every((id) => value(id) === null)) continue;
    const gap = value(p) - ids.reduce((a, id) => a + (value(id) ?? 0), 0);
    worst = Math.max(worst, Math.abs(gap));
    if (Math.abs(gap) > 4e6) throw new Error(`${p}: parts miss the total by ${gap}`);
  }
  return worst;
}

export function writeStats(stats) {
  const out = path.join(root, `data/stats/${stats.taxonomy}.json`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ place: 'United States', attribution: ATTRIBUTION, ...stats }));
  console.log(`wrote ${path.relative(root, out)}: ${Object.keys(stats.values).length} nodes, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}
