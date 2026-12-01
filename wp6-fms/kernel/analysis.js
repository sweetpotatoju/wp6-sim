// 흐름 분석 (Phase 2) — 모델의 세부 시간 분해 누적값으로 측정 구간(예: 예열 1시간 제외 8시간) 지표를 계산한다. 상태 변경 없음.
//   const s0 = flowSnapshot(m);  …진행…  const w = flowWindow(s0, flowSnapshot(m));   (s0 = null이면 0시부터)
// 셀 사이클 정의 (대당, 측정 구간 평균):
//   정미 = BUSY (작업 단계 — 도착 확인·셀 안 확인·현장 보정·편차·순간 정지 포함)
//   교대 = EXIT(앞 AMR 출차) + ENTRY(다음 AMR 진입·정밀 도킹) + DOCKED(도킹 뒤 작업 시작 전)
//   자체 사이클 = 정미 + 교대 + DONE(배출 대기: 판정 승인 등) + WAIT_MAT(자재 대기)  — 하류 막힘·기아·고장 제외 = 그 셀이 낼 수 있는 능력
//   점유 사이클 = 자체 사이클 + BLOCKED(하류 때문에 못 나감)
import { inProcessCount, cellPacc, amrPacc, relWaitAcc, blockByAcc } from './model.js';

const SWAP = ['EXIT', 'ENTRY', 'DOCKED'], SELF_EXTRA = ['DONE', 'WAIT_MAT'];
const sub = (a = {}, b = {}) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] ?? 0) - (b[k] ?? 0)]).filter(([, v]) => v !== 0));
const sumOf = (o, keys) => keys.reduce((s, k) => s + (o[k] ?? 0), 0);
const total = (o) => Object.values(o).reduce((s, v) => s + v, 0);

export function flowSnapshot(m) {
  const S = m.stats, amrs = Object.values(m.amrs), fleet = {};
  for (const a of amrs) for (const [k, v] of Object.entries(amrPacc(m, a))) fleet[k] = (fleet[k] ?? 0) + v;
  return {
    t: m.now,
    cells: Object.fromEntries(Object.values(m.cells).filter((c) => c.role === 'process').map((c) => [c.id, { pacc: cellPacc(m, c), processed: c.processed }])),
    fleet, amrCount: amrs.length,
    released: S.released, shipped: S.shipped, shippedBy: { ...S.shippedBy }, scrapped: S.scrapped, leadSum: S.leadSum, leadParts: { ...S.leadParts },
    finished: S.finished, leadAllSum: S.leadAllSum,
    wipInt: S.wipInt + inProcessCount(m) * (m.now - S.wipT),
    relWait: relWaitAcc(m), blockBy: blockByAcc(m),
  };
}

export function flowWindow(s0, s1) {
  s0 ??= { t: 0, cells: {}, fleet: {}, released: 0, shipped: 0, shippedBy: {}, scrapped: 0, leadSum: 0, leadParts: {}, finished: 0, leadAllSum: 0, wipInt: 0, relWait: {}, blockBy: {} };
  const finished = s1.finished - s0.finished;
  const T = Math.max(1, s1.t - s0.t), H = T / 3600000, shipped = s1.shipped - s0.shipped;
  const cells = {};
  for (const [id, c1] of Object.entries(s1.cells)) {
    const c0 = s0.cells[id] ?? { pacc: {}, processed: 0 }, ph = sub(c1.pacc, c0.pacc), n = c1.processed - c0.processed;
    const work = ph.BUSY ?? 0, swap = sumOf(ph, SWAP), self = work + swap + sumOf(ph, SELF_EXTRA), blocked = ph.BLOCKED ?? 0, starved = ph.STARVED ?? 0;
    const down = total(ph) - self - blocked - starved;   // FAULT·STOPPED·MAINT 등
    const per = (ms) => (n ? ms / n / 1000 : null);
    cells[id] = {
      processed: n, phases: ph, phaseSumMs: total(ph), windowMs: T,
      netS: per(work), swapS: per(swap), exitS: per(ph.EXIT ?? 0), entryS: per((ph.ENTRY ?? 0) + (ph.DOCKED ?? 0)), doneS: per(ph.DONE ?? 0),
      selfS: per(self), occS: per(self + blocked),
      share: { work: work / T, swap: swap / T, self: self / T, blocked: blocked / T, starved: starved / T, down: down / T, done: (ph.DONE ?? 0) / T, waitMat: (ph.WAIT_MAT ?? 0) / T },
      capacityUph: n && self ? 3600 / (self / n / 1000) : null,   // 측정한 자체 사이클로 본 셀 능력 (막힘·기아가 없을 때)
    };
  }
  const fleet = sub(s1.fleet, s0.fleet), lp = sub(s1.leadParts, s0.leadParts);
  const perUnit = (ms) => (shipped ? ms / shipped / 1000 : null);
  const amrMove = sumOf(lp, ['AMR_UNLOCK', 'AMR_WAIT_TRAFFIC', 'AMR_TRAVEL', 'AMR_ALIGN', 'AMR_MOVING_OTHER']);
  return {
    windowH: H, t0: s0.t, t1: s1.t,
    shipped, shippedBy: sub(s1.shippedBy, s0.shippedBy), released: s1.released - s0.released, scrapped: s1.scrapped - s0.scrapped,
    uph: shipped / H, avgWip: (s1.wipInt - s0.wipInt) / T,
    leadS: perUnit(s1.leadSum - s0.leadSum),
    // 리틀 법칙 확인용: 완료품(출하 + 격리) 산출률과 평균 체류시간 — 평균 WIP는 보류·격리 대기품도 포함하므로 같은 기준으로 비교
    finished, exitPerH: finished / H, leadAllS: finished ? (s1.leadAllSum - s0.leadAllSum) / finished / 1000 : null,
    // 출하품 한 대의 리드타임 분해 (초/대) — 합 = 리드타임. inCell = 셀 안 체류(정미 작업 + 셀 안 대기)
    lead: shipped ? {
      work: perUnit(lp.WORK ?? 0), inCellWait: perUnit((lp.AMR_IN_CELL ?? 0) - (lp.WORK ?? 0)),
      move: perUnit(amrMove), unlock: perUnit(lp.AMR_UNLOCK ?? 0), waitTraffic: perUnit(lp.AMR_WAIT_TRAFFIC ?? 0), travel: perUnit(lp.AMR_TRAVEL ?? 0), align: perUnit(lp.AMR_ALIGN ?? 0),
      blocked: perUnit(lp.AMR_BLOCKED ?? 0), buffer: perUnit((lp.AMR_IN_POCKET ?? 0) + (lp.AMR_IN_QH ?? 0)), other: perUnit(sumOf(lp, ['AMR_UNLOAD', 'AMR_HALT', 'AMR_SWAP'])),
      partsSumS: perUnit(total(Object.fromEntries(Object.entries(lp).filter(([k]) => k.startsWith('AMR_'))))),
    } : null,
    cells,
    // AMR 대수 평균 (해당 단계에 있던 AMR 수의 시간 평균)
    fleet: Object.fromEntries(Object.entries(fleet).map(([k, v]) => [k, v / T])), amrCount: s1.amrCount,
    relWait: Object.fromEntries(Object.entries(sub(s1.relWait, s0.relWait)).map(([k, v]) => [k, v / T])),
    blockBy: Object.entries(sub(s1.blockBy, s0.blockBy)).map(([k, v]) => { const [from, to] = k.split('>'); return { from, to, share: v / T, ms: v }; }).sort((a, b) => b.ms - a.ms),
  };
}
