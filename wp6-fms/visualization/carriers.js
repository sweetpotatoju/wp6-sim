// AMR · 메인지그 · 변형지그 · 제품 (별도 객체, 탑재 관계로 부모를 정한다 — docs/05 3절)
// P3.5: 메인지그·변형지그·제품은 WP6 Blender GLB(visualization/models.js), 없으면 같은 치수의 절차적 형상으로 대체.
// AMR은 기존 amr.glb(읽기 전용)를 후드 크기에 맞춰 키워 쓴다.
import * as THREE from 'three';
import { MAT, std, put, box, mesh, mergeStatic } from './kit.js';
import { DECK_Y, MAINJIG_H } from '../logistics/placement.js';
import { MAIN_JIG, FIXTURES, PANEL } from '../config/jigs.js';
import { cloneModel, node, nodesByPrefix } from './models.js';

export const AMR_SCALE = 1.35;   // 기존 0.95 × 1.45 m → 약 1.28 × 1.96 m (docs/10 E6)

// WP6 전용 AMR (B-5, 절차적 · 가정 치수 1.6 × 2.05 m — 메인지그 1.5 × 1.9 m보다 크게): 차체 + 상부 모듈 + 안전 범퍼 + 라이다 2 + 비상정지 + 전면 표시창 + 둘레 LED + 구동 바퀴
// 기존 amr.glb(원본 프로젝트, 읽기 전용)는 ?amr=legacy 로 볼 수 있다.
export const AMR_BODY = { w: 1.6, d: 2.05 };
const LEGACY = typeof location !== 'undefined' && new URLSearchParams(location.search).get('amr') === 'legacy';
function makeWp6Amr(g) {
  const W = AMR_BODY.w, D = AMR_BODY.d, body = std(0xe9edf1, { roughness: 0.45, metalness: 0.15 }), accent = std(0x2f6fb5, { roughness: 0.5 }), dark = MAT.dark;
  const stripe = new THREE.MeshStandardMaterial({ map: (() => { const cv = document.createElement('canvas'); cv.width = 64; cv.height = 16; const c = cv.getContext('2d'); c.fillStyle = '#f2c230'; c.fillRect(0, 0, 64, 16); c.fillStyle = '#1c1f24'; for (let i = -2; i < 6; i++) { c.beginPath(); c.moveTo(i * 16, 16); c.lineTo(i * 16 + 8, 16); c.lineTo(i * 16 + 16, 0); c.lineTo(i * 16 + 8, 0); c.fill(); } const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(6, 1); return t; })(), roughness: 0.6 });
  put(box(W, 0.3, D, dark), 0, 0.2, 0, g);                                  // 하부 섀시
  put(box(W - 0.06, DECK_Y - 0.38, D - 0.06, body), 0, 0.35 + (DECK_Y - 0.38) / 2, 0, g);   // 상부 모듈 (메인지그 받침)
  put(box(W - 0.02, 0.05, D - 0.02, accent), 0, DECK_Y - 0.03, 0, g);       // 상판 테두리
  for (const s of [-1, 1]) { put(box(W + 0.04, 0.12, 0.08, stripe), 0, 0.14, (s * (D + 0.04)) / 2, g); put(box(0.08, 0.12, D, stripe), (s * (W + 0.04)) / 2, 0.14, 0, g); }   // 안전 범퍼
  for (const [sx, sz] of [[-1, 1], [1, -1]]) put(mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.16, 16), dark, false), (sx * (W / 2 - 0.12)), 0.43, (sz * (D / 2 - 0.12)), g);   // 라이다 (재질 수 줄임 — B-8)
  for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) put(mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.04, 14), MAT.red, false), sx * (W / 2 - 0.05), DECK_Y - 0.12, sz * (D / 2 - 0.05), g).rotation.z = Math.PI / 2;   // 비상정지
  put(mesh(new THREE.BoxGeometry(0.5, 0.18, 0.02), dark, false), 0, DECK_Y - 0.22, D / 2 - 0.02, g);   // 전면 표시창
  for (const sx of [-1, 1]) for (const sz of [-0.55, 0.55]) put(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 16), dark, false), sx * (W / 2 - 0.02), 0.11, sz, g).rotation.z = Math.PI / 2;   // 바퀴
}
export function makeAmr(amrAsset, id) {
  const g = new THREE.Group();
  if (!LEGACY) makeWp6Amr(g);
  else if (amrAsset) {
    const a = amrAsset.clone(true); a.scale.set(AMR_SCALE, 1, AMR_SCALE);
    a.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.add(a);
  } else {
    put(box(1.28, DECK_Y - 0.12, 1.96, MAT.white), 0, (DECK_Y - 0.12) / 2 + 0.06, 0, g);
    put(box(1.3, 0.06, 1.98, MAT.dark), 0, 0.06, 0, g);
  }
  const led = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x2aa8ff, emissiveIntensity: 1.5 });
  const LW = LEGACY ? 1.3 : AMR_BODY.w - 0.04, LD = LEGACY ? 0.99 : AMR_BODY.d / 2 - 0.01;   // 둘레 상태 LED (색 = AMR 상태)
  put(box(LW, 0.04, 0.04, led), 0, DECK_Y - 0.25, LD, g); put(box(LW, 0.04, 0.04, led), 0, DECK_Y - 0.25, -LD, g);
  if (!LEGACY) for (const s of [-1, 1]) put(box(0.04, 0.04, AMR_BODY.d - 0.1, led), (s * (AMR_BODY.w - 0.02)) / 2, DECK_Y - 0.25, 0, g);
  g.userData = { id, led };
  return mergeStatic(g);   // 차체는 통째로 움직임 → 재질별로 합침 (LED 재질은 그대로 공유해 색 변경 가능, P8)
}

