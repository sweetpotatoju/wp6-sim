// C01~C06·C08·C09 로봇 동작 (P4·P5) — 실제 시뮬레이션을 0.2초 간격으로 샘플링해 모든 로봇 목표가
// IK로 도달 가능·관절 한계 안·위치 오차 < 1 mm인지, 관절 속도가 과도하지 않은지, 용접 통전 시 TCP가 용접점에 있는지 확인한다.
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { CELL_EQUIP } from '../config/cells.js';
import { planCell, MOTION_CELLS, robotGeom, homeQ, cellToRobot } from '../operations/motion-plan.js';
import { frameFromAxis, ik, fk } from '../equipment/kinematics.js';
import { frameOf } from '../config/layout.js';

const t = suite('로봇 동작 (C01~C06 · C08 · C09)');
// C08 재작업 4종(W1·S1·H1·M1)이 반드시 나오도록 결함 주입 (v4: 셀 안 확인에서 놓친 경미 결함 → C07 → QDE C08) + 셀 안 격리(W2 → QZ)
const inject = [['WO-0003', 'W1', { points: 1 }], ['WO-0005', 'S1', { measure: 80, zone: 'inner' }], ['WO-0007', 'H1', { measure: 0.3 }], ['WO-0009', 'M1', {}], ['WO-0011', 'W2', { detect: true }], ['WO-0018', 'H1', { measure: 0.3 }], ['WO-0020', 'M1', {}]]
  .map(([wo, code, o]) => ({ at: 0, type: 'FORCE_DEFECT', wo, code, escape: code !== 'W2', ...o }))
  // 셀 안 현장 보정 동작 (B-6): 셀 안 확인에서 반드시 발견 → 각 셀 보정 모션 + C06 원공정 복귀 재작업 모션
  .concat([['WO-0002', 'K1'], ['WO-0004', 'D1'], ['WO-0006', 'W1', { points: 2 }], ['WO-0008', 'S1', { measure: 120, zone: 'inner' }], ['WO-0010', 'S2'], ['WO-0012', 'M2'], ['WO-0014', 'M1']].map(([wo, code, o]) => ({ at: 0, type: 'FORCE_DEFECT', wo, code, detect: true, ...o })))
  .concat([{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0016', code: 'M2', escape: true }]);
// run: 시뮬레이션 hours시간을 0.2초 간격으로 샘플링 (hemEquip 'roller' 구성도 같은 검사)
function run(opts, hours) {
  const sim = createSim(opts), m = sim.model;
  const robots = MOTION_CELLS.flatMap((c) => CELL_EQUIP[c].robots.map((r) => ({ c, r, q: homeQ(), dock: frameOf(c).dock })));
  let samples = 0, fails = 0, failAt = '', maxVel = 0, velAt = '', fires = 0, fireErr = 0, carries = 0;
  const stepsSeen = new Set(), typesSeen = new Set();
  const DT = 200;
  for (let x = 0; x <= hours * 3600 * 1000; x += DT) {
    sim.advanceTo(x);
    const plans = Object.fromEntries(MOTION_CELLS.map((c) => [c, planCell(m, c, x)]));
    for (const R of robots) {
      const tg = plans[R.c].robots[R.r.id];
      if (!tg) continue;
      samples++;
      const op = m.cells[R.c].op; stepsSeen.add(op.steps[op.idx].id); stepsSeen.add(`${R.r.id}:${op.steps[op.idx].id}`);
      const p = m.products[m.amrs[m.cells[R.c].slot].productId ?? m.amrs[m.cells[R.c].slot].lastProductId]; typesSeen.add(`${R.c}:${p.type}`);
      const rel = cellToRobot(R.r, R.dock, tg.p);
      R.g = robotGeom(R.r, tg.toolKind ?? R.r.tool);   // 툴 교환 시 TCP 길이가 바뀜
      const s = ik(R.g, rel, frameFromAxis(cellToRobot(R.r, R.dock, tg.axis, false), cellToRobot(R.r, R.dock, tg.hint, false)), R.q);
      if (!s.ok) { fails++; failAt ||= `${R.r.id} ${op.steps[op.idx].id} ${p.type} (도달 ${s.reach} · 한계 ${s.inLimits} · 오차 ${(s.err * 1000).toFixed(1)}mm)`; continue; }
      // J6 (툴 플랜지 연속 회전)는 2π 차이가 같은 자세 → 2π로 나눈 나머지로 비교
      const dq = s.q.map((v, i) => { const d = Math.abs(v - R.q[i]); return i === 5 ? Math.min(d % (2 * Math.PI), 2 * Math.PI - (d % (2 * Math.PI))) : d; });
      const vel = Math.max(...dq) / (DT / 1000);
      if (vel > maxVel) { maxVel = vel; velAt = `${R.r.id} ${op.steps[op.idx].id}`; }
      R.q = s.q;
      if (tg.tool.fire) { fires++; const f = fk(R.g, s.q); fireErr = Math.max(fireErr, Math.hypot(f.p[0] - rel[0], f.p[1] - rel[1], f.p[2] - rel[2])); }
      if (tg.carry) carries++;
    }
  }
  return { samples, fails, failAt, maxVel, velAt, fires, fireErr, carries, stepsSeen, typesSeen };
}

const A = run({ seed: 4, overrides: { faults: { random: false }, inspection: { detect: 1 }, defects: { V1: { p: 0 }, U1: { p: 0 } }, lots: [{ type: 'HOOD', qty: 14 }, { type: 'DOOR', qty: 14 }] }, scenario: { inject } }, 2.2);
const { samples, fails, failAt, maxVel, velAt, fires, fireErr, carries, stepsSeen, typesSeen } = A;
t.check('모든 로봇 목표 IK 도달·관절 한계 안', fails === 0, `${samples}회 중 실패 ${fails}${failAt ? ` — 처음: ${failAt}` : ''}`);
t.check('관절 속도 ≤ 4 rad/s (튀는 자세 없음)', maxVel <= 4, `최대 ${maxVel.toFixed(2)} rad/s @ ${velAt}`);
t.check('용접 통전 중 TCP = 용접점 (< 1 mm)', fires > 0 && fireErr < 0.001, `통전 샘플 ${fires} · 최대 오차 ${(fireErr * 1000).toFixed(3)} mm`);
t.check('부품·제품 운반 동작 있음 (C01 적재 · C05 이재 · C06 힌지 · C08 격리 · C09 출하)', carries > 0, `${carries}회`);
const need = ['C01-2', 'C01-3', 'C02-2', 'C02-3', 'C03-4', 'C03-5', 'C04-3', 'C04-4', 'C04-5', 'C05-2', 'C05-3', 'C05-6', 'C05-7',
  'C06-2', 'C06-3', 'C06-4', 'C06-5', 'C08-R-W1', 'C08-R-S1', 'C08-R-H1', 'C08-R-M1', 'C09-2', 'C09-3'];   // v4: 격리는 C08이 아니라 QZ 리프트
t.check('동작 단계 모두 실행됨', need.every((s) => stepsSeen.has(s)), need.filter((s) => !stepsSeen.has(s)).join(','));
const fixNeed = ['C01-FIX-K1', 'C02-FIX-D1', 'C03-FIX-W1', 'C04-FIX-S1', 'C04-FIX-S2', 'C06-FIX-M2', 'C06-FIX-M1', 'C06-RT-M2'];
t.check('현장 보정·원공정 복귀 동작 실행 (IK·관절 한계·속도 검사 포함)', fixNeed.every((s) => stepsSeen.has(s)), fixNeed.filter((s) => !stepsSeen.has(s)).join(','));
t.check('후드·도어 모두 확인 (C01~C06 · C09)', MOTION_CELLS.filter((c) => c !== 'C08').every((c) => typesSeen.has(`${c}:HOOD`) && typesSeen.has(`${c}:DOOR`)), [...typesSeen].join(' '));

// 롤러 해밍 구성 (P6): 롤러 로봇 R05-2가 후드·도어 해밍 지그 둘레 2패스를 IK로 따라감
const B = run({ seed: 2, overrides: { faults: { random: false }, hemEquip: 'roller', lots: [{ type: 'HOOD', qty: 3 }, { type: 'DOOR', qty: 3 }] } }, 0.9);
t.check('롤러 해밍: R05-2 목표 IK 도달·관절 한계 안 · 관절 속도 ≤ 4 rad/s', B.fails === 0 && B.maxVel <= 4 && B.stepsSeen.has('R05-2:C05-5'), `${B.samples}회 · 실패 ${B.fails}${B.failAt ? ` ${B.failAt}` : ''} · 최대 ${B.maxVel.toFixed(2)} rad/s @ ${B.velAt}`);
t.check('롤러 해밍: 후드·도어 모두', B.typesSeen.has('C05:HOOD') && B.typesSeen.has('C05:DOOR'));
t.done();
