// 셀 작업 동작 계획 (P4: C01~C05) — 작업 단계(커널)와 시각 t에서 로봇별 TCP 목표·툴 상태·운반 부품을 계산한다. DOM 없음.
// 동작은 각 단계의 [시작, 끝] 시각 안에 키프레임으로 배분하므로, 공정 시간(커널)과 로봇 동작이 항상 일치하고
// 일시정지·정지(SUSPENDED) 중에는 그 자리에서 멈춘다 (docs/04 3·7절). 좌표는 셀 기준(lx, y, lz).
import { equipOf, PRODUCT_Y } from '../config/cells.js';
import { frameOf } from '../config/layout.js';
import { baseOf } from '../config/parallel.js';
import { TOOLS } from '../config/jigs.js';
import { armGeom, fk, frameFromAxis, apply } from '../equipment/kinematics.js';
import { recipeGeometry, alongPoly } from './recipe-geometry.js';

export const MOTION_CELLS = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C08', 'C09'];
// C08 결함 코드 → 재작업 툴 (툴 체인저)
export const REWORK_TOOL = { W1: 'spotgun', S1: 'nozzle', S2: 'nozzle', H1: 'hemroller', V1: 'hemroller', M1: 'nutrunner', QUARANTINE: 'vacuum' };
const DOWN = [0, -1, 0];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (k) => k * k * (3 - 2 * k);
const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const above = (p, h) => [p[0], p[1] + h, p[2]];
const nrm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

export const toolOffset = (tool) => [0, TOOLS[tool]?.tcp ?? 0.2, TOOLS[tool]?.tcpZ ?? 0];
// 로봇 베이스는 작업 방향(도킹한 AMR 쪽)으로 돌려 설치한다 → J1은 0° 근처에서 움직이고 ±180° 경계를 넘지 않는다
// face: AMR가 아닌 다른 곳에서 일하는 로봇(C05 롤러 해밍)은 그 작업 위치를 보고 설치
export const baseYaw = (r, dock) => { const d = r.face ?? dock; return Math.atan2(d.lx - r.lx, d.lz - r.lz); };
export const homeQ = () => [0, -0.15, 1.85, 0.9, 0, 0];   // 대기 자세: 팔을 접어 몸 쪽으로 (옆 로봇 작업 공간과 겹치지 않게)
export const robotGeom = (r, kind = r.tool) => armGeom(r.scale, toolOffset(kind));
const root = (r) => [r.lx, r.pedestal, r.lz];
// 셀 기준 벡터 ↔ 로봇 베이스 기준 벡터 (y축 회전)
const rotY = (v, a) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
export const cellToRobot = (r, dock, v, isPoint = true) => rotY(isPoint ? [v[0] - r.lx, v[1] - r.pedestal, v[2] - r.lz] : v, -baseYaw(r, dock));
export const robotToCell = (r, dock, v, isPoint = true) => { const w = rotY(v, baseYaw(r, dock)); return isPoint ? [w[0] + r.lx, w[1] + r.pedestal, w[2] + r.lz] : w; };

const homeCache = new Map();
export function homePose(cellId, r, kind = r.tool) {
  const k = `${cellId}/${r.id}/${kind}`;
  if (!homeCache.has(k)) {
    const dock = frameOf(cellId).dock, f = fk(robotGeom(r, kind), homeQ());
    homeCache.set(k, { p: robotToCell(r, dock, f.p), axis: robotToCell(r, dock, [f.R[0][1], f.R[1][1], f.R[2][1]], false), hint: robotToCell(r, dock, [f.R[0][2], f.R[1][2], f.R[2][2]], false) });
  }
  return homeCache.get(k);
}

// 키프레임: [{ u, p, axis?, hint? }] — 구간마다 부드럽게 보간. hint(툴 롤 방향)가 없으면 로봇 기본 자세의 롤(dh)을 써서
// 축 대칭 툴(노즐·진공)이 경로를 따라가며 J6를 계속 돌리거나 뒤집지 않게 한다
function track(u, keys, dh = [1, 0, 0], center = null) {
  const fill = (k) => ({ p: k.p, axis: k.axis ?? DOWN, hint: k.hint ?? dh });
  if (u <= keys[0].u) return fill(keys[0]);
  for (let i = 1; i < keys.length; i++) {
    if (u <= keys[i].u) {
      const a = keys[i - 1], b = keys[i], k = ease((u - a.u) / Math.max(1e-9, b.u - a.u));
      // arc: 로봇 베이스를 중심으로 각도·반경·높이를 보간 (직선이면 베이스 위를 지나며 J1이 급회전)
      const p = b.arc && center ? arcLerp(a.p, b.p, k, center) : lerp(a.p, b.p, k);
      return { p, axis: nrm(lerp(a.axis ?? DOWN, b.axis ?? DOWN, k)), hint: nrm(lerp(a.hint ?? dh, b.hint ?? dh, k)) };
    }
  }
  return fill(keys[keys.length - 1]);
}
const K = (u, p, axis = DOWN, hint = null) => ({ u, p, axis, hint });
const arc = (key) => ({ ...key, arc: true });
function arcLerp(a, b, k, c) {
  const pa = [a[0] - c[0], a[2] - c[2]], pb = [b[0] - c[0], b[2] - c[2]];
  // 각도는 로봇 베이스 방향(c[3]) 기준 (−π, π]로 재고 감지 않고 보간 → 로봇 등 뒤(J1 ±180°)를 지나가지 않는다
  const rel = (x) => { let v = x - (c[3] ?? 0); while (v > Math.PI) v -= 2 * Math.PI; while (v <= -Math.PI) v += 2 * Math.PI; return v; };
  const ta = rel(Math.atan2(pa[0], pa[1])) + (c[3] ?? 0), tb = rel(Math.atan2(pb[0], pb[1])) + (c[3] ?? 0);
  const d = tb - ta;
  if (Math.min(Math.hypot(...pa), Math.hypot(...pb)) < 0.6) return lerp(a, b, k);   // 베이스 축 가까이(접은 대기 자세)에서는 각도가 불안정 → 직선
  const th = ta + d * k, r = Math.hypot(...pa) + (Math.hypot(...pb) - Math.hypot(...pa)) * k;
  return [c[0] + r * Math.sin(th), a[1] + (b[1] - a[1]) * k, c[2] + r * Math.cos(th)];
}
const between = (u, a, b) => u >= a && u < b;

