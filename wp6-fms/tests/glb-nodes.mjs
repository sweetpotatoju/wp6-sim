// WP6 GLB 노드 규약·치수 (docs/07 2절) — Blender 없이 GLB JSON만 읽어 확인한다.
// 노드 이름이 같으면 P3.5 기본 형상 → P8 고품질 교체 때 코드 수정이 없다. 치수는 config/(단일 원천)와 비교.
import fs from 'node:fs';
import path from 'node:path';
import { suite, WP6_DIR } from './lib.mjs';
import { WP6_MODEL_KEYS } from '../config/models.js';
import { PRODUCTS } from '../config/products.js';
import { MAIN_JIG, FIXTURES, PANEL, TOOLS } from '../config/jigs.js';

const t = suite('WP6 GLB 노드 규약');
const dir = path.join(WP6_DIR, 'assets', 'glb');
function glb(key) {
  const b = fs.readFileSync(path.join(dir, `${key}.glb`));
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('GLB 아님');
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
}
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const pad = (n, w) => String(n).padStart(w, '0');
const flangeN = 2 * PANEL.segsW + 2 * PANEL.segsD;
const REQ = {
  'jig.main': ['MainJig', 'FX_MOUNT', 'PIN_1', 'PIN_2', 'PIN_3', 'PIN_4'],
  'fixture.hood': ['NEST_OUTER', ...range(1, FIXTURES.HOOD.clamps.length).flatMap((i) => [`CLAMP_${pad(i, 2)}`, `CLAMP_${pad(i, 2)}_ARM`])],
  'fixture.door': ['NEST_OUTER', ...range(1, FIXTURES.DOOR.clamps.length).flatMap((i) => [`CLAMP_${pad(i, 2)}`, `CLAMP_${pad(i, 2)}_ARM`])],
  'product.hood': ['OUTER', 'INNER', 'REIN_LH', 'REIN_RH', 'RAIL', 'BEAD', 'HINGES', 'GRIP_OUTER', 'GRIP_INNER', ...range(0, flangeN - 1).map((i) => `FLANGE_${pad(i, 3)}`)],
  'product.door': ['OUTER', 'INNER', 'REIN_LH', 'REIN_RH', 'RAIL', 'BEAD', 'HINGES', 'GRIP_OUTER', 'GRIP_INNER', ...range(0, flangeN - 1).map((i) => `FLANGE_${pad(i, 3)}`)],
  'tool.vacuum': ['TCP', 'PAD_1', 'PAD_2', 'PAD_3', 'PAD_4'], 'tool.finger': ['TCP', 'FINGER_L', 'FINGER_R'], 'tool.spotgun': ['TCP', 'ARM_MOVE'],
  'tool.nozzle': ['TCP'], 'tool.pusher': ['TCP'], 'tool.measure': ['TCP'], 'tool.camera': ['TCP', 'LENS'], 'tool.nutrunner': ['TCP', 'SOCKET'], 'tool.hemroller': ['TCP', 'ROLLER', 'TCP_PRE', 'TCP_FINAL'],
  'eq.hemjig.hood': ['NEST_PRODUCT', 'CLAMP_01', 'CLAMP_02', 'CLAMP_03', 'CLAMP_04'], 'eq.hemjig.door': ['NEST_PRODUCT', 'CLAMP_01'],
  'eq.hempress': ['HEAD', 'TABLE'],
};

