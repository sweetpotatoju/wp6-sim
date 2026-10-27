// 일시정지·배속 동기화 (지시서 15절) — 로봇 동작은 모델과 시각만의 함수:
// ① 진행 간격(배속·프레임)이 달라도 같은 시각이면 같은 로봇 목표 ② 셀 정지(SUSPENDED) 중에는 시간이 흘러도 그 자세 그대로
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { planCell, MOTION_CELLS } from '../operations/motion-plan.js';

const t = suite('일시정지·배속 동기화');
const opts = { seed: 6, overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 30 }] } };
const R6 = (k, v) => (v instanceof Set ? [...v].sort() : typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v);
const plan = (m, c, x) => JSON.stringify(planCell(m, c, x), R6);
const snap = (sim, x) => JSON.stringify(MOTION_CELLS.map((c) => planCell(sim.model, c, x)), (k, v) => (v instanceof Set ? [...v].sort() : typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));

// ① 진행 간격 무관: 1× 화면(16 ms) · 20× 화면(320 ms) · 한 번에
const times = [600000, 900500, 1203300, 1500017];
const a = createSim(opts), b = createSim(opts), c = createSim(opts);
let same = true, nonEmpty = 0;
for (const T of times) {
  for (let x = a.now; x < T; x += 16) a.advanceTo(x);
  a.advanceTo(T);
  for (let x = b.now; x < T; x += 320) b.advanceTo(x);
  b.advanceTo(T);
  c.advanceTo(T);
  const sa = snap(a, T);
  if (sa !== snap(b, T) || sa !== snap(c, T)) same = false;
  nonEmpty += MOTION_CELLS.filter((cc) => Object.keys(planCell(a.model, cc, T).robots).length).length;
}
t.check('같은 시각 → 같은 로봇 목표·툴 상태 (16 ms · 320 ms · 한 번에)', same && nonEmpty > 0, `동작 중인 셀 ${nonEmpty}개 비교`);

// ② 셀 정지 중 자세 고정 → 재개 후 이어서
const s = createSim(opts), m = s.model;
while (!(m.cells.C03.op && m.cells.C03.op.steps[m.cells.C03.op.idx]?.id === 'C03-5' && (s.now - m.cells.C03.op.stepT0) > 3000)) s.step(0.1);
const before = snap(s, s.now);
s.command({ code: 'CELL_STOP', target: 'C03' });
const p0 = plan(m, 'C03', s.now);
s.step(90);
t.check('C03 정지 90초 동안 로봇 목표 그대로', plan(m, 'C03', s.now) === p0);
s.command({ code: 'CELL_RESUME', target: 'C03' });
t.check('재개 직후 정지 직전과 같은 자세에서 이어감 (진행률 연속)', plan(m, 'C03', s.now) === p0 && before.length > 0);
s.step(1);
t.check('재개 후 다시 움직임', plan(m, 'C03', s.now) !== p0);
t.done();
