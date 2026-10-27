// 10셀 배치 + P14-A 공간 검증 (지시서 15절 · docs/12 3.3 · docs/15 6절)
//  · 구성도 순서·줄·C10·JCS (기존) · 셀 크기가 서로 다름 · 셀·구역·건물 부대설비 겹침 없음 · 설비·도킹 구역이 셀 안 · 정비 접근
//  · AMR 쓸림 경로(경로망 모든 간선)가 벽·기둥·다른 셀·구역·건물 부대설비·셀 안 설비·로봇 받침대와 겹치지 않음
import { suite } from './lib.mjs';
import { CELLS, AUX, POCKETS, MAIN_ROUTE, BUILDING, AISLE, SPACE, QH_SLOTS, QZ_DOCK, C10_SLOTS, frameOf, frameToWorld, overlaps } from '../config/layout.js';
import { COLUMNS, PROPS, WALKWAYS, WALL, FORKLIFTS, forkliftPose } from '../config/building.js';
import { CELL_EQUIP } from '../config/cells.js';
import { network } from '../logistics/network.js';

const t = suite('10셀 배치 · 공장 공간 (P14-A)');
const ids = CELLS.map((c) => c.id);
t.check('셀 10개, C01~C10', ids.join() === 'C01,C02,C03,C04,C05,C06,C07,C08,C09,C10');

// 구성도 IMG-1.1: 위 줄 C01→C05 (왼→오), 아래 줄 C10→C06 (왼→오)
const row = (r) => CELLS.filter((c) => c.row === r).sort((a, b) => a.x - b.x).map((c) => c.id).join();
t.check('위 줄 순서 = 구성도', row('top') === 'C01,C02,C03,C04,C05', row('top'));
t.check('아래 줄 순서 = 구성도', row('bottom') === 'C10,C09,C08,C07,C06', row('bottom'));
t.check('기본 카메라에서 위 줄(C01~C05)이 화면 위쪽(z < 0)', CELLS.every((c) => (c.row === 'top') === (c.z < 0)));
t.check('위 줄과 아래 줄이 통로를 사이에 둠', CELLS.every((c) => Math.abs(c.z) - c.d / 2 >= AISLE.halfWidth));
t.check('C10은 AMR 대기·충전 전용 (생산 셀 아님)', CELLS.find((c) => c.id === 'C10').role === 'amr-depot');
t.check('기본 경로에 C10 없음', !MAIN_ROUTE.includes('C10') && MAIN_ROUTE.join() === 'C01,C02,C03,C04,C05,C06,C07');
t.check('JCS·QHZ는 C01~C10에 포함되지 않는 보조 구역', !ids.includes('JCS') && AUX.some((a) => a.id === 'JCS' && a.role === 'aux') && AUX.some((a) => a.id === 'QHZ' && a.role === 'quality'));
t.check('포켓 2개 · QH 칸 · QZ 리프트', POCKETS.length === 2 && QH_SLOTS.length >= 2 && !!QZ_DOCK.lift);

// ── P14-A: 셀별 크기 ──
const sizes = new Set(CELLS.map((c) => `${c.w}x${c.d}`));
t.check('셀 크기가 모두 같지 않음 (설비 특성별)', sizes.size >= 6, [...CELLS].map((c) => `${c.id} ${c.w}×${c.d}`).join(' · '));
t.check('C05(대형 해밍) 셀이 가장 큼 · C07(검사)가 가장 좁음 (공정 생산 셀 중)', (() => { const P = CELLS.filter((c) => c.role === 'process'); const a = (c) => c.w * c.d; return a(P.find((c) => c.id === 'C05')) === Math.max(...P.map(a)) && P.find((c) => c.id === 'C07').w === Math.min(...P.map((c) => c.w)); })());
t.check('셀 공간 정보(안전 거리·정비·도킹·출처) 모두 있음 · DEMO_PLACEHOLDER', CELLS.every((c) => c.space && c.space.clearance >= 0 && c.space.maint && c.space.src === 'DEMO_PLACEHOLDER'));
t.check('셀 앞면(입구)이 한 줄로 정렬', new Set(CELLS.map((c) => Math.abs(c.entry.z).toFixed(3))).size === 1);