// 메인지그 (공용 베이스): AMR 상판 위
export function makeMainJig() {
  let g = cloneModel('jig.main');
  if (!g) {
    g = new THREE.Group();
    put(box(MAIN_JIG.w, MAIN_JIG.h, MAIN_JIG.d, MAT.jig), 0, MAIN_JIG.h / 2, 0, g);
    for (const [x, z] of MAIN_JIG.pins) put(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.12, 10), MAT.steel), x, MAIN_JIG.h + 0.06, z, g);
  }
  g.position.y = DECK_Y;
  return mergeStatic(g);   // 변형지그를 붙이기 전에 합침 (P8)
}

// 변형지그 (제품별 받침 + 클램프). clamps[i] = { arm, openAngle } — 암을 openAngle만큼 들어 올리면 열림
export function makeFixture(type) {
  const S = FIXTURES[type];
  let g = cloneModel(`fixture.${type.toLowerCase()}`);
  const clamps = [];
  if (g) {
    for (const c of nodesByPrefix(g, 'CLAMP_').filter((n) => !n.name.endsWith('_ARM'))) {
      const arm = node(c, `${c.name}_ARM`);
      if (arm) clamps.push({ arm, openAngle: c.position.z > 0 ? 1.2 : -1.2 });   // 안쪽(제품 쪽)을 향한 암을 위로
    }
  } else {
    g = new THREE.Group();
    for (const z of [-S.d / 2, 0, S.d / 2]) put(box(S.w, S.h * 0.6, 0.08, MAT.dark), 0, S.h * 0.3, z, g);
    for (const x of [-S.w / 2, S.w / 2]) put(box(0.08, S.h * 0.8, S.d, MAT.dark), x, S.h * 0.4, 0, g);
    S.clamps.forEach(([x, z], i) => {
      const c = put(new THREE.Group(), x, S.h, z, g), m = i % 2 ? MAT.clampR : MAT.clampG;
      put(box(0.07, 0.14, 0.07, m), 0, 0.07, 0, c);
      const arm = put(new THREE.Group(), 0, 0.15, 0, c);
      put(box(0.05, 0.04, 0.18, m), 0, 0.01, (z > 0 ? -1 : 1) * 0.08, arm);
      clamps.push({ arm, openAngle: z > 0 ? 1.2 : -1.2 });
    });
  }
  g.position.y = MAINJIG_H;
  mergeStatic(g, clamps.map((c) => c.arm));   // 클램프 암(회전)만 남기고 지그 몸체는 재질별로 합침 (P8)
  g.userData = { type, clamps, open: null };
  return g;
}

