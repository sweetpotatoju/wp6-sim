// AS-IS 동작 계획 — 라인 모델(asis/line.js)과 시각 t에서 로봇 TCP 목표·제품 자세·작업자·지게차 위치를 계산한다. DOM 없음.
// 동작은 공정 작업 시간 [t0, t1] 안의 진행률 u로 배분 → 일시정지하면 그 자리에서 멈춘다 (To-Be motion-plan과 같은 원칙).
// 로봇 경로는 제품 형상(operations/recipe-geometry.js)의 실제 용접점·실링 경로를 따라가는 대표 동작이며, 현장 티칭 경로가 아니다.
import { ASIS_STATIONS as S, ASIS_LINE, ASIS_FEEDER, ASIS_OPERATORS, ASIS_RACKS, SUB_CART, ASIS_PALLET, ASIS_FORKLIFTS, TABLE_Y, CONVEYOR_Y } from '../config/asis.js';

// 서브 조립 작업 순서 (진행률 u): 앞 세트를 대차로 옮김(앞 사이클이 있으면) → 박스에서 부품 집기 → 작업대에 올림 → 로봇 가조립 용접
export const SUB_STEPS = { carry: 0.1, drop: 0.13, toBin: 0.24, pick: 0.28, place: 0.36, weld: 0.4 };
export const subDelivering = (s, u) => u != null && s.done > 0 && u < SUB_STEPS.drop;   // 앞 세트를 대차로 옮기는 중 (대차에는 아직 안 놓임)
export const subPartsOn = (s, u) => !!s.job && (u == null || u >= (s.done > 0 ? SUB_STEPS.place : 0.3));   // 작업대 위 부품이 보이는가
// 랙에서 부품을 집는 시점 (그 전까지는 랙에 그대로 보임)
export const pickAt = (id, s) => (id === ASIS_FEEDER ? (s.done > 0 ? SUB_STEPS.pick : 0.18) : 0.18);
import { recipeGeometry, alongPoly } from '../operations/recipe-geometry.js';
import { robotGeom, homeQ, cellToRobot, robotToCell } from '../operations/motion-plan.js';
import { fk, ik, frameFromAxis } from '../equipment/kinematics.js';
import { stationProgress, workU } from './line.js';

const G = recipeGeometry('HOOD');
const DOWN = [0, -1, 0];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (k) => k * k * (3 - 2 * k);
const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const nrm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const above = (p, h) => [p[0], p[1] + h, p[2]];
const seg = (u, a, b) => clamp01((u - a) / (b - a));
const rotX = (v, a) => [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];
const LAST = ASIS_LINE[ASIS_LINE.length - 1];
const LI = (id) => ASIS_LINE.indexOf(id);

// ── 로봇 ─────────────────
const ROBOTS = Object.values(S).flatMap((s) => s.robots.map((r) => ({ ...r, station: s.id })));
export const robotsOf = (id) => ROBOTS.filter((r) => r.station === id);
const homeCache = new Map();
export function homeOf(r) {   // 대기 자세의 TCP (스테이션 기준)
  if (!homeCache.has(r.id)) {
    const f = fk(robotGeom(r), homeQ());
    homeCache.set(r.id, { p: robotToCell(r, r.face, f.p), axis: robotToCell(r, r.face, [f.R[0][1], f.R[1][1], f.R[2][1]], false), hint: robotToCell(r, r.face, [f.R[0][2], f.R[1][2], f.R[2][2]], false) });
  }
  return homeCache.get(r.id);
}
// 목표(스테이션 기준 { p, axis, hint }) → 관절값. prev에 가까운 해
export function solveRobot(r, tg, prev = null) {
  const h = tg.hint ?? homeOf(r).hint;
  const R = frameFromAxis(cellToRobot(r, r.face, tg.axis ?? DOWN, false), cellToRobot(r, r.face, h, false));
  return ik(robotGeom(r), cellToRobot(r, r.face, tg.p), R, prev);
}
// 키프레임 [{u, p, axis?, hint?}] 사이를 부드럽게
function track(u, keys, home) {
  const f = (k) => ({ p: k.p, axis: k.axis ?? DOWN, hint: k.hint ?? home.hint });
  if (u <= keys[0].u) return f(keys[0]);
  for (let i = 1; i < keys.length; i++) {
    if (u <= keys[i].u) {
      const a = f(keys[i - 1]), b = f(keys[i]), k = ease((u - keys[i - 1].u) / Math.max(1e-6, keys[i].u - keys[i - 1].u));
      return { p: lerp(a.p, b.p, k), axis: nrm(lerp(a.axis, b.axis, k)), hint: nrm(lerp(a.hint, b.hint, k)) };
    }
  }
  return f(keys[keys.length - 1]);
}
const K = (u, p, axis, hint) => ({ u, p, axis, hint });