// ── 겹침 · 건물 안 ──
const walls = { x0: -BUILDING.w / 2 + WALL.t, x1: BUILDING.w / 2 - WALL.t, z0: -BUILDING.d / 2 + WALL.t, z1: BUILDING.d / 2 - WALL.t };
const rectOf = (a) => (a.yaw === Math.PI / 2 ? { x: a.x, z: a.z, w: a.w, d: a.d } : { x: a.x, z: a.z, w: a.w, d: a.d });   // JCS w·d는 이미 세계 x·z
const areas = [...CELLS, ...AUX].map((a) => ({ id: a.id, ...rectOf(a) }));
const statics = [...areas, ...POCKETS, ...PROPS.filter((p) => p.kind !== 'partition'), ...COLUMNS.map((c, i) => ({ id: `COL${i}`, ...c })), ...WALKWAYS];
const bad = [];
for (let i = 0; i < statics.length; i++) for (let j = i + 1; j < statics.length; j++) if (overlaps(statics[i], statics[j])) bad.push(`${statics[i].id}×${statics[j].id}`);
t.check('셀·JCS·QHZ·포켓·건물 부대설비·기둥·보행로 서로 겹침 없음', !bad.length, bad.slice(0, 8).join(', '));
const inside = (r, m = 0) => r.x - r.w / 2 >= walls.x0 + m && r.x + r.w / 2 <= walls.x1 - m && r.z - r.d / 2 >= walls.z0 + m && r.z + r.d / 2 <= walls.z1 - m;
t.check(`모두 건물(${BUILDING.w} × ${BUILDING.d} m, 시연용 가정) 안`, statics.filter((s) => !String(s.id).startsWith('COL')).every((s) => inside(s)), statics.filter((s) => !String(s.id).startsWith('COL') && !inside(s)).map((s) => s.id).join(', '));
t.check('포켓이 통로 차로 밖', POCKETS.every((p) => Math.abs(p.z) - p.d / 2 >= AISLE.halfWidth - 1e-9));
t.check('모든 셀 출입구가 통로를 향함', CELLS.every((c) => Math.abs(c.entry.z) < Math.abs(c.z)));
t.check('배치 값은 시연용 가정으로 표시', CELLS.every((c) => c.assumed) && BUILDING.assumed && AISLE.assumed);