// 현재 단계와 진행률 (정지 중이면 정지한 시각의 진행률)
export function stepProgress(cell, t) {
  const op = cell?.op;
  if (!op || op.idx < 0) return null;
  const s = op.steps[op.idx];
  if (s.minor || s.hold) {   // 순간 정지·셀 안 확인·현장 보정: 앞 단계(대기 단계가 아닌)가 끝난 자세 그대로 대기
    let i = op.idx - 1; while (i >= 0 && (op.steps[i].minor || op.steps[i].hold)) i--;
    return i >= 0 ? { id: op.steps[i].id, u: 1, op } : null;
  }
  if (op.remaining != null) return { id: s.id, u: op.uAt ?? 0, op };   // 정지 중: 정지한 순간의 진행률
  return { id: s.id, u: clamp01((t - op.stepT0) / Math.max(1, op.stepT1 - op.stepT0)), op };
}

export function planCell(m, cellId, t) {
  const cell = m.cells[cellId], f = frameOf(cellId), eq = equipOf(baseOf(cellId), m.cfg.hemEquip);   // 병렬 2호기: 위치는 자기 셀, 설비·동작은 1호기와 같음
  const out = { robots: {}, parts: null, product: null, welds: null, seal: null, clamps: null };
  const sp = stepProgress(cell, t);
  if (!sp || !MOTION_CELLS.includes(baseOf(cellId)) || !cell.slot) return out;
  const amr = m.amrs[cell.slot], p = m.products[amr.productId ?? amr.lastProductId];
  if (!p) return out;
  const G = recipeGeometry(p.type), dock = f.dock;
  const toCell = (v) => [dock.lx - v[0], PRODUCT_Y + v[1], dock.lz - v[2]];   // 제품은 AMR 위에서 셀 기준 180° 돌아 있음
  const order = cell.op.steps.map((s) => s.id), past = (id) => order.indexOf(sp.id) > order.indexOf(id);
  const { id, u } = sp;
  const fixCode = /-(?:FIX|RT)-(\w+)$/.exec(id)?.[1] ?? null;   // 셀 안 현장 보정 · 원공정 복귀 재작업 단계 (v4 후속, B-6)
  const pHash = [...p.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const R = Object.fromEntries(eq.robots.map((r) => [r.id, r]));
  const home = (rid) => homePose(cellId, R[rid]);
  const set = (rid, k, tool = {}, carry = null, toolKind = R[rid].tool) => { out.robots[rid] = { p: k.p, axis: k.axis ?? DOWN, hint: k.hint ?? homePose(cellId, R[rid], toolKind).hint, tool, carry, toolKind }; };
  const ctr = (rid) => [R[rid].lx, 0, R[rid].lz, baseYaw(R[rid], dock)];   // 호 보간 중심 + 베이스 방향
  const tr = (rid, uu, keys) => track(uu, keys, home(rid).hint, ctr(rid));
  const sideOf = (rid) => -Math.sign(R[rid].lx);   // 로봇이 맡는 제품 쪽 (제품 x 부호)
  const hintTo = (rid, q) => nrm([q[0] - R[rid].lx, 0, q[2] - R[rid].lz]);

  // 집어서 놓기 (진공·핑거 공통): pick → place, 집는 시각 g0, 놓는 시각 g1
  const pickPlace = (rid, pick, place, a = 0, b = 1, hp = 0.35) => {
    const s = (x) => a + (b - a) * x, H = home(rid);
    const keys = [K(s(0), H.p, H.axis, H.hint), arc(K(s(0.15), above(pick, hp))), K(s(0.27), pick), K(s(0.37), above(pick, hp + 0.05)), arc(K(s(0.62), above(place, hp))), K(s(0.75), place), K(s(0.85), above(place, hp - 0.05)), arc(K(s(1), H.p, H.axis, H.hint))];
    return { keys, g0: s(0.27), g1: s(0.76) };
  };

  switch (baseOf(cellId)) {
    case 'C01': {   // 공급·키팅: 카트에서 외판·내판·서브파트·보강재를 집어 변형지그에 적재
      const cart = eq.equip.find((e) => e.kind === 'panelRack'), part = eq.equip.find((e) => e.kind === 'partRack');
      const cartP = [cart.lx, cart.pick.y, cart.lz], partP = [part.lx, part.pick.y, part.lz];
      const parts = { OUTER: past('C01-2'), INNER: past('C01-3'), REIN: past('C01-3'), SUB: past('C01-3'), RAIL: past('C01-4') };
      out.clamps = past('C01-4') ? 0 : 1;
      for (const rid of Object.keys(R)) set(rid, home(rid));
      if (id === 'C01-2') {
        const pp = pickPlace('R01-1', cartP, toCell(G.grip.OUTER));
        set('R01-1', tr('R01-1', u, pp.keys), { vacuum: between(u, pp.g0, pp.g1) }, between(u, pp.g0, pp.g1) ? { part: 'OUTER', grip: G.grip.OUTER } : null);
        parts.OUTER = u >= pp.g1;
      } else if (id === 'C01-3') {
        const pi = pickPlace('R01-1', cartP, toCell(G.grip.INNER));
        set('R01-1', tr('R01-1', u, pi.keys), { vacuum: between(u, pi.g0, pi.g1) }, between(u, pi.g0, pi.g1) ? { part: 'INNER', grip: G.grip.INNER } : null);
        // 보강재·서브파트는 R01-2 쪽 절반에 (제품 x 부호를 로봇 쪽으로)
        const sd = sideOf('R01-2'), gR = [Math.abs(G.grip.REIN[0]) * sd, G.grip.REIN[1], G.grip.REIN[2]], gS = [Math.abs(G.grip.SUB[0]) * sd, G.grip.SUB[1], G.grip.SUB[2]];
        const pr = pickPlace('R01-2', partP, toCell(gR), 0, 0.5, 0.3), ps = pickPlace('R01-2', partP, toCell(gS), 0.5, 1, 0.3);
        const cur = u < 0.5 ? pr : ps, what = u < 0.5 ? 'REIN' : 'SUB';
        const hold = between(u, cur.g0, cur.g1);
        set('R01-2', tr('R01-2', u, cur.keys), { grip: hold ? 1 : 0 }, hold ? { part: what, grip: u < 0.5 ? gR : gS } : null);
        parts.INNER = u >= pi.g1; parts.REIN = u >= pr.g1; parts.SUB = u >= ps.g1;
      } else if (id === 'C01-4') { out.clamps = 1 - u; parts.RAIL = u >= 0.4; }
      else if (fixCode) {   // 현장 보정 K1: 서브파트 카트에서 다시 집어 제자리에 적재 (클램프 닫힌 채 — 가정)
        const sd = sideOf('R01-2'), gS = [Math.abs(G.grip.SUB[0]) * sd, G.grip.SUB[1], G.grip.SUB[2]], ps = pickPlace('R01-2', partP, toCell(gS), 0, 1, 0.3), hold = between(u, ps.g0, ps.g1);
        set('R01-2', tr('R01-2', u, ps.keys), { grip: hold ? 1 : 0 }, hold ? { part: 'SUB', grip: gS } : null);
        out.clamps = 0;
      }
      out.parts = parts;
      break;
    }
    case 'C02': {   // 안착·보정: 측정 헤드가 측정점을 돌고, 푸셔가 패널 가장자리를 밀어 맞춤
      for (const rid of Object.keys(R)) set(rid, home(rid));
      const meas = 'R02-2', push = 'R02-1', ms = sideOf(meas);
      const mpts = G.measure.map((q) => toCell([q[0] * ms, q[1], q[2]]));
      if (id === 'C02-2' || id === 'C02-4') {
        const pts = id === 'C02-2' ? mpts : [mpts[0], mpts[2]], H = home(meas);
        const keys = [K(0, H.p, H.axis, H.hint), ...pts.map((q, i) => K(0.15 + (0.7 * i) / Math.max(1, pts.length - 1), q)), K(1, H.p, H.axis, H.hint)];
        set(meas, tr(meas, u, keys), { scan: between(u, 0.15, 0.85) });
      }
      if (fixCode) {   // 현장 보정 D1: 재측정(측정 헤드)과 재보정(푸셔)을 함께
        const H = home(meas);
        set(meas, tr(meas, u, [K(0, H.p, H.axis, H.hint), ...mpts.map((q, i) => K(0.15 + (0.7 * i) / Math.max(1, mpts.length - 1), q)), K(1, H.p, H.axis, H.hint)]), { scan: between(u, 0.15, 0.85) });
      }
      if (id === 'C02-3' || fixCode) {
        const s = sideOf(push), e = toCell([G.pushEdge[0] * s, G.pushEdge[1], 0]), ax = nrm([-Math.sign(R[push].lx) * 1, 0, 0]);
        const out1 = [e[0] + Math.sign(R[push].lx) * 0.15, e[1], e[2]], inn = [e[0] - Math.sign(R[push].lx) * 0.012, e[1], e[2]], H = home(push);
        set(push, tr(push, u, [K(0, H.p, H.axis, H.hint), K(0.3, out1, ax), K(0.45, e, ax), K(0.6, inn, ax), K(0.7, inn, ax), K(0.8, out1, ax), K(1, H.p, H.axis, H.hint)]), { push: between(u, 0.45, 0.7) });
      }
      break;
    }
    case 'C03': {   // 가접·본용접: 용접점을 순서대로 — 접근 → 하강 → 가압·통전 → 상승
      const done = new Set();
      const mine = (rid, list, tag) => list.map((q, i) => ({ q: toCell(q), key: `${tag}${i}` })).filter((x) => Math.sign(x.q[0]) === Math.sign(R[rid].lx) || (x.q[0] === 0 && R[rid].lx < 0));
      for (const rid of Object.keys(R)) {
        const T = mine(rid, G.welds.tack, 'T'), M = mine(rid, G.welds.main, 'M'), H = home(rid);
        const all = [...T, ...M], first = all[0], last = all[all.length - 1];
        const hint = () => null;   // 롤은 기본 자세 방향 (스폿건 몸체가 로봇 쪽에 오도록)
        const seq = (pts, uu, start) => {   // 점마다 [이동 .35][하강 .15][가압·통전 .25][상승 .25]. start: 첫 점 전에 있던 점
          const n = pts.length, x = uu * n, i = Math.min(n - 1, Math.floor(x)), k = x - i, cur = pts[i], prev = i ? pts[i - 1] : start ?? cur;
          for (let j = 0; j < i; j++) done.add(pts[j].key);
          if (k > 0.72) done.add(cur.key);
          const kk = [K(0, above(prev.q, 0.12), DOWN, hint(prev.q)), K(0.35, above(cur.q, 0.12), DOWN, hint(cur.q)), K(0.5, cur.q, DOWN, hint(cur.q)), K(0.75, cur.q, DOWN, hint(cur.q)), K(1, above(cur.q, 0.12), DOWN, hint(cur.q))];
          return { k: tr(rid, k, kk), gun: k < 0.5 ? 0 : k < 0.55 ? (k - 0.5) / 0.05 : k < 0.7 ? 1 : k < 0.75 ? (0.75 - k) / 0.05 : 0, fire: between(k, 0.55, 0.7) };
        };
        if (id === 'C03-1') set(rid, H);
        else if (id === 'C03-2') set(rid, tr(rid, u, [K(0, H.p, H.axis, H.hint), K(1, above(first.q, 0.12), DOWN, hint(first.q))]));
        else if (id === 'C03-3') set(rid, tr(rid, u, [K(0, above(first.q, 0.12), DOWN, hint(first.q)), K(1, first.q, DOWN, hint(first.q))]), { gun: 0 });
        else if (id === 'C03-4') { const s = seq(T, u); set(rid, s.k, { gun: s.gun, fire: s.fire }); }
        else if (id === 'C03-5') { T.forEach((x) => done.add(x.key)); const s = seq(M, u, T[T.length - 1]); set(rid, s.k, { gun: s.gun, fire: s.fire }); }
        else if (id === 'C03-6') { all.forEach((x) => done.add(x.key)); set(rid, tr(rid, 0, [K(0, above(last.q, 0.12), DOWN, hint(last.q))])); }
        else if (fixCode) {   // 현장 보정 W1: 자기 쪽 본용접점 하나를 재타점 (마지막 점 위에서 출발해 돌아옴 — 다음 단계와 자세 연속)
          all.forEach((x) => done.add(x.key));
          const q = M[pHash % M.length].q;
          set(rid, tr(rid, u, [K(0, above(last.q, 0.12), DOWN, hint(last.q)), K(0.3, above(q, 0.12), DOWN, hint(q)), K(0.42, q, DOWN, hint(q)), K(0.7, q, DOWN, hint(q)), K(0.82, above(q, 0.12), DOWN, hint(q)), K(1, above(last.q, 0.12), DOWN, hint(last.q))]),
            { gun: between(u, 0.42, 0.7) ? 1 : 0, fire: between(u, 0.48, 0.64) });
        }
        else { all.forEach((x) => done.add(x.key)); set(rid, tr(rid, u, [K(0, above(last.q, 0.12), DOWN, hint(last.q)), K(1, H.p, H.axis, H.hint)])); }
      }
      out.welds = done;
      break;
    }
    case 'C04': {   // 실링: 노즐 2대가 둘레를 반씩(반대 끝에서 출발) → 내부 줄 → 비드 따라 검사
      out.seal = {};
      for (const rid of Object.keys(R)) {
        const s = sideOf(rid), path = G.seal(s), rev = R[rid].lx > 0;
        const per = (rev ? [...path.perimeter].reverse() : path.perimeter).map(toCell), inn = path.inner.map(toCell), H = home(rid);
        const at = (pts, k, h = 0.02) => above(alongPoly(pts, k), h);
        const dir = (pts, k) => nrm([...[0, 1, 2].map((i) => alongPoly(pts, Math.min(1, k + 0.02))[i] - alongPoly(pts, Math.max(0, k - 0.02))[i])]);
        const sideKey = s > 0 ? 'R' : 'L';
        let perDone = past('C04-3') ? 1 : 0, innDone = past('C04-4') ? 1 : 0;
        if (id === 'C04-1') set(rid, H);
        else if (id === 'C04-2') set(rid, tr(rid, u, [K(0, H.p, H.axis, H.hint), K(1, at(per, 0, 0.1))]));
        else if (id === 'C04-3') { set(rid, { p: at(per, u), axis: DOWN }, { dispense: true }); perDone = u; }
        else if (id === 'C04-4') {
          const k = clamp01((u - 0.15) / 0.75);
          set(rid, u < 0.15 ? tr(rid, u, [K(0, at(per, 1)), K(0.15, at(inn, 0))]) : u < 0.9 ? { p: at(inn, k), axis: DOWN } : tr(rid, u, [K(0.9, at(inn, 1)), K(1, at(inn, 1, 0.12))]), { dispense: between(u, 0.15, 0.9) });
          innDone = k;
        } else if (id === 'C04-5') set(rid, { p: at(per, u, 0.12), axis: DOWN }, { scan: true });
        else if (fixCode) {   // 현장 보정 S1(재도포)·S2(닦아 내기): 둘레 일부(30~50%)를 다시 따라감 — 끝 자세는 비드 검사 끝(다음 단계와 연속)
          const a = 0.3 + 0.2 * clamp01((u - 0.25) / 0.5);
          set(rid, u < 0.25 ? tr(rid, u, [K(0, at(per, 1, 0.12)), K(0.25, at(per, 0.3))]) : u < 0.75 ? { p: at(per, a), axis: DOWN } : tr(rid, u, [K(0.75, at(per, 0.5)), K(0.85, at(per, 0.5, 0.12)), K(1, at(per, 1, 0.12))]), { dispense: fixCode === 'S1' && between(u, 0.25, 0.75) });
        }
        else set(rid, tr(rid, u, [K(0, at(per, 1, 0.12)), K(1, H.p, H.axis, H.hint)]));
        // 비드 진행 (제품 기준 경로 순서 그대로: 정방향 = 앞 가운데 → 끝 → 뒤 가운데)
        out.seal[sideKey] = { per: perDone, inner: innDone, reversed: rev };
      }
      break;
    }
    case 'C05': {   // 해밍 전후 이재 (D-Q1): 지그 → 해밍 지그 → (프레스) → 해밍 지그 → 지그
      const rid = 'R05-1', H = home(rid), hj = eq.equip.find((e) => e.hemJig).hemJig;
      const g = G.grip.PRODUCT, jigG = toCell(g), hemG = [hj.lx - g[0], hj.y + g[1], hj.lz - g[2]];
      let mode = 'jig', tool = {}, k = H;
      const vac = (on) => ({ vacuum: on });
      if (id === 'C05-2') { k = tr(rid, u, [K(0, H.p, H.axis, H.hint), K(0.3, above(jigG, 0.35)), K(0.5, jigG), K(0.6, jigG), K(0.85, above(jigG, 0.4)), K(1, above(jigG, 0.4))]); mode = u < 0.55 ? 'jig' : 'robot'; tool = vac(u >= 0.55); }
      else if (id === 'C05-3') { k = tr(rid, u, [K(0, above(jigG, 0.4)), K(0.55, above(hemG, 0.4)), K(0.8, hemG), K(0.88, hemG), K(1, above(hemG, 0.25))]); mode = u < 0.85 ? 'robot' : 'hemjig'; tool = vac(u < 0.85); }
      else if (id === 'C05-4') { k = tr(rid, u, [K(0, above(hemG, 0.25)), K(1, H.p, H.axis, H.hint)]); mode = 'hemjig'; }
      else if (id === 'C05-5') {
        mode = 'hemjig';
        if (R['R05-2']) {   // 롤러 해밍: 접근 → 예비 패스(조금 높게) → 최종 패스 → 복귀. R05-1은 대기
          const r2 = 'R05-2', H2 = home(r2), toHem = (v) => [hj.lx - v[0], hj.y + v[1], hj.lz - v[2]];
          const loop = G.hemLoop.map(toHem), pre = loop.map((q) => above(q, 0.012)), ph = rollerPhase(u);
          let k2;
          if (u < ROLL.a) k2 = tr(r2, u, [K(0, H2.p, H2.axis, H2.hint), arc(K(ROLL.a * 0.75, above(pre[0], 0.15))), K(ROLL.a, pre[0])]);
          else if (u < ROLL.p1) k2 = { p: alongPoly(pre, ph.k1), axis: DOWN };
          else if (u < ROLL.d) k2 = tr(r2, u, [K(ROLL.p1, pre[0]), K(ROLL.d, loop[0])]);
          else if (u < ROLL.p2) k2 = { p: alongPoly(loop, ph.k2), axis: DOWN };
          else k2 = tr(r2, u, [K(ROLL.p2, loop[0]), K(ROLL.p2 + 0.04, above(loop[0], 0.15)), arc(K(1, H2.p, H2.axis, H2.hint))]);
          const rolling = between(u, ROLL.a, ROLL.p1) || between(u, ROLL.d, ROLL.p2);
          set(r2, k2, { roll: rolling ? u * 160 : 0 });
          out.hemRoll = ph;
        }
      }
      else if (id === 'C05-6') { k = tr(rid, u, [K(0, H.p, H.axis, H.hint), K(0.35, above(hemG, 0.3)), K(0.5, hemG), K(0.6, hemG), K(1, above(hemG, 0.4))]); mode = u < 0.55 ? 'hemjig' : 'robot'; tool = vac(u >= 0.55); }
      else if (id === 'C05-7') { k = tr(rid, u, [K(0, above(hemG, 0.4)), K(0.45, above(jigG, 0.4)), K(0.7, jigG), K(0.78, jigG), K(0.88, above(jigG, 0.3)), K(1, H.p, H.axis, H.hint)]); mode = u < 0.75 ? 'robot' : 'jig'; tool = vac(u < 0.75); }
      set(rid, k, tool, mode === 'robot' ? { part: 'PRODUCT', grip: g } : null);
      if (R['R05-2'] && !out.robots['R05-2']) set('R05-2', home('R05-2'));
      out.product = { mode, robot: rid };
      out.clamps = ['C05-2', 'C05-3', 'C05-4', 'C05-5', 'C05-6'].includes(id) || (id === 'C05-7' && u < 0.8) ? (id === 'C05-2' ? Math.min(1, u / 0.3) : 1) : 0;
      break;
    }
    case 'C06': {   // 정밀 장착: 그리퍼로 힌지 L·R 장착 → 툴 교환 → 너트러너로 볼트 체결 → 툴 복귀
      const rid = 'R06-1', r = R[rid], rack = eq.equip.find((e) => e.kind === 'partRack'), stand = eq.equip.find((e) => e.kind === 'toolStand');
      const rackP = [rack.lx, rack.pick.y, rack.lz], standP = [stand.lx, stand.toolY, stand.lz];
      const Hf = homePose(cellId, r, 'finger'), Hn = homePose(cellId, r, 'nutrunner'), center = ctr(rid);
      const hinges = { L: past('C06-2'), R: past('C06-2') };
      const swap = (uu, from, to) => {   // 툴 체인저: 홈 → 거치대 위 → 거치대(.5에서 교환, 플랜지 고정) → 거치대 위 → 홈
        const H0 = from === 'finger' ? Hf : Hn, H1 = to === 'finger' ? Hf : Hn, kind = uu < 0.5 ? from : to;
        const sN = swapTcp(standP, H0.hint, from, to);
        const k = track(uu, [K(0, H0.p, H0.axis, H0.hint), arc(K(0.3, above(standP, 0.3), DOWN, H0.hint)), K(0.45, standP, DOWN, H0.hint), K(0.5, standP, DOWN, H0.hint),
          K(0.5 + SW, sN, DOWN, H0.hint), K(0.55, sN, DOWN, H0.hint), K(0.7, above(sN, 0.3)), arc(K(1, H1.p, H1.axis, H1.hint))], homePose(cellId, r, kind).hint, center);
        return { k, kind };
      };
      if (id === 'C06-1') set(rid, Hf, {}, null, 'finger');
      else if (id === 'C06-2') {
        const half = u < 0.5 ? 'L' : 'R', h = G.hinges[half];
        const pp = pickPlace(rid, rackP, toCell(h.grip), half === 'L' ? 0 : 0.5, half === 'L' ? 0.5 : 1, 0.18);   // 먼 쪽 힌지 도달 때문에 접근 높이를 낮춤
        const hold = between(u, pp.g0, pp.g1);
        set(rid, tr(rid, u, pp.keys), { grip: hold ? 1 : 0 }, hold ? { part: `HINGE_${half}`, grip: h.grip } : null, 'finger');
        hinges.L = half === 'R' || u >= pp.g1; hinges.R = half === 'R' && u >= pp.g1;
      } else if (id === 'C06-3') { const sw = swap(u, 'finger', 'nutrunner'); set(rid, sw.k, {}, null, sw.kind); }
      else if (id === 'C06-4') {
        const bolts = [...G.bolts('L'), ...G.bolts('R')].map(toCell), n = bolts.length, x = u * n, i = Math.min(n - 1, Math.floor(x)), k = x - i;
        const cur = bolts[i], prev = i ? bolts[i - 1] : cur;
        const kk = i === 0 && k < 0.35
          ? track(k / 0.35, [K(0, Hn.p, Hn.axis, Hn.hint), arc(K(1, above(cur, 0.1)))], Hn.hint, center)
          : track(k, [K(0, above(prev, 0.1)), K(0.35, above(cur, 0.1)), K(0.5, cur), K(0.85, cur), K(1, above(cur, 0.1))], Hn.hint);
        set(rid, kk, { spin: between(k, 0.5, 0.85) ? (k - 0.5) * 60 : 0 }, null, 'nutrunner');
      } else if (id === 'C06-5') { const sw = swap(u, 'nutrunner', 'finger'); set(rid, sw.k, {}, null, sw.kind); }
      else if (fixCode) {   // 현장 보정·원공정 복귀: M2 힌지 재장착(그리퍼로 힌지를 잡아 위치 맞춤) · M1 재체결(볼트 위치 — 툴 교환 생략, 가정)
        const side = pHash % 2 ? 'R' : 'L', q = fixCode === 'M2' ? toCell(G.hinges[side].grip) : toCell(G.bolts(side)[0]);
        set(rid, track(u, [K(0, Hf.p, Hf.axis, Hf.hint), arc(K(0.32, above(q, 0.18))), K(0.45, q), K(0.72, q), K(0.85, above(q, 0.18)), arc(K(1, Hf.p, Hf.axis, Hf.hint))], Hf.hint, center), { grip: between(u, 0.45, 0.72) ? 1 : 0 }, null, 'finger');
      }
      out.hinges = hinges;
      break;
    }
    case 'C08': {   // 재작업: 결함 코드별 툴로 교환 → 해당 부위 보수 → 기본 툴로 복귀. 최종 불량은 격리 대차로
      const rid = 'R08-1', r = R[rid], sd = sideOf(rid), stand = eq.equip.find((e) => e.kind === 'toolStand'), cart = eq.equip.find((e) => e.kind === 'quarantineRack');
      const standP = [stand.lx, stand.toolY, stand.lz], def = r.tool, Hd = homePose(cellId, r, def), center = ctr(rid);
      const hash = [...p.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
      if (!id.startsWith('C08-R-') && id !== 'C08-X') { set(rid, Hd, {}, null, def); break; }
      const code = id === 'C08-X' ? 'QUARANTINE' : id.slice(6), kind = REWORK_TOOL[code] ?? def;
      // 툴 교환 1회 ≈ 4초 (커널 단계 시간에 포함) → 단계 진행률에서 교환 구간 f
      const f = Math.min(0.3, 4000 / Math.max(1, sp.op.stepT1 - sp.op.stepT0));
      const needSwap = kind !== def, a0 = needSwap ? f : 0, a1 = needSwap ? 1 - f : 1;   // 작업 구간
      const sIn0 = 0.7 * f, sOut0 = 1 - 0.7 * f;   // 교환 순간
      const kindAt = (uu) => (needSwap && (uu < sIn0 + SW / 2 || uu >= sOut0 + SW / 2) ? def : kind);
      const Hk = homePose(cellId, r, kind), sIn = swapTcp(standP, Hd.hint, def, kind);
      const w = (x) => a0 + (a1 - a0) * x, wu = (u - a0) / (a1 - a0);
      const keys = needSwap ? [K(0, Hd.p, Hd.axis, Hd.hint), arc(K(0.5 * f, above(standP, 0.25), DOWN, Hd.hint)), K(0.62 * f, standP, DOWN, Hd.hint), K(sIn0, standP, DOWN, Hd.hint), K(sIn0 + SW, sIn, DOWN, Hd.hint), K(0.85 * f, above(sIn, 0.25), DOWN, Hd.hint)] : [K(0, Hd.p, Hd.axis, Hd.hint)];
      let tool = {}, carry = null;
      if (code === 'W1') {   // 재용접: 로봇 쪽 본용접점 하나
        const pts = G.welds.main.filter((q) => Math.sign(q[0]) === sd), q = toCell(pts[hash % pts.length]);
        keys.push(arc(K(w(0.25), above(q, 0.12))), K(w(0.4), q), K(w(0.7), q), K(w(0.85), above(q, 0.12)));
        tool = { gun: between(wu, 0.4, 0.7) ? 1 : 0, fire: between(wu, 0.47, 0.62) };
      } else if (['S1', 'S2', 'H1', 'V1'].includes(code)) {   // 보수 실링·실러 닦기 / 헴 터치업·외관 연마: 로봇 쪽 가장자리 구간을 따라감
        const seal = code === 'S1' || code === 'S2', seg = (seal ? G.sealPatch(sd) : G.hemEdge(sd)).map(toCell), h = seal ? 0.02 : 0;
        keys.push(arc(K(w(0.2), above(seg[0], 0.12))), K(w(0.3), above(seg[0], h)), K(w(0.55), above(seg[1], h)), K(w(0.75), above(seg[0], h)), K(w(0.9), above(seg[0], 0.12)));
        tool = code === 'S1' ? { dispense: between(wu, 0.3, 0.75) } : seal ? {} : { roll: between(wu, 0.3, 0.75) ? wu * 40 : 0 };
      } else if (code === 'M1') {   // 재체결: 로봇 쪽 힌지 볼트
        const bolts = G.bolts(sd > 0 ? 'R' : 'L').map(toCell), q = bolts[hash % bolts.length];
        keys.push(arc(K(w(0.25), above(q, 0.1))), K(w(0.4), q), K(w(0.75), q), K(w(0.9), above(q, 0.1)));
        tool = { spin: between(wu, 0.4, 0.75) ? wu * 60 : 0 };
      } else {   // 격리: 진공 그리퍼로 제품을 들어 격리 대차에 내려놓음
        const g = G.grip.PRODUCT, jigG = toCell(g), cartG = [cart.lx - g[0], cart.pick.y + g[1], cart.lz - g[2]];
        keys.push(arc(K(w(0.2), above(jigG, 0.35))), K(w(0.32), jigG), K(w(0.4), above(jigG, 0.4)), arc(K(w(0.65), above(cartG, 0.4))), K(w(0.78), cartG), K(w(0.9), above(cartG, 0.3)));
        const hold = between(wu, 0.33, 0.79);
        tool = { vacuum: hold };
        if (hold) carry = { part: 'PRODUCT', grip: g };
        out.product = hold ? { mode: 'robot', robot: rid } : { mode: wu < 0.33 ? 'jig' : 'cell', at: [cart.lx, cart.pick.y, cart.lz] };
        out.clamps = wu < 0.15 ? Math.max(0, wu) / 0.15 : 1;
      }
      if (needSwap) { const sOut = swapTcp(sIn, Hk.hint, kind, def); keys.push(arc(K(1 - 0.85 * f, above(sIn, 0.25), DOWN, Hk.hint)), K(1 - 0.78 * f, sIn, DOWN, Hk.hint), K(sOut0, sIn, DOWN, Hk.hint), K(sOut0 + SW, sOut, DOWN, Hk.hint), K(1 - 0.5 * f, above(sOut, 0.25), DOWN, Hk.hint), arc(K(1, Hd.p, Hd.axis, Hd.hint))); }
      else keys.push(arc(K(1, Hd.p, Hd.axis, Hd.hint)));
      const kNow = kindAt(u);
      set(rid, track(u, keys, homePose(cellId, r, kNow).hint, center), tool, carry, kNow);
      out.rework = { code, kind };
      break;
    }
    case 'C09': {   // 양품·출하: 클램프 열림 → 진공 그리퍼로 제품을 들어 출하 랙 선반에 쌓음
      const rid = 'R09-1', H = home(rid), rack = eq.equip.find((e) => e.kind === 'shipRack');
      const slot = m.stats.shipped % rack.shelves.length, shelfY = rack.shelves[slot] + 0.03;
      const g = G.grip.PRODUCT, jigG = toCell(g), shelfG = [rack.lx - g[0], shelfY + g[1], rack.lz - g[2]];
      if (id === 'C09-1') { set(rid, H); out.clamps = 0; }
      else if (id === 'C09-2') { set(rid, tr(rid, u, [K(0, H.p, H.axis, H.hint), arc(K(1, above(jigG, 0.35)))])); out.clamps = u; }
      else {
        const k = tr(rid, u, [K(0, above(jigG, 0.35)), K(0.15, jigG), K(0.22, jigG), K(0.35, above(jigG, 0.45)), arc(K(0.62, above(shelfG, 0.3))), K(0.76, shelfG), K(0.82, shelfG), K(0.9, above(shelfG, 0.3)), arc(K(1, H.p, H.axis, H.hint))]);
        const hold = between(u, 0.2, 0.8);
        set(rid, k, { vacuum: hold }, hold ? { part: 'PRODUCT', grip: g } : null);
        out.product = hold ? { mode: 'robot', robot: rid } : { mode: u < 0.2 ? 'jig' : 'cell', at: [rack.lx, shelfY, rack.lz] };
        out.clamps = 1;
      }
      break;
    }
  }
  return out;
}

// C05 롤러 해밍 단계 진행률 u → 예비 패스 k1 · 최종 패스 k2 (0~1, 경로 위 위치). 플랜지 접힘(화면)도 같은 함수를 쓴다
const ROLL = { a: 0.12, p1: 0.52, d: 0.55, p2: 0.9 };
export function rollerPhase(u) {
  const k = (a, b) => ease(clamp01((u - a) / (b - a)));
  return { k1: k(ROLL.a, ROLL.p1), k2: k(ROLL.d, ROLL.p2) };
}

// 운반 중인 부품의 셀 기준 원점: TCP − (제품 기준 파지점을 셀 기준으로 돌린 벡터)
// JCS 갠트리 (로봇 없음): 교체 진행률 u에서 브리지 위치(lx)·리프터 높이(지그 바닥 y)와 어느 지그를 들고 있는지
// 단계: 하강 → 잡기 → 상승 → 옛 지그 종류 스택으로 → 내려놓기 → 새 지그 종류 스택으로 → 집기 → AMR 위로 → 내려놓기
export function planJcs(m, t, travel, stackTop) {
  const sw = m.jcs.swap;
  if (!sw) return null;
  const u = clamp01((t - sw.t0) / sw.ms), liftY = 2.0, onAmr = 1.08;
  const xs = { HOOD: travel, DOOR: -travel };
  const keys = [
    [0, 0, liftY], [0.1, 0, onAmr], [0.14, 0, onAmr], [0.22, 0, liftY], [0.36, xs[sw.from], liftY], [0.46, xs[sw.from], stackTop(sw.from, 1)], [0.5, xs[sw.from], stackTop(sw.from, 1)],
    [0.56, xs[sw.from], liftY], [0.7, xs[sw.to], liftY], [0.78, xs[sw.to], stackTop(sw.to, 0)], [0.82, xs[sw.to], stackTop(sw.to, 0)], [0.88, xs[sw.to], liftY], [0.96, 0, onAmr], [1, 0, onAmr],
  ];
  let i = 1; while (i < keys.length - 1 && u > keys[i][0]) i++;
  const a = keys[i - 1], b = keys[i], k = ease(clamp01((u - a[0]) / Math.max(1e-9, b[0] - a[0])));
  const holding = u >= 0.14 && u < 0.5 ? sw.from : u >= 0.82 && u < 0.96 ? sw.to : null;
  return { u, x: a[1] + (b[1] - a[1]) * k, y: a[2] + (b[2] - a[2]) * k, holding, from: sw.from, to: sw.to, amr: sw.amr,
    onAmr: u < 0.14 ? 'from' : u >= 0.96 ? 'to' : null, placedFrom: u >= 0.5, takenTo: u >= 0.82 };
}

// 툴 교환: 플랜지(손목) 자세는 그대로 두고 툴만 바뀐다 → 새 툴의 TCP = 옛 TCP + R·(새 오프셋 − 옛 오프셋)
export function swapTcp(p, hint, fromKind, toKind) {
  const R = frameFromAxis(DOWN, hint), a = toolOffset(fromKind), b = toolOffset(toKind);
  const d = apply(R, [b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  return [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
}
const SW = 0.0004;   // 교환 순간(진행률) — 이 사이에 TCP만 새 툴 끝으로 옮겨짐 (관절은 그대로)

export const carriedOrigin = (tcp, grip) => [tcp[0] + grip[0], tcp[1] - grip[1], tcp[2] + grip[2]];