// 클램프 열림 정도 (0 = 닫힘, 1 = 열림)
export function setClamps(fx, open) {
  if (fx.userData.open === open) return;
  fx.userData.open = open;
  for (const c of fx.userData.clamps) c.arm.rotation.x = c.openAngle * open;
}

// ── 제품 ─────────────────────────────
function curvedPanel(w, d, rise, mat) {
  const geo = new THREE.PlaneGeometry(w, d, 16, 12), pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i) / (w / 2), y = pos.getY(i) / (d / 2); pos.setZ(i, rise * (1 - 0.6 * x * x - 0.4 * y * y)); }
  geo.computeVertexNormals();
  const m = mesh(geo, mat); m.rotation.x = -Math.PI / 2; m.material.side = THREE.DoubleSide;
  return m;
}

function proceduralProduct(type) {
  const g = new THREE.Group(), hood = type === 'HOOD';
  const W = hood ? 1.55 : 1.2, D = hood ? 1.25 : 0.95;
  const outer = curvedPanel(W, D, PANEL.rise, MAT.panel.clone()); outer.name = 'OUTER'; g.add(outer);
  const inner = put(new THREE.Group(), 0, 0.07, 0, g); inner.name = 'INNER';
  for (const z of [-D * 0.4, D * 0.4]) put(box(W * 0.86, 0.025, 0.06, MAT.inner), 0, 0, z, inner);
  for (const x of [-W * 0.43, W * 0.43]) put(box(0.06, 0.025, D * 0.8, MAT.inner), x, 0, 0, inner);
  const rl = put(box(0.12, 0.05, 0.3, MAT.red), -W * 0.38, 0.1, -D * 0.3, g); rl.name = 'REIN_LH';
  const rr = put(box(0.12, 0.05, 0.3, MAT.red), W * 0.38, 0.1, -D * 0.3, g); rr.name = 'REIN_RH';
  const rail = put(box(W * 0.9, 0.05, 0.06, MAT.clampG), 0, 0.14, D * 0.32, g); rail.name = 'RAIL';
  const bead = new THREE.Group(); bead.name = 'BEAD'; g.add(bead);
  for (const z of [-D * 0.43, D * 0.43]) put(box(W * 0.9, 0.018, 0.025, MAT.bead), 0, 0.045, z, bead);
  for (const x of [-W * 0.45, W * 0.45]) put(box(0.025, 0.018, D * 0.86, MAT.bead), x, 0.045, 0, bead);
  const hinges = new THREE.Group(); hinges.name = 'HINGES'; g.add(hinges);
  for (const x of [-W * 0.32, W * 0.32]) put(box(0.1, 0.08, 0.14, MAT.dark), x, 0.12, -D * 0.45, hinges);
  return g;
}