// 제품 원점 (스테이션 기준): 작업대 중심
export const tableOf = (id) => [S[id].table.lx, S[id].table.y ?? TABLE_Y, S[id].table.lz];
const onTable = (id, q) => { const c = tableOf(id); return [c[0] + q[0], c[1] + q[1], c[2] + q[2]]; };

// 용접점 → 가장 가까운 로봇에 나눠 맡김 (로봇마다 각도 순)
const WELDS = [...G.welds.tack.map((q, i) => ({ key: `T${i}`, q })), ...G.welds.main.map((q, i) => ({ key: `M${i}`, q }))];
const SUB_WELDS = [[-0.25, 0.08, -0.1], [0.25, 0.08, -0.1], [0.25, 0.08, 0.1], [-0.25, 0.08, 0.1]].map((q, i) => ({ key: `S${i}`, q }));
const weldCache = new Map();
function weldJobs(id) {
  if (weldCache.has(id)) return weldCache.get(id);
  const rs = robotsOf(id), list = id === ASIS_FEEDER ? SUB_WELDS : WELDS, jobs = Object.fromEntries(rs.map((r) => [r.id, []]));
  for (const w of list) {
    const p = onTable(id, w.q);
    const r = rs.reduce((b, x) => (Math.hypot(x.lx - p[0], x.lz - p[2]) < Math.hypot(b.lx - p[0], b.lz - p[2]) ? x : b));
    jobs[r.id].push({ ...w, p });
  }
  for (const r of rs) { const c = tableOf(id); jobs[r.id].sort((a, b) => Math.atan2(a.p[0] - c[0], a.p[2] - c[2]) - Math.atan2(b.p[0] - c[0], b.p[2] - c[2])); }
  weldCache.set(id, jobs);
  return jobs;
}
// 실링 경로 (스테이션 기준)
function sealPaths(id) {
  const kind = S[id].bead, P = (s) => (kind === 'inner' ? G.seal(s).inner : G.seal(s).perimeter).map((q) => onTable(id, q));
  return { R: P(1), L: P(-1) };
}
// 마지막 공정: 제품을 들어 반전해 팔레트 슬롯 n에 세움 — 제품 원점·기울기 (스테이션 기준)
const GRIP = [0, G.grip.PRODUCT[1], 0];
export function palletSlot(n) { return [ASIS_PALLET.lx, ASIS_PALLET.baseY + G.D / 2, ASIS_PALLET.slotZ0 + n * ASIS_PALLET.pitch]; }
function unloadPose(u, n) {   // 로봇 둘레를 돌아(동쪽으로) 옮김 — 베이스 바로 위를 지나는 특이 자세를 피함
  const r = robotsOf(LAST)[0], a = tableOf(LAST), b = palletSlot(n), k = ease(seg(u, 0.25, 0.65));
  const ra = [a[0] - r.lx, a[2] - r.lz], rb = [b[0] - r.lx, b[2] - r.lz];
  let ta = Math.atan2(ra[0], ra[1]), tb = Math.atan2(rb[0], rb[1]);
  if (ta - tb > Math.PI + 1e-9) tb += 2 * Math.PI;   // π → 0 (동쪽 경유)
  const th = ta + (tb - ta) * k, rad = Math.hypot(...ra) + (Math.hypot(...rb) - Math.hypot(...ra)) * k;
  const p = [r.lx + rad * Math.sin(th), a[1] + (b[1] - a[1]) * k + 0.4 * Math.sin(Math.PI * k), r.lz + rad * Math.cos(th)];
  return { p, tilt: -Math.PI / 2 * k };
}

