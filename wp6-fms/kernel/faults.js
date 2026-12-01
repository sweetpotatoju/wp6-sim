// 설비 이상·정지·복구 (docs/03 6절). 랜덤 고장은 'fault' 난수 흐름만 쓴다.
// 경고형 이상(예: C03 용접 전류)은 결함률을 올리고, 방치하면 고장으로 전이한다.
import { setCellState } from './model.js';
import { suspend, restore } from '../cells/cell-machine.js';

const expSample = (u, mean) => -Math.log(1 - u) * mean;

export function scheduleRandomFault(K, cellId) {
  const m = K.m, h = m.cfg.faults.mtbfH[m.cells[cellId]?.base ?? cellId];   // 병렬 2호기는 1호기와 같은 MTBF (독립 설비)
  if (!m.cfg.faults.random || !h) return;
  K.after(Math.max(1000, Math.round(expSample(K.rand('fault'), h * 3600) * 1000)), 'EQUIP_FAULT', { cell: cellId, code: 'RANDOM', random: true });
}

export const faultHandlers = {
  EQUIP_FAULT(K, { cell: id, code, random, repairS }) {
    const m = K.m, cell = m.cells[id];
    if (cell.fault) { if (random) scheduleRandomFault(K, id); return; }
    // 랜덤 고장은 돌고 있는 설비에만 — 정지(재개 대기 포함)·정비 중이면 다음 고장 시각으로 미룸 (멈춘 설비가 고장 나 대기 중인 재개 제안이 만료되던 문제)
    if (random && (cell.stopped || cell.maint)) { scheduleRandomFault(K, id); return; }
    cell.fault = { code, since: m.now, random: !!random };
    m.stats.faults++;
    cell.warn = null;
    suspend(K, cell);
    setCellState(m, cell, 'FAULT');
    const [a, b] = m.cfg.faults.mttrS;
    const rep = repairS ?? a + (b - a) * K.rand('fault');
    K.after(Math.round(rep * 1000), 'EQUIP_REPAIRED', { cell: id });
    K.log('EQUIP_FAULT', { cell: id, code, repairS: Math.round(rep) });
  },
  EQUIP_REPAIRED(K, { cell: id }) {
    const m = K.m, cell = m.cells[id];
    if (!cell.fault) return;
    const wasRandom = cell.fault.random;
    cell.fault = null;
    K.log('EQUIP_REPAIRED', { cell: id });
    if (wasRandom) scheduleRandomFault(K, id);
    if (m.cfg.faults.autoResume) restore(K, cell);
    else { cell.stopped = true; cell.awaitResume = true; setCellState(m, cell, 'STOPPED'); K.log('AWAIT_RESUME', { cell: id }); }
  },
  EQUIP_WARN(K, { cell: id, code }) {
    const m = K.m, cell = m.cells[id];
    if (cell.fault) return;
    cell.warn = { code, since: m.now };
    if (m.cfg.faults.warnTypes[code]?.escalate !== false) K.after(Math.round(m.cfg.faults.warnEscalateS * 1000), 'WARN_ESCALATE', { cell: id, since: m.now });
    K.log('EQUIP_WARN', { cell: id, code, silent: !!m.cfg.faults.warnTypes[code]?.silent });
  },
  WARN_ESCALATE(K, { cell: id, since }) {
    const cell = K.m.cells[id];
    if (!cell.warn || cell.warn.since !== since || cell.stopped || cell.maint) return;   // 해제됐거나 이미 정지·정비 조치됨
    faultHandlers.EQUIP_FAULT(K, { cell: id, code: cell.warn.code });
  },
};