// ── 셀 안: 설비 배치 · 도킹 구역 · 정비 접근 ──
const OVERHEAD_KINDS = new Set(['jcsGantry', 'inspectFrame']);   // AMR 위를 덮는 문형 설비 (다리는 셀 가장자리)
const eqRect = (f, e) => { const p = frameToWorld(f, e.lx, e.lz); const rot = Math.abs(Math.sin(f.yaw + (e.rot ?? 0))) > 0.5; return { id: `${f.id}:${e.label ?? e.kind}`, kind: e.kind, x: p.x, z: p.z, w: rot ? e.d : e.w, d: rot ? e.w : e.d }; };
const robRect = (f, r) => { const p = frameToWorld(f, r.lx, r.lz); return { id: `${f.id}:${r.id}`, kind: 'robot', x: p.x, z: p.z, w: 0.7, d: 0.7 }; };
const inCell = [];
for (const c of [...CELLS, ...AUX]) {
  const eq = CELL_EQUIP[c.id] ?? { robots: [], equip: [] }, r = rectOf(c);
  for (const e of eq.equip) { const q = eqRect(c, e); if (!overlaps({ ...r, w: r.w + 0.02, d: r.d + 0.02 }, q) || q.w > r.w || Math.abs(q.x - r.x) + q.w / 2 > r.w / 2 + 1e-6 || Math.abs(q.z - r.z) + q.d / 2 > r.d / 2 + 1e-6) inCell.push(q.id); }
}
t.check('셀 안 설비가 모두 그 셀 footprint 안 (펜스 밖으로 나가지 않음)', !inCell.length, inCell.join(', '));
const dockBad = CELLS.filter((c) => c.space.dock).filter((c) => { const d = c.space.dock; return Math.abs(d.lx) + d.w / 2 > c.w / 2 || Math.abs(d.lz) + d.d / 2 > c.d / 2; }).map((c) => c.id);
t.check('AMR 도킹 구역이 셀 안 · 입구 폭 ≥ 1.8 m', !dockBad.length && CELLS.every((c) => c.w >= 1.8), dockBad.join(', '));
const maintBad = [];
for (const c of CELLS) {
  const m = c.space.maint, rowCells = [...CELLS, ...AUX.filter((a) => a.id === 'QHZ')].filter((x) => Math.sign(x.z) === Math.sign(c.z) && x.id !== c.id);
  for (const side of m.sides) {
    if (side === 'back') { const back = Math.abs(c.z) + c.d / 2, walk = WALKWAYS.find((w) => w.id === (c.z < 0 ? 'WALK-N' : 'WALK-S')); if (Math.abs(walk.z) - walk.d / 2 - back < m.width) maintBad.push(`${c.id} 뒤`); }
    else { const s = side === 'east' ? 1 : -1, edge = c.x + (s * c.w) / 2; const nb = rowCells.map((x) => (s > 0 ? x.x - x.w / 2 - edge : edge - (x.x + x.w / 2))).filter((g) => g >= 0); const g = nb.length ? Math.min(...nb) : (s > 0 ? walls.x1 - edge : edge - walls.x0); if (g < m.width) maintBad.push(`${c.id} ${side} ${g.toFixed(2)}`); }
  }
}
t.check('정비 접근 폭 확보 (뒤 = 보행로까지, 옆 = 이웃 셀·벽까지)', !maintBad.length, maintBad.join(', '));

// ── AMR 쓸림 경로 간섭 (경로망 모든 간선을 0.25 m 간격으로, 반폭 0.75 m = AMR + 제품 + 여유) ──
const net = network(), R = 0.85;   // AMR 차체 1.6 m 폭(B-5) / 2 + 여유 0.05
const hit = (p, r, q) => { const dx = Math.max(Math.abs(p.x - q.x) - q.w / 2, 0), dz = Math.max(Math.abs(p.z - q.z) - q.d / 2, 0); return dx * dx + dz * dz < r * r; };
const areaOfNode = (id) => (id.includes(':') ? id.split(':')[0] : /^QH-|^QZ$/.test(id) ? 'QHZ' : frameOf(id) ? id : null);
const cellObstacles = [];
for (const c of [...CELLS, ...AUX]) {
  const eq = CELL_EQUIP[c.id] ?? { robots: [], equip: [] };
  for (const e of eq.equip) if (!OVERHEAD_KINDS.has(e.kind) && !e.hemJig && !e.overAmr) cellObstacles.push({ area: c.id, ...eqRect(c, e) });
  for (const r of eq.robots) cellObstacles.push({ area: c.id, ...robRect(c, r) });
}
const pathBad = new Set();
for (const e of net.edges) {
  const a = net.nodes[e.a], b = net.nodes[e.b], own = new Set([areaOfNode(e.a), areaOfNode(e.b)].filter(Boolean));
  const L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / 0.25));
  for (let i = 0; i <= n; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n };
    if (p.x - R < walls.x0 || p.x + R > walls.x1 || p.z - R < walls.z0 || p.z + R > walls.z1) pathBad.add(`${e.key} × 외벽`);
    for (const q of [...COLUMNS, ...PROPS, ...WALKWAYS]) if (hit(p, R, q)) pathBad.add(`${e.key} × ${q.id ?? `기둥(${q.x},${q.z})`}`);
    for (const ar of areas) if (!own.has(ar.id) && hit(p, R - 0.2, ar)) pathBad.add(`${e.key} × ${ar.id} 구역`);
    // 셀 안 설비·로봇 받침대: 그 셀로 드나드는 경로만 해당 (다른 셀 설비는 위 구역 검사로 이미 막힘). 도킹 끝점에서는 AMR 차체 직사각형으로 따로 검사
    if (e.kind === 'cell') for (const q of cellObstacles) if (own.has(q.area) && hit(p, 0.55, q)) pathBad.add(`${e.key} × ${q.id}`);
  }
}
t.check(`AMR 경로(간선 ${net.edges.length}개, 차체 1.6 m 폭)가 벽·기둥·보행로·부대설비·다른 셀·셀 안 설비와 겹치지 않음`, !pathBad.size, [...pathBad].slice(0, 8).join(', '));
// 도킹·정차한 AMR(차체 + 제품 1.3 × 1.6 m)과 셀 안 설비·로봇 받침대
const parked = [];
for (const c of [...CELLS.filter((x) => x.role === 'process'), ...AUX]) parked.push({ area: c.id, ...frameToWorld(c, c.dock.lx, c.dock.lz) });
for (const s of C10_SLOTS) parked.push({ area: 'C10', ...frameToWorld(frameOf('C10'), s.lx, s.lz) });
for (const s of [...QH_SLOTS, QZ_DOCK]) parked.push({ area: 'QHZ', ...frameToWorld(frameOf('QHZ'), s.lx, s.lz) });
const parkBad = [];
for (const p of parked) for (const q of cellObstacles) if (q.area === p.area && overlaps({ x: p.x, z: p.z, w: 1.6, d: 2.05 }, q)) parkBad.push(`${p.area}(${p.x.toFixed(1)},${p.z.toFixed(1)}) × ${q.id}`);
t.check('도킹·정차 위치의 AMR이 셀 안 설비·로봇과 겹치지 않음', !parkBad.length, parkBad.slice(0, 6).join(', '));

