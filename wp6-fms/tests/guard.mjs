// 기존 프로젝트 보호 — wp6-fms/ 밖에 변경된 파일이 없는지 (지시서 15절: "기존 프로젝트의 파일 변경이 없는지")
//  · jin-3d 안: git status에서 wp6-fms/ 밖 변경 (사용자가 기존 프로젝트를 직접 수정 중이면 그 변경도 보고됨)
//  · 독립 프로젝트(wp6-standalone.json 있음): 원본에서 복사한 공유 자산(three.js · GLB)의 SHA-256이 그대로인지
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { suite, ROOT } from './lib.mjs';

const t = suite('기존 프로젝트 보호');
const manifest = path.join(ROOT, 'wp6-standalone.json');
if (fs.existsSync(manifest)) {
  const { shared } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const bad = Object.entries(shared).filter(([f, h]) => { const p = path.join(ROOT, f); return !fs.existsSync(p) || crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== h; }).map(([f]) => f);
  t.check(`독립 프로젝트: 공유 자산 ${Object.keys(shared).length}개 체크섬 그대로 (three.js · 기존 GLB)`, !bad.length, bad.slice(0, 10).join(', '));
} else {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: ROOT, encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    t.skip('git status', r.error?.message ?? r.stderr.trim());
  } else {
    const outside = r.stdout.split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, '')).filter((p) => !p.startsWith('wp6-fms/'));
    t.check('wp6-fms/ 밖 변경 없음', !outside.length, outside.slice(0, 10).join(', '));
  }
}
t.done();
