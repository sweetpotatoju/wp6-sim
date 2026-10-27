// 테스트 공용 — 기존 프로젝트 tests/*.mjs와 같은 check(name, ok, info) 형식
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WP6_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(WP6_DIR, '..');

export function suite(title) {
  let pass = 0, fail = 0, skip = 0;
  console.log(`\n■ ${title}`);
  return {
    check(name, ok, info = '') { ok ? pass++ : fail++; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); },
    skip(name, why) { skip++; console.log(`  SKIP  ${name}  — ${why}`); },
    done() {
      console.log(`  → ${pass} 통과 · ${fail} 실패${skip ? ` · ${skip} 건너뜀` : ''}`);
      process.exitCode = fail ? 1 : 0;
    },
  };
}
