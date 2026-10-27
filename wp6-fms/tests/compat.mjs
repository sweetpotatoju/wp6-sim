// 기존 프로젝트 자산 호환 검사 — WP6가 읽기 전용으로 쓰는 파일과 GLB 노드 이름이 그대로인지 (docs/01 7절)
import fs from 'node:fs';
import path from 'node:path';
import { suite, ROOT } from './lib.mjs';
import { SHARED_GLB } from '../server.mjs';

const t = suite('기존 자산 호환');

// GLB의 JSON 청크만 읽는다 (three.js·Blender 없이)
function glbJson(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('GLB 아님');
  const len = b.readUInt32LE(12), type = b.readUInt32LE(16);
  if (type !== 0x4e4f534a) throw new Error('첫 청크가 JSON 아님');
  return JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
}

for (const f of ['vendor/three/three.module.js', 'vendor/three/three.core.js', 'vendor/three/addons/controls/OrbitControls.js', 'vendor/three/addons/renderers/CSS2DRenderer.js', 'vendor/three/addons/loaders/GLTFLoader.js']) {
  t.check(`존재: ${f}`, fs.existsSync(path.join(ROOT, f)));
}
for (const k of SHARED_GLB) {
  const f = path.join(ROOT, 'assets/blender', `${k}.glb`);
  try { glbJson(f); t.check(`GLB 읽기: ${k}.glb`, true); } catch (e) { t.check(`GLB 읽기: ${k}.glb`, false, e.message); }
}
try {
  const j = glbJson(path.join(ROOT, 'assets/blender/arm6.glb')), names = new Set(j.nodes.map((n) => n.name));
  const segs = ['Seg_Base', 'Seg_Turret', 'Seg_Shoulder', 'Seg_Elbow', 'Seg_Wrist', 'Seg_Wrist2', 'Seg_Flange'];
  const miss = segs.filter((s) => !names.has(s));
  t.check('arm6.glb 관절 마디 Seg_Base … Seg_Flange', !miss.length, miss.length ? `없음: ${miss.join(', ')}` : '7/7');
} catch (e) { t.check('arm6.glb 관절 마디', false, e.message); }
try {
  const j = glbJson(path.join(ROOT, 'assets/blender/amr.glb'));
  t.check('amr.glb 상태등 재질 LED', (j.materials ?? []).some((m) => m.name === 'LED'));
} catch (e) { t.check('amr.glb 재질', false, e.message); }
t.done();