// 스테이션 하나의 로봇 목표 + 표시 정보 (u: 작업 진행률 — BUSY가 아니면 null)
export function planStation(m, id, t) {
  const s = m.st[id], u = workU(s, t);   // 작업 중 정지면 멈춘 자세 그대로
  const out = { u, robots: {}, welds: null, bead: null, fold: null, press: 1, carry: null };
  const rs = robotsOf(id);
  for (const r of rs) out.robots[r.id] = { ...homeOf(r), fire: false, dispense: false, vac: false };
  const kind = S[id].kind;
  if (kind === 'weld' || kind === 'sub') {
    const jobs = weldJobs(id), done = new Set(), a0 = kind === 'sub' ? SUB_STEPS.weld : 0.06, a1 = 0.94;
    for (const r of rs) {
      const J = jobs[r.id], H = homeOf(r);
      if (u == null) { if (s.state !== 'STARVED' && s.state !== 'WAIT_MAT') J.forEach((j) => done.add(j.key)); continue; }
      if (!J.length) continue;
      const n = J.length, w = (a1 - a0) / n;
      let tg;
      if (u < a0) tg = track(u, [K(0, H.p, H.axis, H.hint), K(a0, above(J[0].p, 0.12))], H);
      else if (u >= a1) { tg = track(u, [K(a1, above(J[n - 1].p, 0.12)), K(1, H.p, H.axis, H.hint)], H); J.forEach((j) => done.add(j.key)); }
      else {
        const i = Math.min(n - 1, Math.floor((u - a0) / w)), k = (u - a0 - i * w) / w, prev = J[Math.max(0, i - 1)].p, cur = J[i].p;
        tg = track(k, [K(0, above(prev, 0.12)), K(0.35, above(cur, 0.12)), K(0.5, cur), K(0.75, cur), K(1, above(cur, 0.12))], H);
        out.robots[r.id].fire = k > 0.5 && k < 0.75;
        for (let j = 0; j < i; j++) done.add(J[j].key);
        if (k >= 0.75) done.add(J[i].key);
      }
      Object.assign(out.robots[r.id], tg);
    }
    out.welds = done;
  } else if (kind === 'seal') {
    const P = sealPaths(id), r = rs[0], H = homeOf(r), per = S[id].bead === 'perimeter';
    const w0 = per ? 0.36 : 0.1;   // 외판 투입 공정은 작업자가 외판을 놓은 뒤 시작
    const ph = [w0, w0 + (0.94 - w0) * 0.45, w0 + (0.94 - w0) * 0.55, 0.94];
    let kR = 0, kL = 0;
    if (u == null) kR = kL = s.state === 'BLOCKED' || s.state === 'XFER' ? 1 : 0;
    else {
      kR = seg(u, ph[0], ph[1]); kL = seg(u, ph[2], ph[3]);
      const pr = P.R, pl = P.L;
      let tg;
      if (u < ph[0]) tg = track(u, [K(per ? 0.3 : 0, H.p, H.axis, H.hint), K(ph[0], above(pr[0], 0.1))], H);
      else if (u < ph[1]) { tg = { p: alongPoly(pr, kR), axis: DOWN }; out.robots[r.id].dispense = true; }
      else if (u < ph[2]) tg = track(u, [K(ph[1], above(alongPoly(pr, 1), 0.1)), K(ph[2], alongPoly(pl, 0))], H);
      else if (u < ph[3]) { tg = { p: alongPoly(pl, kL), axis: DOWN }; out.robots[r.id].dispense = true; }
      else tg = track(u, [K(ph[3], above(alongPoly(pl, 1), 0.1)), K(1, H.p, H.axis, H.hint)], H);
      Object.assign(out.robots[r.id], tg);
    }
    out.bead = per ? { R: { per: kR, inner: 1 }, L: { per: kL, inner: 1 } } : { R: { per: 0, inner: kR }, L: { per: 0, inner: kL } };
  } else if (kind === 'hem') {
    // 0~0.3 내·외판 맞춤(결합, 지그 위치 결정) → 0.3~0.9 프레스 2행정 (예비·최종 해밍)
    if (u != null) {
      const stroke = (a, b) => Math.sin(Math.PI * seg(u, a, b));
      out.press = 1 - Math.max(stroke(0.3, 0.6), stroke(0.6, 0.9));
      out.fold = u < 0.3 ? 0 : u < 0.6 ? 0.5 * ease(seg(u, 0.3, 0.45)) : 0.5 + 0.5 * ease(seg(u, 0.6, 0.75));
    } else out.fold = s.state === 'BLOCKED' || s.state === 'XFER' ? 1 : 0;
  } else if (kind === 'unload' && u != null) {
    const r = rs[0], H = homeOf(r), n = m.pallet.n, pose = unloadPose(u, n);
    const tcp = (ps) => { const g = rotX(GRIP, ps.tilt); return [ps.p[0] + g[0], ps.p[1] + g[1], ps.p[2] + g[2]]; };
    const ax = (ps) => rotX(DOWN, ps.tilt), start = unloadPose(0, n), end = unloadPose(1, n), hintN = [0, 0, -1], hintE = [0, 1, 0];
    let tg;
    if (u < 0.25) tg = track(u, [K(0, H.p, H.axis, H.hint), K(0.12, above(tcp(start), 0.3), DOWN, hintN), K(0.2, tcp(start), DOWN, hintN), K(0.25, tcp(start), DOWN, hintN)], H);
    else if (u < 0.65) { const k = ease(seg(u, 0.25, 0.65)); tg = { p: tcp(pose), axis: ax(pose), hint: nrm(lerp(hintN, hintE, k)) }; }
    else {   // 놓고 위로 뺀 뒤 동쪽으로 돌아 대기 자세 (베이스 위를 지나지 않게)
      const e = tcp(end), side = [r.lx + 1.7, 1.5, r.lz];
      tg = track(u, [K(0.65, e, ax(end), hintE), K(0.73, above(e, 0.3), ax(end), hintE), K(0.87, side, DOWN, hintN), K(1, H.p, H.axis, H.hint)], H);
    }
    Object.assign(out.robots[r.id], tg);
    out.robots[r.id].vac = u > 0.22 && u < 0.67;
    out.carry = pose;
  }
  if (s.state === 'DOWN') for (const r of Object.values(out.robots)) { r.fire = false; r.dispense = false; }   // 정지: 자세만 유지
  return out;
}

