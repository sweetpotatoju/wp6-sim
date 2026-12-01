// 브라우저 모듈 구문 검사 — 화면 없이 확인할 수 있는 범위 (node --check)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { suite, WP6_DIR } from './lib.mjs';

const t = suite('구문 검사');
const dirs = ['app', 'config', 'kernel', 'cells', 'equipment', 'logistics', 'operations', 'ocs', 'agent', 'visualization', 'ui', 'scenarios', 'asis'];
const files = dirs.flatMap((d) => {
  const dir = path.join(WP6_DIR, d);
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(m?js)$/.test(f)).map((f) => path.join(dir, f)) : [];
});
for (const f of [...files, path.join(WP6_DIR, 'server.mjs')]) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  t.check(path.relative(WP6_DIR, f).replaceAll('\\', '/'), r.status === 0, r.stderr.split('\n').find((l) => /Error/.test(l)) ?? '');
}
// importmap이 가리키는 파일이 실제로 있는지
const html = fs.readFileSync(path.join(WP6_DIR, 'index.html'), 'utf8');
const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
t.check('importmap three → 기존 vendor', fs.existsSync(path.resolve(WP6_DIR, map.three)) && fs.existsSync(path.resolve(WP6_DIR, map['three/addons/'])));
t.done();
