// 6축 로봇 기구학 — 정기구학(FK)·해석적 역기구학(IK). DOM·three.js 없음 (docs/04 4절).
// 관절 계층 (기존 arm6 모델 수치, config/cells.js ARM): 베이스 → J1(y) → 어깨 → J2(x) → 상완 L1 → J3(x) → 전완 L2
//   → 손목 중심: J4(x) · J5(z) · J6(y) 세 축이 한 점에서 직교 (구면 손목) → 플랜지 → 툴 끝 TCP
// 좌표: 로봇 루트(받침대 위) 기준, three.js 축(x, y 위, z). 회전 행렬은 3×3 행 우선 배열.
import { ARM } from '../config/cells.js';

const D = Math.PI / 180;
// 관절 가동 범위 (기존 모델의 J1~J6 범위)
export const LIMITS = [[-180 * D, 180 * D], [-90 * D, 150 * D], [-60 * D, 170 * D], [-120 * D, 120 * D], [-120 * D, 120 * D], [-360 * D, 360 * D]];

// ── 3×3 행렬 ─────────────────
const Rx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [[1, 0, 0], [0, c, -s], [0, s, c]]; };
const Ry = (a) => { const c = Math.cos(a), s = Math.sin(a); return [[c, 0, s], [0, 1, 0], [-s, 0, c]]; };
const Rz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [[c, -s, 0], [s, c, 0], [0, 0, 1]]; };
export const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
export const apply = (A, v) => [0, 1, 2].map((i) => A[i][0] * v[0] + A[i][1] * v[1] + A[i][2] * v[2]);
const T = (A) => [0, 1, 2].map((i) => [A[0][i], A[1][i], A[2][i]]);
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// 툴 자세: 툴 축(로컬 +Y)이 axis를 향하고, 로컬 +Z가 hint 쪽으로 (열 = 로컬 x·y·z)
export function frameFromAxis(axis, hint = [0, 0, 1]) {
  const y = norm(axis);
  let z = sub(hint, y.map((v) => v * dot(hint, y)));
  if (Math.hypot(...z) < 1e-6) z = Math.abs(y[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1], z = norm(sub(z, y.map((v) => v * dot(z, y))));
  z = norm(z);
  const x = cross(y, z);
  return [[x[0], y[0], z[0]], [x[1], y[1], z[1]], [x[2], y[2], z[2]]];
}

// 로봇 치수 (배율 s, 툴 TCP 오프셋 tool = [0, ty, tz] 플랜지 면 기준)
export function armGeom(scale, tool = [0, 0, 0]) {
  const s = scale;
  return { H0: (ARM.base + ARM.shoulder) * s, L1: ARM.upper * s, L2: ARM.fore * s, fl: ARM.flange * s, tip: ARM.tip * s, tool };
}

export function fk(g, q) {
  const [j1, j2, j3, j4, j5, j6] = q;
  const R1 = Ry(j1), R2 = mul(R1, Rx(j2)), R3 = mul(R2, Rx(j3));
  const pEl = add([0, g.H0, 0], apply(R2, [0, g.L1, 0]));
  const pW = add(pEl, apply(R3, [0, g.L2, 0]));
  const R4 = mul(R3, mul(Rx(j4), Rz(j5)));
  const R6 = mul(R4, Ry(j6));
  const p = add(pW, apply(R6, [g.tool[0], g.fl + g.tip + g.tool[1], g.tool[2]]));
  return { p, R: R6, wrist: pW, elbow: pEl };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const within = (q) => q.every((v, i) => v >= LIMITS[i][0] - 1e-9 && v <= LIMITS[i][1] + 1e-9);

// 해석적 IK: 목표 TCP 위치 p, 자세 R → 관절값. prev(직전 관절값)에 가장 가까운 해를 고른다 (경로 중간에 해가 바뀌어 튀지 않게)
export function ik(g, p, R, prev = null) {
  const W = sub(p, apply(R, [g.tool[0], g.fl + g.tip + g.tool[1], g.tool[2]]));
  const sols = [];
  for (const back of [false, true]) {
    let j1 = Math.atan2(W[0], W[2]), rho = Math.hypot(W[0], W[2]);
    if (back) { j1 = wrap(j1 + Math.PI); rho = -rho; }
    const h = W[1] - g.H0;
    let Dd = (rho * rho + h * h - g.L1 * g.L1 - g.L2 * g.L2) / (2 * g.L1 * g.L2);
    const reach = Math.abs(Dd) <= 1;
    Dd = Math.max(-1, Math.min(1, Dd));
    for (const sgn of [1, -1]) {
      const b = sgn * Math.acos(Dd);
      const a = Math.atan2(rho, h) - Math.atan2(g.L2 * Math.sin(b), g.L1 + g.L2 * Math.cos(b));
      const R03 = mul(Ry(j1), Rx(a + b));
      const M = mul(T(R03), R);
      // M = Rx(j4)·Rz(j5)·Ry(j6):  M01 = −sin j5,  M21 = sin j4 cos j5,  M11 = cos j4 cos j5,  M02 = cos j5 sin j6,  M00 = cos j5 cos j6
      const s5 = Math.max(-1, Math.min(1, -M[0][1]));
      for (const flip of [false, true]) {
        let j5 = Math.asin(s5), j4, j6;
        if (flip) j5 = Math.sign(j5 || 1) * Math.PI - j5;
        const c5 = Math.cos(j5);
        if (Math.abs(c5) < 1e-6) {   // 특이점: J4를 직전 값으로 고정
          j4 = prev ? prev[3] : 0;
          const Rr = mul(T(mul(Rx(j4), Rz(j5))), M);
          j6 = Math.atan2(Rr[0][2], Rr[0][0]);
        } else {
          j4 = Math.atan2(M[2][1] / c5, M[1][1] / c5);
          j6 = Math.atan2(M[0][2] / c5, M[0][0] / c5);
        }
        const q = [wrap(j1), wrap(a), wrap(b), wrap(j4), wrap(j5), j6];
        if (prev) for (const k of [0, 5]) {   // J1·J6: 직전 값에 가까운 같은 자세(±2π)로 — 한계 안일 때만
          while (q[k] - prev[k] > Math.PI && q[k] - 2 * Math.PI >= LIMITS[k][0]) q[k] -= 2 * Math.PI;
          while (q[k] - prev[k] < -Math.PI && q[k] + 2 * Math.PI <= LIMITS[k][1]) q[k] += 2 * Math.PI;
        }
        sols.push({ q, reach });
      }
    }
  }
  const ref = prev ?? [0, 0.35, 1.25, 0.95, 0, 0], wts = [1, 1, 1, 0.6, 0.6, 0.3];
  const cost = (q) => q.reduce((s, v, i) => s + wts[i] * Math.abs(v - ref[i]), 0);
  const ok = sols.filter((s) => s.reach && within(s.q)).sort((a, b) => cost(a.q) - cost(b.q));
  const best = ok[0] ?? sols.filter((s) => s.reach).sort((a, b) => cost(a.q) - cost(b.q))[0] ?? sols[0];
  const f = fk(g, best.q);
  const err = Math.hypot(...sub(f.p, p));
  return { q: best.q, ok: !!ok[0] && err < 1e-3, reach: best.reach, inLimits: within(best.q), err };
}
