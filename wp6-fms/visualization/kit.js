// 3D 공용 도구 — 재질·기본 도형·라벨. P3 절차적 모델용 (P3.5·P8에서 GLB로 교체되는 부분은 모델 키로 분리).
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.15, ...o });
export const MAT = {
  floor: std(0x8d969f, { roughness: 0.85 }), aisle: std(0xa9b4bf, { roughness: 0.8 }),
  fence: std(0xf2c230, { roughness: 0.5 }), fenceMesh: std(0x9aa3ad, { transparent: true, opacity: 0.35, roughness: 0.4 }),
  steel: std(0xb8c0c8, { metalness: 0.6, roughness: 0.35 }), dark: std(0x3a4048, { roughness: 0.5 }), black: std(0x1c1f24),
  white: std(0xe9edf1, { roughness: 0.45 }), cabinet: std(0xd8dde2, { roughness: 0.5 }), grey: std(0x7d8791),
  green: std(0x2f9e57), blue: std(0x2f6fb5), red: std(0xc23b3b), yellow: std(0xf2c230), orange: std(0xf08a24),
  jig: std(0x5c6670, { metalness: 0.4, roughness: 0.45 }), clampG: std(0x2fae5a), clampR: std(0xc84040),
  panel: std(0xa9cfe8, { metalness: 0.35, roughness: 0.3 }), inner: std(0x8fa7b8, { metalness: 0.3, roughness: 0.45 }),
  bead: std(0x1f5fd6, { roughness: 0.3 }), screenOk: new THREE.MeshBasicMaterial({ color: 0x1f9d55 }), screenNg: new THREE.MeshBasicMaterial({ color: 0xc62828 }), screenOff: new THREE.MeshBasicMaterial({ color: 0x1a2430 }),
};

export function mesh(geo, mat, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow; m.receiveShadow = true;
  return m;
}
// ── 렌더 부하 (P8, docs/07 4절) ──
// 작은 부품(볼트·호스·헴 플랜지 등, 반경 < minR m)은 그림자를 그리지 않는다 — 그림자 패스 드로우콜이 절반 가까이 줄어듦
const _s = new THREE.Vector3();
export function tuneShadows(root, minR = 0.1) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || !o.castShadow) return;
    const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
    if (g.boundingSphere.radius * o.getWorldScale(_s).x < minR) o.castShadow = false;
  });
  return root;
}
// 움직이지 않는 메시를 같은 재질끼리 하나로 합친다 (keep: 움직이거나 보이기가 바뀌는 부위 — 그 아래는 그대로 둠)
export function mergeStatic(group, keep = []) {
  group.updateMatrixWorld(true);
  const skip = new Set(); for (const k of keep) k?.traverse?.((o) => skip.add(o));
  const inv = group.matrixWorld.clone().invert(), buckets = new Map(), m4 = new THREE.Matrix4();
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || skip.has(o) || Array.isArray(o.material) || o.userData.cellId) return;
    const g = o.geometry, key = `${o.material.uuid}|${Object.keys(g.attributes).sort().join(',')}|${!!g.index}|${o.castShadow}|${o.receiveShadow}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map((o) => o.geometry.clone().applyMatrix4(m4.multiplyMatrices(inv, o.matrixWorld)));
    const merged = mergeGeometries(geos);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mm = new THREE.Mesh(merged, list[0].material); mm.castShadow = list[0].castShadow; mm.receiveShadow = list[0].receiveShadow;
    group.add(mm);
    for (const o of list) o.parent.remove(o);
  }
  return group;
}
// parts(설비가 돌려주는 움직이는 부위)에서 Object3D만 모음 — 배열·객체 안까지
export function objectsIn(v, out = []) {
  if (!v) return out;
  if (v.isObject3D) out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => objectsIn(x, out));
  else if (typeof v === 'object' && !v.isMaterial) Object.values(v).forEach((x) => objectsIn(x, out));
  return out;
}

export function put(o, x, y, z, parent) { o.position.set(x, y, z); parent?.add(o); return o; }
export const box = (w, h, d, mat) => mesh(new THREE.BoxGeometry(w, h, d), mat);
export const cyl = (rt, rb, h, mat, seg = 20) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
// 바닥에 놓인 상자 (y = 바닥 기준)
export const floorBox = (w, h, d, mat, x, z, parent, y0 = 0) => put(box(w, h, d, mat), x, y0 + h / 2, z, parent);

export function flat(w, d, material, x, z, y = 0.005, parent) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material);
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true;
  parent?.add(m); return m;
}

export function label(html, cls, x, y, z, parent) {
  const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
  const o = new CSS2DObject(el); o.position.set(x, y, z); parent?.add(o);
  return o;
}

// 상태등 (녹·황·적) — 색은 셀 상태로, 깜빡임은 시뮬레이션 시각으로 (일시정지하면 멈춤)
export function stackLight() {
  const g = new THREE.Group();
  put(cyl(0.04, 0.04, 0.9, MAT.steel), 0, 0.45, 0, g);
  const mats = [0x30ff70, 0xffb020, 0xff3030].map((c) => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: c, emissiveIntensity: 0.1 }));
  mats.forEach((m, i) => put(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.15, 16), m, false), 0, 0.98 + (2 - i) * 0.16, 0, g));
  g.userData.set = (state, tSec) => {
    const blink = Math.floor(tSec * 2) % 2 === 0;
    const on = { BUSY: [1, 0, 0], IDLE: [0.25, 0, 0], DONE: [0, 0.8, 0], BLOCKED: [0, blink ? 1 : 0.2, 0], FAULT: [0, 0, blink ? 1 : 0.15], STOPPED: [0, 1, 0], MAINT: [0, blink ? 1 : 0.3, blink ? 0.3 : 1] }[state] ?? [0, 0, 0];
    mats.forEach((m, i) => (m.emissiveIntensity = 0.1 + 3 * on[i]));
  };
  return g;
}
