// 생산 흐름 — WIP 상한, 객체 보존, 로트·변형지그 교체, 레시피별 시간, C05 이재 순서, 정지·재개·고장
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { runWithOperator } from '../scenarios/operator.js';   // v4: HOLD는 운영자 판정(가정 10분)으로만 풀림

const t = suite('생산 흐름');
const H = 3600 * 1000;

// 1) WIP 상한 · 객체 보존
{
  const sim = createSim({ seed: 21, overrides: { lots: [{ type: 'HOOD', qty: 150 }, { type: 'DOOR', qty: 150 }] } });
  const m = sim.model, cap = Math.min(m.cfg.wipCap, m.cfg.amr.count - m.cfg.amr.reserve);
  let maxWip = 0, conserved = true, oneProductPerAmr = true;
  for (let x = 60; x <= 6 * 3600; x += 60) {
    sim.advanceTo(x * 1000);
    const inproc = Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS');
    maxWip = Math.max(maxWip, inproc.length);
    const carried = Object.values(m.amrs).filter((a) => a.productId).length;
    if (carried !== inproc.length) conserved = false;
    const ids = Object.values(m.amrs).map((a) => a.productId).filter(Boolean);
    if (new Set(ids).size !== ids.length) oneProductPerAmr = false;
  }
  t.check(`WIP ≤ 상한 ${cap} (탑재형: min(wipCap, AMR − 예비))`, maxWip <= cap, `최대 ${maxWip}`);
  t.check('진행 중 작업지시 수 = 제품을 실은 AMR 수', conserved);
  t.check('AMR 1대에 제품 1대', oneProductPerAmr);
  t.check('AMR 12 · 메인지그 12 · 변형지그 16 보존', Object.keys(m.amrs).length === 12 && Object.keys(m.mainJigs).length === 12 && Object.keys(m.fixtures).length === 16);
  const mounted = Object.values(m.fixtures).filter((f) => f.mainJigId);
  t.check('메인지그마다 변형지그 1개', mounted.length === 12 && new Set(mounted.map((f) => f.mainJigId)).size === 12);
}
{
  // 후드 로트(IMG-5 첫 로트)에서 C03 용접이 병목 (docs/10 E4: 시연 값으로 C03 병목 유지)
  const sim = createSim({ seed: 22, overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 200 }] } });
  sim.advanceTo(4 * H);
  const k = sim.kpi();
  t.check('후드 생산 시 병목 C03 (가동률 최대)', Object.entries(k.cells).sort((a, b) => b[1].util - a[1].util)[0][0] === 'C03', `UPH ${k.uph.toFixed(1)} · ` + Object.entries(k.cells).map(([c, v]) => `${c}:${(v.util * 100).toFixed(0)}`).join(' '));
}

// 2) 로트 순서·변형지그 교체(JCS)·레시피별 작업 시간
{
  const sim = createSim({ seed: 1, scenario: SCENARIOS.normal });
  runWithOperator(sim, 3 * H);
  const m = sim.model, k = sim.kpi();
  t.check('IMG-5 로트: 후드 10 → 도어 8 모두 완료', k.lots.every((l) => l.state === 'DONE') && k.shippedBy.HOOD === 10 && k.shippedBy.DOOR === 8);
  const rel = m.log.filter((e) => e.type === 'WO_RELEASE').map((e) => e.lot);
  t.check('투입 순서가 로트 순서 (격리 보충분은 뒤에)', rel.slice(0, 18).join() === [...Array(10).fill('LOT-01'), ...Array(8).fill('LOT-02')].join(), rel.join());
  t.check('도어 로트 전 JCS 변형지그 교체 발생', k.swaps > 0 && m.log.some((e) => e.type === 'FIXTURE_SWAP'));
  t.check('투입된 AMR의 변형지그 = 제품 종류', m.log.filter((e) => e.type === 'WO_RELEASE').every((e) => e.fixture.startsWith(`FX-${e.product}-`)));
  const c03 = (type) => { const xs = m.log.filter((e) => e.type === 'OP_END' && e.cell === 'C03' && e.product === type).map((e) => e.ms); return xs.reduce((a, b) => a + b, 0) / xs.length; };
  t.check('레시피 전환: C03 용접 시간 후드(24점) > 도어(18점)', c03('HOOD') > c03('DOOR') + 5000, `${(c03('HOOD') / 1000).toFixed(1)}s / ${(c03('DOOR') / 1000).toFixed(1)}s`);
  // C05 이재 순서 (D-Q1)
  const tr = m.log.filter((e) => e.type === 'TRANSFER' && e.wo === 'WO-0001').map((e) => e.to.split(':')[0]);
  t.check('C05 이재: 그리퍼 → 해밍 지그 → 그리퍼 → 변형지그', tr.join() === 'gripper,hemjig,gripper,fixture', tr.join());
}

