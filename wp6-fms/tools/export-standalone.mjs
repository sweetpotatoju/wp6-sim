// 독립 프로젝트로 내보내기 — wp6-fms/와 읽기 전용 공유 자산(three.js, 기존 GLB 5개)을 같은 상대 경로 구조로 복사한다.
//   node wp6-fms/tools/export-standalone.mjs <대상 폴더> [--sync]
// 대상 구조:  <대상>/wp6-fms/ · <대상>/vendor/three/ · <대상>/assets/blender/*.glb  (+ 루트 README·package.json·wp6-standalone.json)
// 코드의 상대 경로(../vendor/three, ../assets/blender)가 그대로라 수정 없이 실행된다.
// 공유 파일은 SHA-256을 wp6-standalone.json에 기록 → 대상 프로젝트의 guard 테스트가 "공유 자산 변경 없음"을 확인.
// --sync: 이미 내보낸 폴더에 wp6-fms/와 공유 자산만 다시 덮어씀 (대상의 루트 파일·.git·.vscode는 건드리지 않음).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SHARED_GLB } from '../server.mjs';

const WP6 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), SRC = path.resolve(WP6, '..');
const args = process.argv.slice(2), sync = args.includes('--sync'), dest = args.find((a) => !a.startsWith('--'));
if (!dest) { console.error('사용법: node wp6-fms/tools/export-standalone.mjs <대상 폴더> [--sync]'); process.exit(2); }
const OUT = path.resolve(dest);
if (OUT === SRC || OUT.startsWith(SRC + path.sep)) { console.error(`대상이 원본 프로젝트 안입니다: ${OUT}`); process.exit(2); }
const exists = fs.existsSync(OUT) && fs.readdirSync(OUT).length > 0;
if (exists && !sync) { console.error(`대상 폴더가 비어 있지 않습니다: ${OUT}\n  다시 동기화하려면 --sync`); process.exit(2); }
if (sync && !fs.existsSync(path.join(OUT, 'wp6-standalone.json'))) { console.error(`--sync 대상이 내보낸 폴더가 아닙니다 (wp6-standalone.json 없음): ${OUT}`); process.exit(2); }

const SKIP = new Set(['node_modules', '.git', 'data']);
// three.js 애드온 중 WP6가 쓰지 않는 폴더 (후처리 효과·셰이더) — 복사·체크섬 목록에서 제외 (대상 .gitignore에도 있음)
const SKIP_THREE = new Set(['addons/postprocessing', 'addons/shaders']);
function copyDir(from, to, skip = () => false) {
  fs.mkdirSync(to, { recursive: true });
  let n = 0;
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name) || skip(path.join(from, e.name))) continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) n += copyDir(a, b, skip); else { fs.copyFileSync(a, b); n++; }
  }
  return n;
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const list = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(path.join(dir, e.name)) : [path.join(dir, e.name)]));

// 1) wp6-fms (sync면 지우고 다시 — 원본에서 지운 파일이 남지 않게)
if (sync) fs.rmSync(path.join(OUT, 'wp6-fms'), { recursive: true, force: true });
const nWp6 = copyDir(WP6, path.join(OUT, 'wp6-fms'));
// 2) 공유 자산 (읽기 전용): vendor/three (쓰지 않는 애드온 제외) + 서버가 공개하는 기존 GLB
const threeSrc = path.join(SRC, 'vendor', 'three'), threeRel = (p) => path.relative(threeSrc, p).split(path.sep).join('/');
const nThree = copyDir(threeSrc, path.join(OUT, 'vendor', 'three'), (p) => SKIP_THREE.has(threeRel(p)));
fs.mkdirSync(path.join(OUT, 'assets', 'blender'), { recursive: true });
for (const g of SHARED_GLB) fs.copyFileSync(path.join(SRC, 'assets', 'blender', `${g}.glb`), path.join(OUT, 'assets', 'blender', `${g}.glb`));
const shared = [...list(path.join(OUT, 'vendor', 'three')), ...SHARED_GLB.map((g) => path.join(OUT, 'assets', 'blender', `${g}.glb`))]
  .map((f) => path.relative(OUT, f).split(path.sep).join('/'))
  .filter((f) => ![...SKIP_THREE].some((d) => f.startsWith(`vendor/three/${d}/`))).sort();   // 예전에 복사돼 남아 있는 파일도 목록에서 제외
