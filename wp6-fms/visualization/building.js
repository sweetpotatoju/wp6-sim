// 공장 건물 · 주변 설비 (P14-A) — config/building.js 데이터로 그린다 (시각 효과, 배치 검증은 tests/layout.mjs). 시연용 가정.
// 레이어: walls(동서남북) · roofOuter(지붕 외피) · ceiling(천장) · trusses · overhead(조명·트레이·배관·덕트) · ground(바닥·부대설비)
// 보기 모드 (docs/12 2.5): 'building' 전체 건물(외벽·지붕 모두, 밖에서 봄) · 'process' 지붕 제거(기본 — 카메라 쪽 벽은 안쪽 면만 그려 자동으로 안 보임)
//                          · 'section' 단면(건물 재질만 z = 0에서 잘라 남쪽 절반을 걷어 냄 — 셀 설비는 자르지 않음)
// 움직이지 않는 부분은 레이어별로 재질별 병합(mergeStatic) (천장 조명 없음). 벽·지붕은 그림자를 만들지 않음.
import * as THREE from 'three';
import { BUILDING_SPEC as B } from '../config/building.js';
import { CELLS, BUILDING } from '../config/layout.js';
import { GFX } from './lighting.js';
const LOW = GFX === 'low';   // ?gfx=low: 건물 밖 가로수·트럭 · 천장 배관·트레이 생략 (B-8)
import { MAT, std, put, box, cyl, floorBox, flat, mergeStatic, tuneShadows } from './kit.js';

const X = B.w / 2, Z = B.d / 2, WH = B.wall.h, RIDGE = B.wall.ridge;

