// 해석적 6축 IK — 정기구학으로 만든 자세를 IK가 되찾는지 (위치·자세 오차), 관절 한계, 연속성
import { suite } from './lib.mjs';
import { armGeom, fk, ik, LIMITS, frameFromAxis } from '../equipment/kinematics.js';
import { mulberryTest } from './lib-rand.mjs';

const t = suite('6축 IK');
const rand = mulberryTest(11);
for (const [scale, tool] of [[1, [0, 0.13, 0]], [1.15, [0, 0.4, 0.22]], [1.2, [0, 0.34, 0]]]) {
  const g = armGeom(scale, tool);
  let maxP = 0, maxR = 0, fail = 0, n = 0;
  for (let i = 0; i < 400; i++) {
    const q = LIMITS.map(([lo, hi], k) => lo * 0.8 + (hi - lo) * 0.8 * rand() + (k === 5 ? 0 : 0));
    q[0] = (rand() * 2 - 1) * Math.PI * 0.9; q[1] = -0.3 + rand() * 1.5; q[2] = 0.2 + rand() * 1.8; q[3] = (rand() * 2 - 1) * 1.8; q[4] = (rand() * 2 - 1) * 1.6; q[5] = (rand() * 2 - 1) * 3;
    const f = fk(g, q), s = ik(g, f.p, f.R, q.map((v) => v + 0.05));
    const f2 = fk(g, s.q);
    const dp = Math.hypot(f2.p[0] - f.p[0], f2.p[1] - f.p[1], f2.p[2] - f.p[2]);
    const dr = Math.max(...f.R.flat().map((v, k) => Math.abs(v - f2.R.flat()[k])));
    maxP = Math.max(maxP, dp); maxR = Math.max(maxR, dr); n++;
    if (dp > 1e-6 || dr > 1e-6) fail++;
  }
  t.check(`배율 ${scale} · 툴 [${tool}] — FK→IK→FK 400자세 일치`, fail === 0, `최대 위치 오차 ${(maxP * 1000).toFixed(4)} mm · 자세 ${maxR.toExponential(1)}`);
}
// 직전 해 연속성: 직선 경로를 따라가며 관절이 튀지 않음
const g = armGeom(1.15, [0, 0.4, 0.22]);
const R0 = frameFromAxis([0, -1, 0], [1, 0, 0]);
let prev = ik(g, [1.6, 1.3, 0.6], R0).q, jump = 0, okAll = true;   // 첫 해에서 출발
for (let k = 1; k <= 200; k++) {
  const p = [1.6 - 0.8 * (k / 200), 1.3, 0.6 - 1.2 * (k / 200)];
  const s = ik(g, p, frameFromAxis([0, -1, 0], [1, 0, 0]), prev);
  okAll &&= s.ok;
  jump = Math.max(jump, ...s.q.map((v, i) => Math.abs(v - prev[i])));
  prev = s.q;
}
t.check('직선 경로 200단계: 모두 도달·한계 안', okAll);
t.check('연속 단계 사이 관절 변화 < 0.2 rad (해가 튀지 않음)', jump < 0.2, `최대 ${jump.toFixed(3)} rad`);
t.check('도달 불가 목표는 ok=false', !ik(g, [6, 1, 0], frameFromAxis([0, -1, 0]), prev).ok);
t.done();