// 제품: 외판 · 내판 · 보강재 LH/RH · 서브파트 · 레일 · 실링 비드 · 힌지 · 헴 플랜지 (단계에 따라 보임 — IMG-4)
export function makeProduct(type) {
  const g = cloneModel(`product.${type.toLowerCase()}`) ?? proceduralProduct(type);
  // 외판 재질은 제품마다 복제 (NG 표시 색을 따로 바꾸기 위해) — 플랜지 판도 같은 재질
  const outer = node(g, 'OUTER'), panelMat = (outer.isMesh ? outer : outer.children.find((c) => c.isMesh) ?? outer).material?.clone?.() ?? MAT.panel.clone();
  // 플랜지마다 방향(yaw)이 달라, 회전 순서를 YXZ로 바꿔 rotation.x가 자기 접는 선(로컬 X)을 축으로 돌게 한다
  const flanges = nodesByPrefix(g, 'FLANGE_');
  for (const f of flanges) f.rotation.reorder('YXZ');
  const paint = (o) => o.traverse((x) => { if (x.isMesh) x.material = panelMat; });
  paint(outer); flanges.forEach(paint);
  g.userData = {
    type, panelMat, flanges, outer,
    inner: node(g, 'INNER'), rein: [node(g, 'REIN_LH'), node(g, 'REIN_RH')].filter(Boolean), subs: nodesByPrefix(g, 'SUB_'),
    rail: node(g, 'RAIL'), bead: node(g, 'BEAD'), hinges: node(g, 'HINGES'), hingeL: node(g, 'HINGE_L'), hingeR: node(g, 'HINGE_R'), fold: -1,
  };
  return g;
}

// 제품 단계별 모습 (IMG-4: 초기 부품 → 용접 후 → 실링 후 → 해밍 후 → 완제품). fold: 헴 플랜지 접힘 0~1
const ORDER = ['RELEASED', 'KITTED', 'LOCATED', 'WELDED', 'SEALED', 'HEMMED_ON_HEMJIG', 'HEMMED', 'MOUNTED', 'INSPECTED', 'SHIPPED'];
export function styleProduct(g, p, fold) {
  const u = g.userData, k = ORDER.indexOf(p.stage === 'SCRAPPED' ? 'INSPECTED' : p.stage);
  const reached = (s) => k >= ORDER.indexOf(s);
  g.visible = p.stage !== 'RELEASED';
  if (u.rail) u.rail.visible = reached('KITTED') && !reached('HEMMED_ON_HEMJIG');
  for (const r of u.rein) r.visible = reached('KITTED');
  for (const s of u.subs) s.visible = reached('KITTED');
  // fold: 숫자(전체 같은 접힘) 또는 { min, at(x, z) } (롤러 해밍 — 롤러가 지나간 플랜지부터 접힘)
  const fn = typeof fold === 'number' ? null : fold.at;
  if (fn) fold = fold.min;
  if (u.bead) u.bead.visible = reached('SEALED') && fold < 1;   // 헴이 덮으면 비드는 안 보임
  if (u.hinges) u.hinges.visible = reached('MOUNTED');
  if (u.inner) u.inner.visible = fold < 1;                       // 해밍 후 외판 플랜지가 내판 가장자리를 감쌈
  if (fn) { u.fold = null; for (const f of u.flanges) f.rotation.x = fn(f.position.x, f.position.z) * Math.PI / 2; }
  else if (fold !== u.fold) { u.fold = fold; for (const f of u.flanges) f.rotation.x = fold * Math.PI / 2; }
  const ng = p.qc === 'rework' || p.qc === 'scrap';
  u.panelMat.color.setHex(ng ? 0xe8a0a0 : reached('WELDED') ? 0x9fc6e2 : 0xa9cfe8);
}

// ── P4: 용접 자국 · 실링 비드(진행만큼) · C01 적재 부품 표시 ─────────────────
import { recipeGeometry, polyLength, alongPoly } from '../operations/recipe-geometry.js';
const WELD_MAT = std(0x3b2a20, { roughness: 0.7, metalness: 0.3 });
const BEAD_MAT = std(0x1f5fd6, { roughness: 0.3 });
const DOT_GEO = new THREE.SphereGeometry(0.011, 6, 4);
const _m = new THREE.Matrix4(), _zero = new THREE.Matrix4().makeScale(0, 0, 0);