// ── 제품 ─────────────────
// 스테이션 안 제품 원점 (세계 좌표) + 기울기
function stationPose(m, id, t, plan) {
  const s = m.st[id];
  let p = tableOf(id), tilt = 0;
  if (S[id].kind === 'convey') { const k = workU(s, t) != null ? workU(s, t) : s.state === 'BLOCKED' || (s.state === 'XFER' && !s.reserved) ? 1 : 0; p = [-S[id].w / 2 + 0.9 + (S[id].w - 1.8) * k, CONVEYOR_Y, 0]; }
  if (id === LAST && plan?.carry) { p = plan.carry.p; tilt = plan.carry.tilt; }
  return { x: S[id].x + p[0], y: p[1], z: S[id].z + p[2], tilt };
}
// 이송 전후 위치: 컨베이어 공정은 끝 쪽에서 나가고 시작 쪽으로 들어온다
// 공정 간 이송 컨베이어 구간 (스테이션 기준이 아닌 세계 좌표): 앞 공정 지그 끝 → 다음 공정 지그 시작, 높이는 두 지그 높이를 직선으로 잇는다
const EDGE = { hem: 1.3, convey: 0 };   // 지그(작업대) 반폭 — 해밍 프레스는 베드 반폭, 컨베이어 공정은 자기 컨베이어에 바로 연결
export function transferSegments() {
  return ASIS_LINE.slice(0, -1).map((from, i) => {
    const to = ASIS_LINE[i + 1], a = endPose(null, from, true), b = endPose(null, to, false);
    const ea = EDGE[S[from].kind] ?? 0.85, eb = EDGE[S[to].kind] ?? 0.85, y = (x) => a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    return { from, to, a, b, x0: a.x + ea, x1: b.x - eb, y0: y(a.x + ea), y1: y(b.x - eb), z: a.z };
  });
}
function endPose(m, id, out) {
  if (S[id].kind === 'convey') return { x: S[id].x + (out ? S[id].w / 2 - 0.9 : -S[id].w / 2 + 0.9), y: CONVEYOR_Y, z: S[id].z, tilt: 0 };
  const c = tableOf(id); return { x: S[id].x + c[0], y: c[1], z: S[id].z + c[2], tilt: 0 };
}
export function productPose(m, p, t, plans = {}) {
  if (p.at === 'XFER') {
    const x = m.xfers.find((v) => v.pid === p.id); if (!x) return null;
    const k = ease(clamp01((t - x.t0) / Math.max(1, x.t1 - x.t0))), a = endPose(m, x.from, true), b = endPose(m, x.to, false);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, tilt: 0 };   // 컨베이어 위로 미끄러짐 (들어 올리지 않음)
  }
  return S[p.at] ? stationPose(m, p.at, t, plans[p.at]) : null;
}
// 제품 표시 상태: 단계 · 보이는 부품 · 용접 · 실링 · 헴 접힘
const STAGES = ['LOCATED', 'WELDED', 'WELDED', 'SEALED', 'HEMMED', 'INSPECTED', 'INSPECTED', 'INSPECTED'];
export function productLook(m, p, t, plans = {}) {
  const here = p.at === 'XFER' ? null : p.at, s = here ? m.st[here] : null, plan = here ? plans[here] : null;
  const u = s ? workU(s, t) : null;
  const passed = p.passed;
  const stage = passed >= 0 ? STAGES[passed] : 'KITTED';
  const li = (k) => LI(k);
  // 외판은 외판 투입 공정(L40)에서 작업자가 놓은 뒤부터 보임
  const outerIdx = ASIS_LINE.findIndex((id) => S[id].takes.includes('OUTER'));
  const outerOn = passed >= outerIdx || (here && LI(here) === outerIdx && (u == null ? s.state !== 'WAIT_MAT' : u >= 0.3));
  let mask = null;
  if (!outerOn) {
    const first = here === ASIS_LINE[0] && passed < 0;
    mask = { OUTER: false, INNER: !first || (u ?? 0) >= 0.32, REIN: !first || (u ?? 0) >= 0.62, SUB: !first || (u ?? 0) >= 0.62, RAIL: !first || (u ?? 0) >= 0.62 };
  }
  const weldIdx = ASIS_LINE.findIndex((id) => S[id].kind === 'weld');
  const welds = passed >= weldIdx ? 'all' : here && li(here) === weldIdx && plan?.welds ? plan.welds : 'none';
  const sealIdx = ASIS_LINE.filter((id) => S[id].kind === 'seal').map(LI);
  let bead = 'none';
  if (passed >= sealIdx[sealIdx.length - 1]) bead = 'all';
  else if (here && sealIdx.includes(li(here)) && plan?.bead) bead = plan.bead;
  else if (passed >= sealIdx[0]) bead = { R: { per: 0, inner: 1 }, L: { per: 0, inner: 1 } };
  const hemIdx = ASIS_LINE.findIndex((id) => S[id].kind === 'hem');
  const fold = passed >= hemIdx ? 1 : here && li(here) === hemIdx ? plan?.fold ?? 0 : 0;
  return { stage, mask, welds, bead, fold };
}

