// C07·C08 포켓 교환 · C07 출구 버퍼 정책 · 교착 감지·로그·복구 (docs/05 7.1·8절, docs/15 4절)
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('포켓·출구 버퍼·교착');
const H = 3600 * 1000;
// 연속된 제품에 C07에서 찾는 경미한 실링 결함(셀 안 확인에서 놓침)을 넣어 C07 ↔ C08 교환이 계속 일어나게 한다
const inject = Array.from({ length: 30 }, (_, i) => ({ at: 0, type: 'FORCE_DEFECT', wo: `WO-${String(i + 1).padStart(4, '0')}`, code: 'S1', escape: true, measure: 80, zone: 'inner' }));
const noRandomDefects = { D1: { p: 0 }, W1: { pPerPoint: 0 }, W2: { p: 0 }, S1: { p: 0 }, S2: { p: 0 }, H1: { p: 0 }, H2: { p: 0 }, M1: { p: 0 }, M2: { p: 0 }, K1: { p: 0 }, V1: { p: 0 }, U1: { p: 0 } };
const over = (pockets, qhSlots = 2, guard = true) => ({ pockets, quality: { qhSlots }, c07ExitGuard: guard, defects: noRandomDefects, faults: { random: false }, inspection: { detect: 1 }, rework: { success: 1, sideEffect: 0 }, lots: [{ type: 'HOOD', qty: 30 }] });

// 1) 기본 (포켓 2 + QH 2 + 출구 정책): 교착 없이 모두 처리
{
  const sim = createSim({ seed: 1, overrides: over(2), scenario: { inject } });
  sim.advanceTo(6 * H);
  const k = sim.kpi();
  t.check('출구 버퍼(포켓·QH) 사용', k.pocketUses + sim.model.stats.bufferUses > 0, `포켓 ${k.pocketUses}회 · QH ${sim.model.stats.bufferUses}회`);
  t.check('교착 0건', k.deadlocks === 0);
  t.check('30대 모두 C08 재작업 후 출하', k.shipped === 30 && k.reworks === 30, `출하 ${k.shipped} · 재작업 ${k.reworks}`);
  t.check('버퍼 대피는 C07 출구(NG 처분)·C08 → C07 교환에서만', sim.model.log.filter((e) => e.type === 'POCKET_USE' || e.type === 'BUFFER_USE').every((e) => e.from === 'C07' || `${e.from}>${e.to}` === 'C08>C07'));
}

// 2) 출구 버퍼 없음 + 출구 정책 끔 (시험용): 교착 감지 → 로그 → 복구 2단계(투입 보류) → 3단계(정지)
{
  const sim = createSim({ seed: 1, overrides: over(0, 0, false), scenario: { inject } });
  sim.advanceTo(6 * H);
  const m = sim.model, logs = m.log.map((e) => e.type);
  const d = m.deadlocks[0];
  t.check('교착 감지 (DEADLOCK 로그)', !!d && logs.includes('DEADLOCK'), d ? d.amrs.join(' ↔ ') : '없음');
  t.check('교착 기록에 위치·대기 대상 포함', !!d && d.nodes.every((n) => n.at && n.waitFor) && d.nodes.some((n) => n.at === 'C07') && d.nodes.some((n) => n.at === 'C08'));
  t.check('복구 2단계: 시스템 투입 보류', m.log.some((e) => e.type === 'DEADLOCK_RECOVER' && e.stage === 2));
  t.check('복구 3단계: 미해결 시 시뮬레이션 정지', m.halted && logs.includes('DEADLOCK_UNRESOLVED'));
  const s2 = createSim({ seed: 1, overrides: over(0, 0, false), scenario: { inject } }); s2.advanceTo(6 * H);
  t.check('같은 시드면 같은 시각에 교착', s2.model.deadlocks[0]?.t === d?.t);
}

// 3) 출구 정책 효과: 포켓 0 + QH 1칸만 있어도 C07 진입을 조절해 교착 없이 모두 처리 (모든 목적지를 예약하지 않음)
{
  const sim = createSim({ seed: 1, overrides: over(0, 1, true), scenario: { inject } });
  sim.advanceTo(8 * H);
  const k = sim.kpi();
  t.check('버퍼 1칸 + 출구 정책: 교착 0 · 30대 모두 출하', k.deadlocks === 0 && !k.halted && k.shipped === 30, `출하 ${k.shipped} · 교착 ${k.deadlocks} · QH 사용 ${sim.model.stats.bufferUses}`);
}

// 4) 기본 설정 장시간: 8시간 × 시드 5 (랜덤 고장 + NG 증가 + 품질 HOLD는 운영자 10분 뒤 판정) 교착 미해결 0
{
  const res = [];
  for (const seed of [1, 2, 3, 4, 5]) {
    const sim = createSim({ seed, overrides: { defects: { S1: { p: 0.12 }, H1: { p: 0.05 } }, lots: [{ type: 'HOOD', qty: 200 }, { type: 'DOOR', qty: 200 }] } });
    runWithOperator(sim, 8 * H, { stepMs: 10000 });
    const k = sim.kpi(), q = sim.model.stats;
    res.push({ seed, dl: k.deadlocks, halted: k.halted, ship: k.shipped, pk: k.pocketUses + q.bufferUses, hold: q.qde.HOLD ?? 0 });
  }
  t.check('8시간 × 시드 5: 교착 미해결 0 · 정지 없음 · 생산 지속', res.every((r) => !r.halted && r.ship > 200), res.map((r) => `s${r.seed}:출하${r.ship}/버퍼${r.pk}/HOLD${r.hold}/교착${r.dl}`).join(' '));
}
t.done();