function decor(g) {
  const u = g.userData;
  if (u.decor) return u.decor;
  const G = recipeGeometry(u.type), welds = {};
  G.welds.tack.forEach((q, i) => (welds[`T${i}`] = q)); G.welds.main.forEach((q, i) => (welds[`M${i}`] = q));
  const marks = {};
  for (const [k, q] of Object.entries(welds)) { const d = put(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 10), WELD_MAT, false), q[0], q[1] + 0.003, q[2], g); d.visible = false; marks[k] = d; }
  // 비드 점: 좌우 반 둘레(제품 x 부호 R/L, 정방향 순서) + 내부 줄
  const dots = [];
  for (const [key, s] of [['R', 1], ['L', -1]]) {
    const path = G.seal(s);
    for (const [kind, pts] of [['per', path.perimeter], ['inner', path.inner]]) {
      const n = Math.max(2, Math.round(polyLength(pts) / 0.03));
      for (let i = 0; i <= n; i++) dots.push({ side: key, kind, f: i / n, p: alongPoly(pts, i / n) });
    }
  }
  const inst = new THREE.InstancedMesh(DOT_GEO, BEAD_MAT, dots.length);
  inst.frustumCulled = false; g.add(inst);
  if (u.bead) u.bead.visible = false;   // GLB 비드 대신 진행 표시가 되는 점 비드
  u.decor = { marks, dots, inst, sig: null };
  return u.decor;
}

// welds: 'all' | 'none' | Set(키)
export function setWelds(g, welds) {
  const d = decor(g);
  for (const [k, mk] of Object.entries(d.marks)) mk.visible = welds === 'all' || (welds instanceof Set && welds.has(k));
}
// seal: 'all' | 'none' | { R: { per, inner, reversed }, L: {...} }
export function setBead(g, seal) {
  const d = decor(g);
  const sig = typeof seal === 'string' ? seal : JSON.stringify(seal);
  if (sig === d.sig) return;
  d.sig = sig;
  d.dots.forEach((dot, i) => {
    let on = seal === 'all';
    if (typeof seal === 'object') {
      const s = seal[dot.side];
      if (s) { const k = dot.kind === 'per' ? s.per : s.inner; on = dot.kind === 'per' && s.reversed ? dot.f >= 1 - k : dot.f <= k; }
    }
    d.inst.setMatrixAt(i, on ? _m.makeTranslation(dot.p[0], dot.p[1], dot.p[2]) : _zero);
  });
  d.inst.instanceMatrix.needsUpdate = true;
}
// C01 적재 중: 지그에 올라간 부품만 보이게 (mask: { OUTER, INNER, REIN, SUB, RAIL })
export function maskParts(g, mask) {
  const u = g.userData;
  g.visible = true;
  u.outer.visible = !!mask.OUTER; for (const f of u.flanges) f.visible = !!mask.OUTER;
  if (u.inner) u.inner.visible = !!mask.INNER;
  for (const r of u.rein) r.visible = !!mask.REIN;
  for (const s of u.subs) s.visible = !!mask.SUB;
  if (u.rail) u.rail.visible = !!mask.RAIL;
  if (u.hinges) {   // 힌지 운반(C06): 한 개만
    const one = mask.HINGE_L || mask.HINGE_R;
    u.hinges.visible = !!one;
    if (u.hingeL) u.hingeL.visible = !!mask.HINGE_L;
    if (u.hingeR) u.hingeR.visible = !!mask.HINGE_R;
  }
  if (u.bead) u.bead.visible = false;   // 적재 단계: 실링·용접 전
  setBead(g, 'none'); setWelds(g, 'none');
}
export function unmask(g) {
  const u = g.userData;
  u.outer.visible = true; for (const f of u.flanges) f.visible = true;
  if (u.hingeL) u.hingeL.visible = true;
  if (u.hingeR) u.hingeR.visible = true;
}
// C06 장착 중: 장착된 힌지만 보이게
export function showHinges(g, h) {
  const u = g.userData;
  if (!u.hinges) return;
  u.hinges.visible = h.L || h.R;
  if (u.hingeL) u.hingeL.visible = !!h.L;
  if (u.hingeR) u.hingeR.visible = !!h.R;
}