// ── 작업자 ─────────────────
// { x, z, heading, walking, carry: null | 'panel' | 'box' } (세계 좌표)
const W = (id, l) => [S[id].x + l[0], S[id].z + l[1]];
function walk(a, b, k) { return { p: lerp(a, b, ease(k)), dir: Math.atan2(b[0] - a[0], b[1] - a[1]) }; }
export function operatorPose(m, op, t) {
  const s = m.st[op.station], u = workU(s, t);
  const home = W(op.station, op.home), c = tableOf(op.station), face = Math.atan2(S[op.station].x + c[0] - home[0], S[op.station].z + c[2] - home[1]);
  const at = (p, heading, extra = {}) => ({ x: p[0], z: p[1], heading, walking: false, carry: null, work: false, ...extra });
  if (u == null) return at(home, face);
  if (op.sway) return at([home[0] + op.sway * Math.sin(u * Math.PI * 4), home[1]], face, { work: true });
  const legs = [];
  if (op.station === ASIS_FEEDER && s.done > 0) {   // 서브 조립: 앞 사이클 완성 세트를 대차로 → 박스 → 작업대
    const f = W(op.station, op.fetch), cart = [SUB_CART.x - 0.75, SUB_CART.z], K2 = SUB_STEPS;
    legs.push([0, K2.carry, home, cart, 'box'], [K2.carry, K2.drop, cart, cart, 'pick'], [K2.drop, K2.toBin, cart, f, null], [K2.toBin, K2.pick, f, f, 'pick'], [K2.pick, K2.place, f, home, 'box']);
  } else if (op.fetch) {
    const f = W(op.station, op.fetch);
    legs.push([0, 0.12, home, f, null], [0.12, 0.18, f, f, 'pick'], [0.18, 0.3, f, home, op.station === ASIS_FEEDER ? 'box' : 'panel']);
  }
  if (op.fetch2) { const f2 = W(op.station, op.fetch2); legs.push([0.38, 0.48, home, f2, null], [0.48, 0.6, f2, home, 'box']); }
  for (const [a, b, p, q, carry] of legs) {
    if (u >= a && u < b) {
      if (carry === 'pick') return at(p, Math.atan2(p[0] - home[0], p[1] - home[1]), { carry: null, work: true });
      const w = walk(p, q, (u - a) / (b - a));
      return { x: w.p[0], z: w.p[1], heading: w.dir, walking: true, carry, work: false, phase: (u - a) * 40, toHome: q === home };   // toHome: 작업대로 돌아오는 중
    }
  }
  return at(home, face, { work: true });
}
export const OPERATORS = ASIS_OPERATORS;