const git = spawnSync('git', ['log', '-1', '--format=%h %cs'], { cwd: SRC, encoding: 'utf8' });
const manifest = {
  note: 'WP6 시뮬레이터 독립 프로젝트 — 공유 자산은 원본 jin-3d에서 복사한 읽기 전용 파일 (wp6-fms/tests/guard.mjs가 체크섬 확인)',
  source: { project: 'jin-3d', commit: git.status === 0 ? git.stdout.trim() : null, exportedAt: new Date().toISOString() },
  shared: Object.fromEntries(shared.map((f) => [f, sha(path.join(OUT, f))])),
};
fs.writeFileSync(path.join(OUT, 'wp6-standalone.json'), JSON.stringify(manifest, null, 2) + '\n');

// 3) 루트 파일 (처음 내보낼 때만 — 대상에서 고친 내용 보존)
const put = (name, text) => { const f = path.join(OUT, name); if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); } };
put('package.json', JSON.stringify({ name: 'wp6-sim', private: true, description: 'WP6 유연생산 10-Cell 3D 시뮬레이터 (독립 프로젝트)', type: 'module', scripts: { start: 'node wp6-fms/server.mjs', test: 'node wp6-fms/tests/run.mjs' } }, null, 2) + '\n');
put('.gitignore', 'node_modules/\nwp6-fms/data/\nvendor/three/addons/postprocessing/\nvendor/three/addons/shaders/\nwp6-fms/assets/preview/\n.env\n.env.*\n*.log\n');
put('.gitattributes', 'vendor/three/** -text\n*.glb binary\n*.png binary\n');   // 공유 자산 줄바꿈 변환 금지 (체크섬 유지)
put('.vscode/launch.json', JSON.stringify({ version: '0.2.0', configurations: [
  { type: 'node', request: 'launch', name: 'WP6 서버 (8766)', program: '${workspaceFolder}/wp6-fms/server.mjs' },
  { type: 'node', request: 'launch', name: 'WP6 테스트 전체', program: '${workspaceFolder}/wp6-fms/tests/run.mjs', console: 'integratedTerminal' },
] }, null, 2) + '\n');
put('README.md', `# WP6 유연생산 10-Cell 3D 시뮬레이터

jin-3d 프로젝트에서 독립시킨 WP6 시뮬레이터입니다. 본문 설명·설계 문서는 [wp6-fms/README.md](wp6-fms/README.md) · [wp6-fms/docs/](wp6-fms/docs/README.md).

## 실행
\`\`\`bash
npm start                 # = node wp6-fms/server.mjs → http://127.0.0.1:8766/wp6-fms/  (포트: WP6_PORT=9000 npm start)
npm test                  # = node wp6-fms/tests/run.mjs (전체 테스트)
\`\`\`
Node.js 18 이상. VS Code에서는 실행 및 디버그(F5) → "WP6 서버 (8766)".

## 폴더
| 폴더 | 내용 |
|---|---|
| \`wp6-fms/\` | 시뮬레이터 (커널·물류·셀·OCS·Agent·3D·UI·테스트·문서·Blender 스크립트) |
| \`vendor/three/\` | three.js r186 (원본 프로젝트에서 복사, 읽기 전용 · MIT 라이선스 \`vendor/three/LICENSE\`) |
| \`assets/blender/\` | 원본 프로젝트의 로봇·AMR 등 GLB 5개 (읽기 전용) |
| \`wp6-standalone.json\` | 복사 출처(원본 커밋)와 공유 파일 체크섬 — \`guard\` 테스트가 변경 여부 확인 |

공유 파일을 바꿔야 하면 체크섬 목록도 함께 갱신하세요. 원본에서 다시 가져오기: 원본 폴더에서 \`node wp6-fms/tools/export-standalone.mjs <이 폴더> --sync\`.
`);
console.log(`내보냄 → ${OUT}\n  wp6-fms 파일 ${nWp6} · three.js 파일 ${nThree} · GLB ${SHARED_GLB.length} · 체크섬 ${shared.length}개${sync ? ' (동기화)' : ''}`);