function canvasTex(w, h, draw, repeat = null) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
const ribs = (base, line, vertical = true) => (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h); g.fillStyle = line;
  if (vertical) { g.fillRect(0, 0, 3, h); g.fillRect(w / 2, 0, 1, h); } else { g.fillRect(0, 0, w, 3); g.fillRect(0, h / 2, w, 1); }
};
function sign(text, { w = 1024, h = 128, bg = '#1d4f91', fg = '#ffffff', font = 64 } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = `700 ${font}px "Malgun Gothic", "Segoe UI", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 2);
  });
}
const plate = (tex, w, h, side = THREE.FrontSide) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, side, toneMapped: false }));
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function beam(a, b, t, mat, parent) {
  _a.set(...a); _b.set(...b);
  const m = box(t, t, _a.distanceTo(_b), mat); m.castShadow = false;
  m.position.copy(_a).add(_b).multiplyScalar(0.5); m.lookAt(_b); parent.add(m);
  return m;
}
// 벽 위치 (side → 그룹 위치·회전, 로컬 +z = 안쪽)
const WALLS = { N: { pos: [0, -Z], ry: 0, len: 2 * X }, S: { pos: [0, Z], ry: Math.PI, len: 2 * X }, W: { pos: [-X, 0], ry: Math.PI / 2, len: 2 * Z }, E: { pos: [X, 0], ry: -Math.PI / 2, len: 2 * Z } };

// opts (AS-IS 현행 라인 모드, docs/20 — 같은 건물에 다른 공정): sign 정면 표지 · cellDrops false면 셀별 배관 지선 생략 ·
//   forklifts 지게차 통로 [{ route }] · hideProps 숨길 부대설비 id · propLabels / doorLabels 표지 바꿈. 기본값 = To-Be 그대로
export function buildBuilding(scene, opts = {}) {
  const PROPS_ = B.props.filter((p) => !(opts.hideProps ?? []).includes(p.id)).map((p) => ({ ...p, label: opts.propLabels?.[p.id] ?? p.label }));
  const DOORS_ = B.doors.map((d) => ({ ...d, label: opts.doorLabels?.[d.id] ?? d.label }));
  const root = new THREE.Group(); root.userData.kind = 'building'; scene.add(root);
  const L = {}; for (const k of ['ground', 'wallN', 'wallS', 'wallW', 'wallE', 'roofOuter', 'ceiling', 'trusses', 'overhead', 'colN', 'colS', 'colW', 'colE', 'colIntN', 'colIntS']) { L[k] = new THREE.Group(); L[k].userData.layer = k; root.add(L[k]); }

  const M = {
    panel: new THREE.MeshStandardMaterial({ map: canvasTex(64, 8, ribs('#d9dee3', '#b9c1c9'), [X * 2 / 0.9, 1]), roughness: 0.7 }),
    panelOut: new THREE.MeshStandardMaterial({ map: canvasTex(64, 8, ribs('#9fb0c0', '#7f90a2'), [X * 2 / 0.9, 1]), roughness: 0.7 }),
    roof: new THREE.MeshStandardMaterial({ map: canvasTex(64, 8, ribs('#7d8896', '#66717f'), [X * 2 / 1.0, 1]), roughness: 0.8 }),
    skylight: new THREE.MeshStandardMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0.55, roughness: 0.1, emissive: 0x6f8fb0, emissiveIntensity: 0.3 }),
    ceil: new THREE.MeshStandardMaterial({ map: canvasTex(64, 8, ribs('#c9ced4', '#aab2bb'), [X * 2 / 1.2, 1]), roughness: 0.8 }),
    concrete: std(0x8b9096, { roughness: 0.95 }), window: new THREE.MeshBasicMaterial({ color: 0xa9cbe8, toneMapped: false }),
    shutter: new THREE.MeshStandardMaterial({ map: canvasTex(8, 64, ribs('#8f989f', '#6f777e', false), [1, 14]), roughness: 0.6, metalness: 0.3 }),
    column: std(0x7a848e, { metalness: 0.45, roughness: 0.55 }),   // 철골 회색 (화면에서 튀지 않게) truss: std(0x9aa3ac, { metalness: 0.5, roughness: 0.5 }),
    guard: new THREE.MeshStandardMaterial({ map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#f2c230'; g.fillRect(0, 0, w, h); g.fillStyle = '#1c1f24'; for (let i = -1; i < 3; i++) { g.beginPath(); g.moveTo(i * 32, h); g.lineTo(i * 32 + 16, h); g.lineTo(i * 32 + 48, 0); g.lineTo(i * 32 + 32, 0); g.fill(); } }, [2, 1]), roughness: 0.6 }),
    yellow: new THREE.MeshBasicMaterial({ color: 0xe8b923 }), white: new THREE.MeshBasicMaterial({ color: 0xe8edf2 }), walk: new THREE.MeshStandardMaterial({ color: 0x3c8c5a, roughness: 0.85 }),
    tile: new THREE.MeshStandardMaterial({ map: canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#b9bfc6'; g.fillRect(0, 0, w, h); g.strokeStyle = '#9aa1a9'; g.lineWidth = 2; g.strokeRect(0, 0, w, h); }, [9 / 0.6, 3.4 / 0.6]), roughness: 0.6 }),
    rackUp: std(0x2f6fb5, { metalness: 0.3 }), rackBeam: std(0xf08a24, { metalness: 0.3 }), wood: std(0xb08a5a, { roughness: 0.9 }),
    carton: std(0xc49a63, { roughness: 0.9 }), tote: std(0x2f6fb5, { roughness: 0.6 }), cabinet: std(0xd3d8dd, { roughness: 0.5 }), partition: std(0xc4ccd4, { roughness: 0.7 }),
    glass: new THREE.MeshStandardMaterial({ color: 0xbcd8ee, transparent: true, opacity: 0.22, roughness: 0.1, metalness: 0.1, depthWrite: false }),
    screen: new THREE.MeshBasicMaterial({ color: 0x3d8bff, toneMapped: false }), tray: std(0x8a939c, { metalness: 0.5 }), pipeAir: std(0x2f6fb5, { metalness: 0.3 }),
  };
  const G = L.ground;

  // ── 바깥 대지 · 건물 둘레 ──
  const ground = flat(260, 180, std(0x2c3238, { roughness: 1 }), 0, 0, -0.03, root); ground.receiveShadow = false;
  for (let x = -32; x <= 32; x += 4) flat(0.12, 5, M.white, x, Z + 9, -0.02, G);
  // 건물 밖 (B-7): 순환 도로(아스팔트 + 중앙 점선) · 가로수 · 입고·출하 트럭
  const asphalt = std(0x3a3f45, { roughness: 1 }), RW = 7, RO = 5;   // 도로 폭 · 벽에서 떨어진 거리
  for (const s of [-1, 1]) { flat(2 * (X + RO + RW), RW, asphalt, 0, s * (Z + RO + RW / 2), -0.015, G); flat(RW, 2 * (Z + RO), asphalt, s * (X + RO + RW / 2), 0, -0.015, G); }
  for (let x = -X - RO; x < X + RO; x += 4) for (const s of [-1, 1]) flat(2, 0.15, M.white, x, s * (Z + RO + RW / 2), -0.01, G);
  for (let z = -Z - RO + 2; z < Z + RO; z += 4) for (const s of [-1, 1]) flat(0.15, 2, M.white, s * (X + RO + RW / 2), z, -0.01, G);
  const trunk = std(0x6b4a2f, { roughness: 1 }), leaf = std(0x3f7f4a, { roughness: 0.9 });
  if (!LOW) for (let x = -X - RO - RW - 3; x <= X + RO + RW + 3; x += 9) for (const s of [-1, 1]) { const tz = s * (Z + RO + RW + 3); put(cyl(0.18, 0.22, 1.6, trunk, 8), x, 0.8, tz, G); put(new THREE.Mesh(new THREE.ConeGeometry(1.4, 3.6, 10), leaf), x, 3.2, tz, G); }
  const truck = (x, z, ry) => {
    const g = put(new THREE.Group(), x, 0, z, G); g.rotation.y = ry;
    floorBox(2.4, 2.6, 7.5, std(0xd8dde2, { roughness: 0.6 }), 0, -1.2, g, 1.1);   // 화물칸
    floorBox(2.4, 2.3, 1.9, std(0x2f6fb5, { roughness: 0.5 }), 0, 3.6, g, 0.9);    // 운전석
    floorBox(2.0, 0.6, 0.05, std(0x0d1b2e), 0, 4.56, g, 2.2);                     // 앞 유리
    for (const zz of [-4, -2.6, 3.4]) for (const sx of [-1, 1]) { const w = cyl(0.5, 0.5, 0.35, MAT.black, 14); w.rotation.z = Math.PI / 2; w.position.set(sx * 1.15, 0.5, zz); g.add(w); }
  };
  if (!LOW) { truck(X + 5.5, 9, -Math.PI / 2); truck(-X - 5.5, -9, Math.PI / 2); }   // 출하 셔터(동) · 입고 셔터(서) 앞에 후진 접안
  flat(X * 2 + 1.2, 0.6, M.concrete, 0, Z + 0.3, -0.01, G); flat(X * 2 + 1.2, 0.6, M.concrete, 0, -Z - 0.3, -0.01, G);
  // 보행로 (녹색 + 흰 테두리)
  for (const w of B.walkways) {
    flat(w.w, w.d, M.walk, w.x, w.z, 0.008, G);
    const horiz = w.w > w.d, len = horiz ? w.w : w.d, off = (horiz ? w.d : w.w) / 2 + 0.04;
    for (const s of [-1, 1]) horiz ? flat(len, 0.08, M.white, w.x, w.z + s * off, 0.009, G) : flat(0.08, len, M.white, w.x + s * off, w.z, 0.009, G);
  }

  // ── 벽: 하부 콘크리트 + 샌드위치 패널(안쪽 면) + 바깥 면(전체 건물 모드에서만) + 고창 띠 ──
  const wallG = {};
  for (const [side, w] of Object.entries(WALLS)) {
    const g = put(new THREE.Group(), w.pos[0], 0, w.pos[1], L[`wall${side}`]); g.rotation.y = w.ry; wallG[side] = g;
    const pm = M.panel.clone(); pm.map = M.panel.map.clone(); pm.map.repeat.set(w.len / 0.9, 1); pm.map.needsUpdate = true;
    put(new THREE.Mesh(new THREE.PlaneGeometry(w.len, WH - B.wall.curb), pm), 0, B.wall.curb + (WH - B.wall.curb) / 2, 0.02, g);
    const outer = put(new THREE.Mesh(new THREE.PlaneGeometry(w.len, WH), M.panelOut), 0, WH / 2, -0.05, g); outer.rotation.y = Math.PI; outer.userData.outer = true;
    floorBox(w.len, B.wall.curb, 0.25, M.concrete, 0, 0.12, g);
    put(new THREE.Mesh(new THREE.PlaneGeometry(w.len - 2, 1.4), M.window), 0, 7.6, 0.04, g);
  }
  for (const d of DOORS_) {
    const g = new THREE.Group(); wallG[d.side].add(g);
    const along = d.side === 'N' ? d.at : d.side === 'S' ? -d.at : d.side === 'W' ? -d.at : d.at;   // 벽 로컬 x
    g.position.x = along;
    if (d.kind === 'shutter') {
      put(new THREE.Mesh(new THREE.PlaneGeometry(d.w, 4.8), M.shutter), 0, 2.4, 0.06, g);
      for (const sx of [-1, 1]) floorBox(0.25, 5.0, 0.2, M.guard, (sx * (d.w + 0.3)) / 2, 0.15, g);
      floorBox(d.w + 0.6, 0.3, 0.2, M.yellow, 0, 0.15, g, 5.0);
      put(plate(sign(d.label, { w: 512, h: 96, bg: '#f2c230', fg: '#1c1f24', font: 52 }), 3.2, 0.6), 0, 5.8, 0.08, g);
      for (let i = 0; i < 5; i++) flat(d.w, 0.3, M.yellow, 0, 0.9 + i * 0.7, 0.008, g);   // 출입구 앞 바닥 띠
    } else {
      put(new THREE.Mesh(new THREE.PlaneGeometry(d.w, 2.2), MAT.dark), 0, 1.1, 0.06, g);
      put(plate(sign('비상구 EXIT', { w: 256, h: 96, bg: '#1f9d55', font: 40 }), 0.9, 0.34), 0, 2.5, 0.08, g);
    }
  }
  { const g = put(new THREE.Group(), -6, 0, -Z, L.wallN); put(plate(sign(opts.sign ?? 'WP6 유연생산 10-Cell 차체 라인 · 후드 / 도어', { w: 2048, h: 160, font: 88 }), 22, 1.7), 0, 6.2, 0.1, g); }

  // ── 기둥 (H형강 + 하부 보호대) · 소화기 ──
  // 기둥은 위치별 레이어로 나눠, 지붕 제거 보기에서 카메라 쪽(건물 밖에서 볼 때 앞쪽) 기둥 줄을 숨긴다 (update)
  const colLayer = (c) => (c.kind === 'interior' ? (c.z < 0 ? 'colIntN' : 'colIntS') : Math.abs(c.z) >= Z - 0.5 ? (c.z < 0 ? 'colN' : 'colS') : c.x < 0 ? 'colW' : 'colE');
  for (const c of B.columns) {
    const g = put(new THREE.Group(), c.x, 0, c.z, L[colLayer(c)]), h = c.kind === 'interior' ? WH + 1 : WH;
    floorBox(0.4, h, 0.08, M.column, 0, -0.16, g); floorBox(0.4, h, 0.08, M.column, 0, 0.16, g); floorBox(0.08, h, 0.32, M.column, 0, 0, g);
    floorBox(0.55, 1.0, 0.55, M.guard, 0, 0, g);
    if (c.kind === 'interior') { put(cyl(0.09, 0.09, 0.5, MAT.red, 12), 0.34, 1.3, 0, g); put(plate(sign('소화기', { w: 256, h: 96, bg: '#c23b3b', font: 44 }), 0.5, 0.19, THREE.DoubleSide), 0.34, 1.75, 0, g).rotation.y = Math.PI / 2; }
  }

  // ── 지붕: 트러스 · 중도리 · 천장(아래 면) · 외피(위 면) + 채광창 ──
  const roofY = (z) => WH + 0.4 + (RIDGE - WH - 0.4) * (1 - Math.abs(z) / Z);
  for (let x = -X + 0.3; x <= X; x += 12) {
    const g = new THREE.Group(); L.trusses.add(g); const xx = Math.min(x, X - 0.3);
    beam([xx, WH, -Z], [xx, WH, Z], 0.14, M.truss, g);
    beam([xx, roofY(-Z), -Z], [xx, roofY(0), 0], 0.16, M.truss, g); beam([xx, roofY(0), 0], [xx, roofY(Z), Z], 0.16, M.truss, g);
    for (let z = -Z + 4; z < Z; z += 4) { beam([xx, WH, z], [xx, roofY(z), z], 0.08, M.truss, g); if (z) beam([xx, WH, z], [xx, roofY(z - 4 * Math.sign(z)), z - 4 * Math.sign(z)], 0.07, M.truss, g); }
  }
  for (let z = -Z + 3; z < Z; z += 6) beam([-X, roofY(z) + 0.12, z], [X, roofY(z) + 0.12, z], 0.12, M.truss, L.trusses);
  const slope = Math.atan2(Z, RIDGE - WH - 0.4), len = Math.hypot(Z, RIDGE - WH - 0.4), midY = (roofY(0) + roofY(Z)) / 2;
  for (const s of [-1, 1]) {
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(X * 2, len), M.ceil);   // 면이 아래 → 안에서 올려다볼 때만 보임
    ceil.position.set(0, midY + 0.25, (s * Z) / 2); ceil.rotation.x = Math.atan2(Z, -s * (RIDGE - WH - 0.4)); L.ceiling.add(ceil);
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(X * 2 + 1, len + 0.6), M.roof);   // 면이 위 → 밖에서 내려다볼 때 보임
    roof.position.set(0, midY + 0.45, (s * Z) / 2); roof.rotation.x = -Math.atan2(Z, s * (RIDGE - WH - 0.4)) * 1; roof.rotation.x = s < 0 ? -(Math.PI - slope) : -slope;
    L.roofOuter.add(roof);
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(X * 2 - 8, 1.8), M.skylight);   // 용마루 따라 채광창 띠
    sky.position.set(0, roofY(s * 2.5) + 0.5, s * 2.5); sky.rotation.x = roof.rotation.x; L.roofOuter.add(sky);
  }
  for (const s of [-1, 1]) { const gable = new THREE.Shape([new THREE.Vector2(-Z, WH), new THREE.Vector2(Z, WH), new THREE.Vector2(0, RIDGE + 0.4)]); const m = new THREE.Mesh(new THREE.ShapeGeometry(gable), M.panelOut); m.position.x = s * X; m.rotation.y = (s * Math.PI) / 2; L.roofOuter.add(m); }

  // ── 높은 곳: 덕트 · 케이블 트레이 · 배관 ──   (천장 조명은 화면을 가려 뺌)
  const O = B.overhead;
  for (const t of O.trays) { floorBox(t.w, 0.12, 0.5, M.tray, t.x, t.z, L.overhead, O.trayY); for (let x = t.x - t.w / 2 + 2; x < t.x + t.w / 2; x += 6) floorBox(0.06, WH - O.trayY - 0.2, 0.06, M.tray, x, t.z, L.overhead, O.trayY + 0.12); }
  for (const p of O.pipes) { const d = cyl(0.08, 0.08, p.w, M.pipeAir, 10); d.rotation.z = Math.PI / 2; d.position.set(p.x, O.pipeY, p.z); L.overhead.add(d); }
  for (const d of O.ducts) { const m = cyl(0.35, 0.35, d.w, M.truss, 16); m.rotation.z = Math.PI / 2; m.position.set(d.x, O.ductY, d.z); L.overhead.add(m); }
  // 셀마다 내려가는 지선 (B-7): 케이블 트레이(본선 → 셀 뒤 펜스 위) + 압축공기 배관 드롭 — 셀 뒤 정비 공간 위
  for (const c of opts.cellDrops === false ? [] : CELLS) {
    const s = Math.sign(c.z), back = c.z + s * (c.d / 2 + 0.4), tz = s * 15.5, x = c.x + c.w / 2 - 1.2;
    floorBox(0.4, 0.08, Math.abs(tz - back), M.tray, x, (tz + back) / 2, L.overhead, O.trayY);   // 본선에서 셀 쪽으로
    floorBox(0.4, O.trayY - 2.2, 0.08, M.tray, x, back, L.overhead, 2.2);                         // 셀 뒤로 내려감
    const px = x - 0.6, pipe = cyl(0.05, 0.05, O.pipeY - 1.8, M.pipeAir, 8); pipe.position.set(px, 1.8 + (O.pipeY - 1.8) / 2, back); L.overhead.add(pipe);
    const run = cyl(0.05, 0.05, Math.abs(s * 15.9 - back), M.pipeAir, 8); run.rotation.x = Math.PI / 2; run.position.set(px, O.pipeY, (s * 15.9 + back) / 2); L.overhead.add(run);
    put(box(0.18, 0.18, 0.1, std(0x2f6fb5)), px, 1.7, back, L.overhead);   // 에어 유닛 (필터·레귤레이터)
  }

  // ── 지게차 전용 통로 (C-9): 주황 테두리 ──
  const fl = new THREE.MeshBasicMaterial({ color: 0xf08a24 });
  for (const f of opts.forklifts ?? B.forklifts) for (let i = 1; i < f.route.length; i++) {
    const [a, b] = [f.route[i - 1], f.route[i]], horiz = a[1] === b[1], len = Math.hypot(b[0] - a[0], b[1] - a[1]) + 1.6;
    for (const s of [-0.85, 0.85]) horiz ? flat(len, 0.1, fl, (a[0] + b[0]) / 2, a[1] + s, 0.009, G) : flat(0.1, len, fl, a[0] + s, (a[1] + b[1]) / 2, 0.009, G);
  }

  // ── 구획·부대설비 (config/building.js PROPS) ──
  for (const p of PROPS_) buildProp(p, G, M);

  for (const g of Object.values(L)) { mergeStatic(g); g.traverse((o) => { if (o.isMesh && g !== G) o.castShadow = false; }); }
  tuneShadows(G, 0.3);

  // ── 보기 모드 ──
  const mats = new Set(); root.traverse((o) => { if (o.isMesh) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.add(m)); });
  const cut = [new THREE.Plane(new THREE.Vector3(0, 0, -1), 0)];   // 단면: z > 0 (남쪽 절반) 제거
  let mode = 'process';
  function setMode(m) {
    mode = m;
    const all = m === 'building' || m === 'section';
    L.roofOuter.visible = all; L.ceiling.visible = all; L.trusses.visible = m !== 'process'; L.overhead.visible = !LOW;
    for (const s of ['N', 'S', 'W', 'E']) L[`wall${s}`].traverse((o) => { if (o.userData.outer) o.visible = all; });
    for (const mt of mats) { mt.clippingPlanes = m === 'section' ? cut : null; mt.needsUpdate = true; }
    ground.material.clippingPlanes = null;
    hideWest();
  }
  // What-if 병렬 증설(Phase 4) 배치: 건물 밖 서쪽 가상 증설 구역 — 서쪽 벽·기둥을 숨기고 빗금 바닥으로 표시 (기본 배치는 해당 없음)
  const V = BUILDING.virtual;
  if (V) {
    const tex = canvasTex(64, 64, (g, w, h) => { g.fillStyle = '#d9c7a3'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c0892f'; g.lineWidth = 6; for (let i = -h; i < w + h; i += 22) { g.beginPath(); g.moveTo(i, h); g.lineTo(i + h, 0); g.stroke(); } }, [(V.x1 - V.x0) / 3, 40 / 3]);
    const slab = new THREE.Mesh(new THREE.PlaneGeometry(V.x1 - V.x0, 40), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, transparent: true, opacity: 0.85 }));
    slab.rotation.x = -Math.PI / 2; slab.position.set((V.x0 + V.x1) / 2, 0.002, 0); slab.userData.virtual = true; root.add(slab);
  }
  const hideWest = () => { if (V) { L.wallW.visible = false; L.colW.visible = false; } };
  setMode('process');
  // 지붕 제거 보기: 카메라가 건물 밖 어느 쪽에 있으면 그쪽 벽 기둥 + 그쪽 셀 뒤 기둥 줄을 숨김 (벽이 안쪽 면만 그려 자동으로 안 보이는 것과 같은 규칙)
  function update(cam) {
    const p = cam.position, proc = mode === 'process';
    L.colS.visible = !(proc && p.z > Z); L.colIntS.visible = !(proc && p.z > Z);
    L.colN.visible = !(proc && p.z < -Z); L.colIntN.visible = !(proc && p.z < -Z);
    L.colE.visible = !(proc && p.x > X); L.colW.visible = !(proc && p.x < -X);
    hideWest();
  }
  return { root, layers: L, setMode, update, get mode() { return mode; } };
}

// 지게차 (C-9, 움직이는 물체 — factory-view가 위치를 갱신). 포크 위 적재물(load)은 보충 부품 상자 / 출하 랙
export function makeForklift(kind) {
  const g = new THREE.Group();
  floorBox(1.1, 1.0, 1.9, MAT.orange, 0, -0.2, g, 0.25); floorBox(1.0, 0.5, 0.6, MAT.dark, 0, -0.95, g, 0.25);
  for (const [sx, sz] of [[-0.55, 0.4], [0.55, 0.4], [-0.55, -0.8], [0.55, -0.8]]) { const w = cyl(0.27, 0.27, 0.22, MAT.black, 16); w.rotation.z = Math.PI / 2; w.position.set(sx, 0.27, sz); g.add(w); }
  for (const sx of [-0.45, 0.45]) { floorBox(0.08, 2.0, 0.08, MAT.dark, sx, 0.8, g); floorBox(0.12, 0.05, 1.0, MAT.dark, sx * 0.7, 1.3, g, 0.1); }
  floorBox(1.0, 0.06, 1.0, MAT.dark, 0, -0.2, g, 2.2);
  const load = new THREE.Group(); g.add(load);
  if (kind === 'supply') for (let i = 0; i < 4; i++) floorBox(0.45, 0.4, 0.45, std(i % 2 ? 0x2f6fb5 : 0xc49a63), -0.25 + (i % 2) * 0.5, 1.3 + Math.floor(i / 2) * 0.5, load, 0.2);
  else { floorBox(0.9, 1.5, 0.9, std(0x2f6fb5, { metalness: 0.3 }), 0, 1.3, load, 0.2); for (let k = 0; k < 4; k++) floorBox(0.8, 0.04, 0.7, MAT.panel, 0, 1.3, load, 0.45 + k * 0.32); }
  g.userData.load = load;
  return g;
}

function buildProp(p, G, M) {
  const g = put(new THREE.Group(), p.x, 0, p.z, G);
  switch (p.kind) {
    case 'office': {
      const W = p.w, D = p.d, H = p.h - 0.1;
      flat(W, D, M.tile, 0, 0, 0.012, g);
      for (const [w, d, x, z] of [[W, 0.04, 0, D / 2], [0.04, D, -W / 2, 0], [0.04, D, W / 2, 0]]) floorBox(w, H, d, M.glass, x, z, g, 0.05);
      for (const [x, z] of [[-W / 2, D / 2], [W / 2, D / 2], [-W / 2, -D / 2], [W / 2, -D / 2]]) floorBox(0.1, H, 0.1, MAT.dark, x, z, g, 0.05);
      floorBox(W, 0.1, D, MAT.dark, 0, 0, g, H + 0.05);
      for (let i = 0; i < 3; i++) { const x = -2.8 + i * 2.8; floorBox(2.2, 0.75, 0.8, M.cabinet, x, 0.2, g, 0.05); for (const dx of [-0.5, 0, 0.5]) { floorBox(0.48, 0.32, 0.04, MAT.black, x + dx, -0.05, g, 0.95); put(new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.28), M.screen), x + dx, 1.11, -0.025, g); } }
      put(plate(sign(p.label, { w: 512, h: 96, bg: '#1d4f91', font: 52 }), 2.4, 0.45), 0, H + 0.45, D / 2 + 0.02, g);
      break;
    }
    case 'cabinets': {
      const n = Math.max(1, Math.round(p.w / 1.0));
      for (let i = 0; i < n; i++) { const x = -p.w / 2 + (i + 0.5) * (p.w / n); floorBox(p.w / n - 0.08, p.h, p.d, M.cabinet, x, 0, g); floorBox(0.12, 0.12, 0.02, i % 2 ? MAT.green : MAT.orange, x + 0.25, p.d / 2 + 0.01, g, p.h - 0.4); }
      put(plate(sign(p.label, { w: 1024, h: 96, bg: '#f2c230', fg: '#1c1f24', font: 54 }), Math.min(6, p.w * 0.8), 0.5), 0, p.h + 0.5, p.d / 2 + 0.05, g);
      break;
    }
    case 'partition': floorBox(p.w, p.h, p.d, M.partition, 0, 0, g); break;
    case 'compressor':
      for (const dx of [-p.w / 4, p.w / 4]) { floorBox(p.w / 2 - 0.4, p.h, p.d, std(0x4c7ea8), dx, 0, g); const f = cyl(0.5, 0.5, 0.05, MAT.dark, 24); f.position.set(dx - 0.6, p.h + 0.03, 0); g.add(f); }
      put(plate(sign(p.label, { w: 768, h: 96, bg: '#3a4048', font: 48 }), 3.6, 0.45), 0, p.h + 0.5, p.d / 2 + 0.05, g);
      break;
    case 'tank': for (const dx of [-p.w / 4, p.w / 4]) { const t = cyl(0.6, 0.6, p.h, std(0x2b2f36), 20); t.position.set(dx, p.h / 2, 0); g.add(t); } break;
    case 'palletRack': {
      const x0 = -p.w / 2, x1 = p.w / 2, levels = [0.1, 1.4, 2.7];
      for (let x = x0; x <= x1 + 1e-6; x += p.w / 5) for (const dz of [-p.d / 2, p.d / 2]) floorBox(0.09, p.h, 0.09, M.rackUp, x, dz, g);
      for (const y of levels.slice(1)) for (const dz of [-p.d / 2, p.d / 2]) floorBox(p.w, 0.1, 0.07, M.rackBeam, 0, dz, g, y);
      for (let x = x0 + p.w / 10; x < x1; x += p.w / 5) for (const y of levels) {
        floorBox(1.2, 0.14, p.d - 0.1, M.wood, x, 0, g, y + 0.1);
        const n = (Math.abs(Math.round(x * 7 + y * 3 + p.x)) % 3) + 1;
        for (let i = 0; i < n; i++) floorBox(0.55, 0.45 + 0.15 * (i % 2), 0.7, i % 2 ? M.tote : M.carton, x - 0.3 + (i % 2) * 0.6, 0, g, y + 0.24 + Math.floor(i / 2) * 0.62);
      }
      break;
    }
    case 'pallets': for (let x = -p.w / 2 + 0.7; x < p.w / 2; x += 1.6) { floorBox(1.2, 0.14, 1.0, M.wood, x, 0, g); floorBox(1.1, p.h - 0.14, 0.9, M.carton, x, 0, g, 0.14); } break;
    default: floorBox(p.w, p.h, p.d, M.cabinet, 0, 0, g);
  }
}