// ── 지게차 ─────────────────
function along(pts, k) {   // 폴리라인 위 위치·진행 방향
  const L = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
  let d = clamp01(k) * L;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d <= l || i === pts.length - 1) { const q = l ? Math.min(1, d / l) : 0; return { p: [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q], heading: Math.atan2(b[0] - a[0], b[1] - a[1]) }; }
    d -= l;
  }
  return { p: pts[pts.length - 1], heading: 0 };
}
export function supplyRoute(key) {
  const F = ASIS_FORKLIFTS.supply, r = ASIS_RACKS[key], south = r.z > 0, laneZ = south ? ASIS_FORKLIFTS.ship.laneZ - 1 : F.laneZ;
  return [F.home, [F.home[0], laneZ], [r.x, laneZ], [r.x, r.z + (south ? 1.6 : -1.6)]];
}
export function shipRoute(m) {
  const F = ASIS_FORKLIFTS.ship, s = S[ASIS_PALLET.station], zEnd = s.z + ASIS_PALLET.slotZ0 + (m.pallet.cap - 1) * ASIS_PALLET.pitch + 1.8;
  return [F.home, [s.x, F.laneZ], [s.x, zEnd]];
}
// 0~0.42 갈 때 · 0.42~0.58 내림·올림 · 0.58~1 돌아옴. loaded: 공급 = 갈 때 실음, 출하 = 돌아올 때 실음
function trip(route, tr, t, loadedGo) {
  const home = route[0];
  if (!tr) return { x: home[0], z: home[1], heading: Math.atan2(route[1][0] - home[0], route[1][1] - home[1]), loaded: false, u: null };
  const u = clamp01((t - tr.t0) / Math.max(1, tr.t1 - tr.t0));
  if (u < 0.42) { const a = along(route, u / 0.42); return { x: a.p[0], z: a.p[1], heading: a.heading, loaded: loadedGo, u }; }
  if (u < 0.58) { const a = along(route, 1); return { x: a.p[0], z: a.p[1], heading: a.heading, loaded: loadedGo ? u < 0.5 : u >= 0.5, u }; }
  const back = [...route].reverse(), a = along(back, (u - 0.58) / 0.42);   // 돌아갈 때는 후진 (현장 앞에서 제자리 회전하지 않음)
  return { x: a.p[0], z: a.p[1], heading: a.heading + Math.PI, loaded: !loadedGo, u };
}
export function forkliftPoses(m, t) {
  const sup = m.supply.trip;
  return {
    supply: trip(sup ? supplyRoute(sup.rack) : supplyRoute('INNER'), sup, t, true),
    ship: trip(shipRoute(m), m.pallet.trip, t, false),
  };
}

// 모든 스테이션 계획 (한 프레임 한 번)
export function planAll(m, t) {
  const out = {};
  for (const id of [ASIS_FEEDER, ...ASIS_LINE]) out[id] = planStation(m, id, t);
  return out;
}
export { SUB_CART };
