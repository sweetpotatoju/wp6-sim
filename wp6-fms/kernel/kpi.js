// KPI — 모델에서 계산만 한다 (상태 변경 없음).
import { inProcessCount } from './model.js';
import { timingBasis } from '../config/timing/index.js';

export function kpi(m) {
  const T = Math.max(1, m.now), h = T / 3600000, S = m.stats;
  const wipInt = S.wipInt + inProcessCount(m) * (m.now - S.wipT);
  const cells = {};
  for (const c of Object.values(m.cells)) {
    if (c.role !== 'process') continue;
    const acc = { ...c.acc }; acc[c.state] = (acc[c.state] ?? 0) + (m.now - c.since);
    cells[c.id] = {
      state: c.state, processed: c.processed,
      util: (acc.BUSY ?? 0) / T, blocked: (acc.BLOCKED ?? 0) / T, down: (acc.FAULT ?? 0) / T, stopped: (acc.STOPPED ?? 0) / T,
    };
  }
  const amrs = Object.values(m.amrs);
  return {
    simH: h,
    released: S.released, shipped: S.shipped, shippedBy: { ...S.shippedBy }, scrapped: S.scrapped, escaped: S.escaped,
    ng: S.ng, reworks: S.reworks, swaps: S.swaps, pocketUses: S.pocketUses,
    uph: S.shipped / h,
    wip: inProcessCount(m), avgWip: wipInt / T,
    avgLeadS: S.shipped ? S.leadSum / S.shipped / 1000 : 0,
    cells,
    amr: { total: amrs.length, charging: amrs.filter((a) => a.charging).length, avgSoc: amrs.reduce((s, a) => s + a.soc, 0) / amrs.length, moving: amrs.filter((a) => a.state === 'MOVING').length, inCell: amrs.filter((a) => a.state === 'IN_CELL').length, blocked: amrs.filter((a) => a.state === 'BLOCKED').length, idle: amrs.filter((a) => a.state === 'IDLE').length },
    lots: m.lots.map((l) => ({ id: l.id, type: l.type, qty: l.qty, released: l.released, done: l.done, scrapped: l.scrapped, state: l.state })),
    deadlocks: m.deadlocks.length, stalls: m.stalls, halted: m.halted,
    basis: timingBasis(m.cfg),   // 공정시간 출처 — DEMO 값이 있으면 '시연용 추정' (P10)
  };
}
