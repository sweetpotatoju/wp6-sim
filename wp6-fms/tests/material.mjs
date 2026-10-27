// 부품 보충 · 완성품 반출 물류 (C-9) — 지게차 보충·랙 교대 · 자재 대기와 회복 · 수량 보존
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('부품 보충 · 완성품 반출 (지게차)');
const H = 3600e3;
const run = (over = {}, hours = 4) => { const s = createSim({ seed: 3, scenario: SCENARIOS.continuous, overrides: over }); s.setMode('auto'); return runWithOperator(s, hours * H); };

// 1) 기본값: 보충·반출이 제때 → 대기 0
{
  const s = run(), m = s.model, S = m.stats, cap = m.cfg.material.ship.cap;
  t.check('부품 보충·랙 반출 발생, 자재·랙 대기 0 (기본 시간)', S.supplyTrips > 0 && S.rackSwaps > 0 && S.supplyWaitMs === 0 && S.shipWaitMs === 0, `보충 ${S.supplyTrips} · 반출 ${S.rackSwaps} · 출하 ${S.shipped}`);
  const onRacks = m.material.ship.racks.reduce((a, r) => a + r.n, 0);
  t.check('수량 보존: 출하 = 반출 랙 × 5 + 지금 랙 위 (반출 중 랙 포함)', S.shipped === S.rackSwaps * cap + onRacks + (m.material.ship.trip ? cap : 0), `${S.shipped} = ${S.rackSwaps}×${cap} + ${onRacks}${m.material.ship.trip ? ` + ${cap}(반출 중)` : ''}`);
  // 보충은 재고를 가득 채움(더하기 아님) → 재고는 0~용량, 소비가 (용량 − 보충 기준)을 넘을 때마다 보충 1회 이상
  const c01 = m.cells.C01, kits = c01.processed + (c01.op ? 1 : 0), M = m.cfg.material.supply;   // 시작한 키팅 수 (로그는 최근 일부만 보관 → 셀 누계로)
  t.check('부품 재고 0~용량 · 소비량에 맞게 보충 (최소 횟수 이상)', m.material.supply.stock >= 0 && m.material.supply.stock <= M.cap && S.supplyTrips >= Math.floor((kits - 1) / (M.cap - M.low + 1)) - 1 && S.supplyTrips > 0, `재고 ${m.material.supply.stock} · 키팅 ${kits} · 보충 ${S.supplyTrips}`);
}
// 2) 보충이 느리면 C01이 부품을 기다렸다가(자재·랙 대기) 회복 · 반출이 느리면 C09가 랙을 기다렸다가 회복
{
  const s = run({ time: { 'forklift.supply': 1200 } }), m = s.model;
  t.check('보충 20분 → C01 자재 대기 발생 → 보충 뒤 재개', m.stats.supplyWaitMs > 0 && m.log.some((e) => e.type === 'SUPPLY_WAIT') && m.log.some((e) => e.type === 'SUPPLY_DONE') && m.stats.shipped > 60, `대기 ${(m.stats.supplyWaitMs / 60000).toFixed(1)}분 · 출하 ${m.stats.shipped}`);
  const r = run({ time: { 'forklift.rackSwap': 1500 } }), rm = r.model;
  t.check('반출 25분 → C09 랙 대기 발생 → 빈 랙 도착 뒤 재개', rm.stats.shipWaitMs > 0 && rm.log.some((e) => e.type === 'SHIP_RACK_WAIT') && rm.stats.shipped > 40, `대기 ${(rm.stats.shipWaitMs / 60000).toFixed(1)}분 · 출하 ${rm.stats.shipped}`);
  t.check('자재 대기 중 셀 상태 WAIT_MAT (KPI 누적)', (m.cells.C01.acc.WAIT_MAT ?? 0) > 0);
}
t.done();