// 3) 정지·재개: 남은 시간 그대로 이어서 완료
{
  const sim = createSim({ seed: 1, overrides: { faults: { random: false } } });
  const m = sim.model, c = m.cells.C03;
  while (!(c.op && c.op.idx >= 4)) sim.step(0.5);
  const leftBefore = c.op.stepT1 - m.now, opId = c.op.id, idx = c.op.idx;
  t.check('CELL_STOP 실행', sim.command({ code: 'CELL_STOP', target: 'C03' }).ok && c.state === 'STOPPED');
  sim.step(120);
  t.check('정지 중 작업 단계 진행 없음', c.op.id === opId && c.op.idx === idx && c.op.ev == null);
  const tRes = m.now;
  t.check('CELL_RESUME 실행', sim.command({ code: 'CELL_RESUME', target: 'C03' }).ok && c.state === 'BUSY');
  t.check('재개 후 단계 종료 = 재개 시각 + 남은 시간', c.op.stepT1 === tRes + leftBefore, `${c.op.stepT1 - tRes} / ${leftBefore}`);
  t.check('이미 동작 중인 셀 재개는 거부', !sim.command({ code: 'CELL_RESUME', target: 'C03' }).ok);
  t.check('C10은 셀 명령 대상 아님', !sim.command({ code: 'CELL_STOP', target: 'C10' }).ok);
  // 속도 50%: 남은 시간 2배
  const left2 = c.op.stepT1 - m.now;
  sim.command({ code: 'CELL_SPEED', target: 'C03', arg: 0.5 });
  t.check('속도 50% → 남은 시간 2배', Math.abs((c.op.stepT1 - m.now) - left2 * 2) <= 1);
}

// 4) IMG-5·6 설비 이상 흐름 (자동 모드: Agent 제안 → OCS 실행): 경고 → 정지·정비 → C02 대기 → 재개
{
  const sim = createSim({ seed: 4, scenario: SCENARIOS.equipmentFault });
  const m = sim.model;
  sim.advanceTo(600 * 1000);
  t.check('600초: C03 용접 전류 경고', m.cells.C03.warn?.code === 'WELD_CURRENT');
  sim.advanceTo(700 * 1000);
  t.check('Agent·OCS 조치 후 C03 정지(정비 중), C02 배출 보류', ['MAINT', 'STOPPED'].includes(m.cells.C03.state) && m.cells.C03.stopped && m.cells.C02.holdOut);
  t.check('경고가 고장으로 전이하지 않음 (정지 조치됨)', !m.cells.C03.fault);
  runWithOperator(sim, 3 * H);
  t.check('재개 후 로트 모두 완료', sim.kpi().lots.every((l) => l.state === 'DONE'));
}

// 5) 랜덤 고장 → 수리 → Agent 재개 제안 → 자동 모드 실행
{
  const sim = createSim({ seed: 8, overrides: { faults: { mtbfH: { C03: 0.3 } }, lots: [{ type: 'HOOD', qty: 80 }] } });
  sim.advanceTo(3 * H);
  const f = sim.model.log.filter((e) => e.type === 'EQUIP_FAULT' && e.cell === 'C03').length, r = sim.model.log.filter((e) => e.type === 'EQUIP_REPAIRED' && e.cell === 'C03').length;
  t.check('고장 발생·수리 기록', f > 0 && r >= f - 1, `고장 ${f} · 수리 ${r}`);
  t.check('수리 후 재개 (Agent 제안 · OCS 실행)', sim.kpi().shipped > 20 && sim.model.agent.proposals.some((p) => p.rule === 'R-EQ2' && p.status === 'EXECUTED'), `출하 ${sim.kpi().shipped}`);
}

// 공정 시간 편차 · 순간 정지 — 사이클이 기계적으로 똑같지 않게 (셀마다 다른 로그정규 편차 + 가끔 단계 사이 순간 정지)
{
  const sim = createSim({ seed: 1, scenario: SCENARIOS.normal }), m = sim.model;
  sim.setMode('auto'); sim.advanceTo(3 * H);
  const cyc = {}; for (const e of m.log.filter((x) => x.type === 'OP_END' && x.product === 'HOOD')) (cyc[e.cell] ??= []).push(e.ms);
  const cv = (a) => { const mu = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - mu) ** 2, 0) / a.length) / mu; };
  const cvs = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06'].map((c) => [c, cv(cyc[c])]);
  t.check('셀 사이클 편차: 셀마다 다르고 실제 라인 수준 (CV 1.5~40%)', cvs.every(([, v]) => v > 0.015 && v < 0.4) && new Set(cvs.map(([, v]) => v.toFixed(3))).size === cvs.length, cvs.map(([c, v]) => `${c} ${(v * 100).toFixed(1)}%`).join(' · '));
  const ms = m.log.filter((e) => e.type === 'STEP_END' && e.step.endsWith('-MS'));
  t.check('순간 정지 발생 (단계 사이 · 셀 여러 곳)', ms.length >= 3 && new Set(ms.map((e) => e.cell)).size >= 2, `${ms.length}회 · ${[...new Set(ms.map((e) => e.cell))].join(', ')}`);
  const fast = Object.values(m.cells).flatMap((c) => (c.op ? c.op.steps : [])).filter((s) => !s.minor && s.ms < s.sec * 1000 * 0.95 - 1);
  t.check('단계 시간은 교시 속도보다 빨라지지 않음 (≥ 0.95 × 기준)', !fast.length);
}
t.done();
