// 실측·사양 공정시간 가져오기 (docs/13 2절) — CSV → config/timing/site.js
//   node wp6-fms/tools/import-timing.mjs <timing.csv> [--out <site.js>] [--check]
// CSV 열: key,value,unit,source,ref,date,note  (첫 줄 머리글, 엑셀에서 'CSV UTF-8'로 저장)
//   source: MEASURED | VENDOR_SPEC | DERIVED | ASSUMED | DEMO_PLACEHOLDER · value 빈칸 = 입력 없음(null) · 키 목록은 config/timing/default.js
// --check: 검사만 하고 파일을 쓰지 않음. 오류가 있으면 종료 코드 1.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTiming } from '../config/timing/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function parseCsv(text) {
  const rows = [];
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const cells = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { cells.push(cur); cur = ''; } else cur += ch;
    }
    cells.push(cur); rows.push(cells.map((c) => c.trim()));
  }
  const [head, ...body] = rows, idx = (n) => head.indexOf(n);
  if (idx('key') < 0 || idx('value') < 0 || idx('source') < 0) throw new Error('머리글에 key,value,source 열이 필요합니다');
  const out = {}, dup = [];
  for (const r of body) {
    const k = r[idx('key')];
    if (out[k]) dup.push(k);
    const v = r[idx('value')];
    out[k] = { v: v === '' ? null : Number(v), unit: r[idx('unit')] || undefined, src: r[idx('source')], ref: r[idx('ref')] || undefined, date: r[idx('date')] || undefined, note: r[idx('note')] || undefined };
    for (const f of Object.keys(out[k])) if (out[k][f] === undefined) delete out[k][f];
  }
  return { entries: out, dup };
}

export function importTiming(csvText) {
  const { entries, dup } = parseCsv(csvText);
  const errors = [...validateTiming(entries), ...dup.map((k) => `${k}: 중복`)];
  const js = `// 실측(MEASURED)·사양(VENDOR_SPEC) 공정시간 — tools/import-timing.mjs가 CSV에서 생성 (직접 고치지 말고 CSV를 고쳐 다시 생성)\n// 생성: ${new Date().toISOString()} · ${Object.keys(entries).length}개 키\nexport const SITE_TIMING = ${JSON.stringify(entries, null, 2)};\n`;
  return { entries, errors, js };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file) { console.log('사용: node tools/import-timing.mjs <timing.csv> [--out <site.js>] [--check]'); process.exit(2); }
  const r = importTiming(fs.readFileSync(file, 'utf8'));
  const by = {}; for (const e of Object.values(r.entries)) by[e.src] = (by[e.src] ?? 0) + 1;
  console.log(`키 ${Object.keys(r.entries).length}개 · ${Object.entries(by).map(([s, n]) => `${s} ${n}`).join(' · ')}`);
  if (r.errors.length) { console.log(`✕ 오류 ${r.errors.length}건\n  ${r.errors.join('\n  ')}`); process.exit(1); }
  if (rest.includes('--check')) { console.log('✓ 검사 통과 (파일 쓰지 않음)'); process.exit(0); }
  const out = rest.includes('--out') ? rest[rest.indexOf('--out') + 1] : path.join(HERE, '../config/timing/site.js');
  fs.writeFileSync(out, r.js);
  console.log(`✓ ${out} 생성`);
}