// ── 지게차 전용 통로 (C-9): 벽·기둥·셀·구역·부대설비·보행로와 겹치지 않고, AMR 경로와 1.45 m 이상 떨어짐 (교차 없음) ──
{
  const RF = 0.7, amrPts = [];
  for (const e of net.edges) { const a = net.nodes[e.a], b = net.nodes[e.b], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.5)); for (let i = 0; i <= n; i++) amrPts.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }); }
  const flBad = new Set(); let minGap = Infinity;
  for (const f of FORKLIFTS) for (let i = 1; i < f.route.length; i++) {
    const [a, b] = [f.route[i - 1], f.route[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25);
    for (let k = 0; k <= n; k++) {
      const p = { x: a[0] + ((b[0] - a[0]) * k) / n, z: a[1] + ((b[1] - a[1]) * k) / n };
      if (p.x - RF < walls.x0 || p.x + RF > walls.x1 || p.z - RF < walls.z0 || p.z + RF > walls.z1) flBad.add(`${f.id} × 외벽`);
      for (const q of [...areas, ...COLUMNS, ...PROPS, ...WALKWAYS, ...POCKETS]) if (hit(p, RF, q)) flBad.add(`${f.id} × ${q.id ?? `기둥(${q.x},${q.z})`}`);
      for (const q of amrPts) minGap = Math.min(minGap, Math.hypot(q.x - p.x, q.z - p.z));
    }
  }
  t.check('지게차 통로: 벽·기둥·셀·구역·부대설비·보행로와 겹치지 않음 · AMR 경로와 분리(≥ 1.45 m)', !flBad.size && minGap >= 1.45, `${[...flBad].slice(0, 5).join(', ')} · AMR 경로까지 최소 ${minGap.toFixed(2)} m`);
  const mid = forkliftPose(FORKLIFTS[0], { t0: 0, ms: 100 }, 50), park = forkliftPose(FORKLIFTS[0], null, 0);
  t.check('지게차 위치: 작업 중간엔 작업 위치, 아니면 주차 위치', Math.abs(mid.x - FORKLIFTS[0].route.at(-1)[0]) < 1e-6 && park.x === FORKLIFTS[0].route[0][0] && park.z === FORKLIFTS[0].route[0][1]);
}
t.done();