const J = {};
for (const k of WP6_MODEL_KEYS) {
  try { J[k] = glb(k); } catch (e) { t.check(`${k}.glb 읽기`, false, e.message); continue; }
  const names = new Set(J[k].nodes.map((n) => n.name)), miss = (REQ[k] ?? []).filter((n) => !names.has(n));
  t.check(`${k}: 필수 노드 ${REQ[k]?.length ?? 0}개`, !miss.length, miss.slice(0, 6).join(', '));
}
const nodeT = (k, name) => J[k]?.nodes.find((n) => n.name === name)?.translation ?? [0, 0, 0];
const meshExtent = (k, name) => {
  const j = J[k], n = j.nodes.find((x) => x.name === name), acc = j.accessors[j.meshes[n.mesh].primitives[0].attributes.POSITION];
  return acc.max.map((v, i) => v - acc.min[i]);
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// 치수 = config (단일 원천)
for (const [type, p] of Object.entries(PRODUCTS)) {
  const e = meshExtent(`product.${type.toLowerCase()}`, 'OUTER');
  t.check(`${type} 외판 크기 = config (${p.size.w} × ${p.size.d} m)`, near(e[0], p.size.w, 0.01) && near(e[2], p.size.d, 0.01), `${e[0].toFixed(3)} × ${e[2].toFixed(3)}`);
}
const mj = meshExtent('jig.main', 'Plate');
t.check(`메인지그 판 = config (${MAIN_JIG.w} × ${MAIN_JIG.d} × ${MAIN_JIG.h})`, near(mj[0], MAIN_JIG.w, 0.02) && near(mj[2], MAIN_JIG.d, 0.02) && near(mj[1], MAIN_JIG.h, 0.02), mj.map((v) => v.toFixed(3)).join(' × '));
t.check('메인지그 FX_MOUNT 높이 = 판 두께', near(nodeT('jig.main', 'FX_MOUNT')[1], MAIN_JIG.h, 1e-4));
for (const [kind, v] of Object.entries(TOOLS)) {
  if (!J[`tool.${kind}`]) continue;
  t.check(`tool.${kind} TCP = (0, ${v.tcp}, ${v.tcpZ ?? 0}) m (툴 축 +Y)`, near(nodeT(`tool.${kind}`, 'TCP')[1], v.tcp, 1e-4) && near(nodeT(`tool.${kind}`, 'TCP')[2], v.tcpZ ?? 0, 1e-4), nodeT(`tool.${kind}`, 'TCP').map((x) => x.toFixed(3)).join(','));
}
// 헴 플랜지: 각 세그먼트가 Y축 회전만 가짐 (접는 선 = 로컬 X, 코드가 rotation.x로 접음)
const fl = J['product.hood'].nodes.filter((n) => n.name.startsWith('FLANGE_'));
t.check(`헴 플랜지 ${flangeN}개, 회전은 Y축(방향)만`, fl.length === flangeN && fl.every((n) => { const q = n.rotation ?? [0, 0, 0, 1]; return Math.abs(q[0]) < 1e-6 && Math.abs(q[2]) < 1e-6; }));
// 생성 파일이 specs.json(= config)과 같은 시점인지
const specs = JSON.parse(fs.readFileSync(path.join(WP6_DIR, 'assets', 'blender-src', 'specs.json'), 'utf8'));
t.check('specs.json = config (제품·지그·툴 치수)', JSON.stringify(specs.mainJig) === JSON.stringify(MAIN_JIG) && JSON.stringify(specs.tools) === JSON.stringify(TOOLS) && specs.products.HOOD.w === PRODUCTS.HOOD.size.w);
// 폴리곤·드로우콜 예산 (docs/07 4절: 셀 1개 ≤ 150k 삼각형) — 모델 1개 ≤ 30k 삼각형, 툴 ≤ 5k · 메시 ≤ 20 (P8 정적 부품 병합)
const stat = (k) => {
  const j = J[k], use = {}; let tri = 0, prims = 0;
  for (const n of j.nodes) if (n.mesh != null) use[n.mesh] = (use[n.mesh] ?? 0) + 1;
  for (const [mi, u] of Object.entries(use)) for (const pr of j.meshes[mi].primitives) { prims += u; tri += (u * j.accessors[pr.indices ?? pr.attributes.POSITION].count) / 3; }
  return { tri: Math.round(tri), prims };
};
const over = WP6_MODEL_KEYS.filter((k) => J[k]).map((k) => ({ k, ...stat(k) })).filter((s) => s.tri > (s.k.startsWith('tool.') ? 5000 : 30000) || (s.k.startsWith('tool.') && s.prims > 20));
t.check('GLB 예산: 모델 ≤ 30k 삼각형 · 툴 ≤ 5k 삼각형·메시 20개', !over.length, over.map((s) => `${s.k} ${s.tri}tri/${s.prims}`).join(', ') || WP6_MODEL_KEYS.filter((k) => J[k]).reduce((a, k) => a + stat(k).tri, 0) + ' tri 합계');
t.done();
