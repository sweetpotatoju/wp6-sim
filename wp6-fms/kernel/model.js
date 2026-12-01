// 시뮬레이션 모델 초기 상태 — 모두 plain data, 객체 사이 참조는 ID로만 (docs/03 3절).
import { layoutFor, C10_SLOTS, QH_SLOTS } from '../config/layout.js';
import { baseOf, groupsOf } from '../config/parallel.js';
import { initStreams } from './rng.js';
import { createTraffic } from '../logistics/traffic.js';

export const pad = (n, w = 2) => String(n).padStart(w, '0');

export function createModel(cfg, seed) {
  const { CELLS, POCKETS } = layoutFor(cfg.parallel ?? {});   // 배치: 기본 또는 병렬 증설 (What-if Phase 4)
  const m = {
    version: 1, seed, now: 0, seq: 0, evId: 0, queue: [], cancelled: {},
    rng: initStreams(seed), cfg,
    halted: false, feedHold: false, sysHold: false, releaseQueued: false,
    cells: {}, amrs: {}, mainJigs: {}, fixtures: {}, products: {}, wos: {}, lots: [],
    pockets: {}, jcs: { amr: null, reservedBy: null }, depot: {}, traffic: createTraffic(),
    qh: {}, qz: { amr: null, reservedBy: null, unload: null },   // P12 품질 보류 칸 · 격리 하역 리프트
    alarms: [], qdeLog: [], trend: [],                           // + KPI 추이 1분 샘플 (C-10)                                      // HOLD 무응답 경보 · QDE 판단 기록
    forced: {},           // WO 순번 → 강제 결함 (시나리오·테스트)
    deadlocks: [], stalls: 0,
    ocs: { seq: 0, cmds: [] },
    agent: { mode: cfg.ops.mode, seq: 0, proposals: [], cool: {}, hist: [], logN: 0, ngWin: [], qa3: [], disabled: false },
    stats: { released: 0, shipped: 0, shippedBy: {}, scrapped: 0, escaped: 0, ng: 0, reworks: 0, swaps: 0, wipInt: 0, wipT: 0, leadSum: 0, pocketUses: 0, faults: 0, amrHalts: 0, bufferUses: 0, accepted: 0, holdAlarms: 0, supplyTrips: 0, rackSwaps: 0, supplyWaitMs: 0, shipWaitMs: 0, qde: {}, inCell: { checks: 0, found: 0, fixed: 0, hold: 0 },
      blockBy: {}, relWait: {}, leadParts: {}, finished: 0, leadAllSum: 0 },   // Phase 2: 적체 원인 행렬 · 투입 대기 사유 · 출하품 리드타임 분해 · 완료품(출하+격리) 체류
    relWait: { reason: null, since: 0 },
    log: [], logN: 0, hash: 0x811c9dc5,
    groups: groupsOf(cfg.parallel ?? {}),   // 병렬 공정 → 인스턴스 (기본 {})
  };
  for (const c of CELLS) {
    m.cells[c.id] = {
      id: c.id, base: baseOf(c.id), role: c.role, state: 'IDLE', since: 0, slot: null, reservedBy: null, waiters: [],
      op: null, lastOp: null, leaving: null, speed: 1, fault: null, maint: null, warn: null, stopped: false, awaitResume: false, holdOut: false, pendingStart: false,
      acc: {}, processed: 0, check: null,
      ph: null, phSince: 0, phWo: null, pacc: {},   // 세부 시간 분해 (touchCell)
    };
    touchCell(m, m.cells[c.id]);
  }
  for (const p of POCKETS.slice(0, cfg.pockets)) m.pockets[p.id] = { id: p.id, amr: null, reservedBy: null, waiters: [] };
  if (!(cfg.quality.qhSlots >= 0 && cfg.quality.qhSlots <= QH_SLOTS.length)) throw new Error(`QH 칸 ${cfg.quality.qhSlots} — 0~${QH_SLOTS.length} (레이아웃 한계, 0은 시험용)`);
  for (const s of QH_SLOTS.slice(0, cfg.quality.qhSlots)) m.qh[s.id] = { id: s.id, amr: null, reservedBy: null, waiters: [] };
  for (const s of C10_SLOTS) m.depot[s.id] = { id: s.id, amr: null, reservedBy: null, charger: s.charger };
  if (cfg.amr.count > C10_SLOTS.length) throw new Error(`AMR ${cfg.amr.count}대 > C10 칸 ${C10_SLOTS.length}`);

  // AMR · 메인지그 · 변형지그 (별도 객체, 탑재 관계는 ID로)
  const mountedTypes = Object.entries(cfg.fixtures.mounted).flatMap(([t, n]) => Array(n).fill(t));
  if (mountedTypes.length !== cfg.amr.count) throw new Error(`변형지그 탑재 수(${mountedTypes.length}) ≠ AMR 수(${cfg.amr.count})`);
  const fxNo = {};
  const newFixture = (type) => { fxNo[type] = (fxNo[type] ?? 0) + 1; const id = `FX-${type}-${fxNo[type]}`; m.fixtures[id] = { id, type, mainJigId: null, rack: false }; return id; };
  for (let i = 1; i <= cfg.amr.count; i++) {
    const amrId = `AMR-${pad(i)}`, mjId = `MJ-${pad(i)}`, fxId = newFixture(mountedTypes[i - 1]);
    const slot = C10_SLOTS[i - 1].id; m.depot[slot].amr = amrId;
    // 초기 SOC: 55~100% 결정론적 분포 (가정)
    m.amrs[amrId] = { id: amrId, state: 'IDLE', at: slot, soc: 100 - ((i * 17) % 46), socT: 0, charging: false, chargeTok: 0, motion: null, to: null, mainJigId: mjId, productId: null, lastProductId: null, woId: null, nextDest: null, pocketFrom: null, waitFor: null, blockedSince: null, stallLogged: false, idleSince: 0, purpose: null, halt: null, haltPending: null, excluded: null, faulty: false,
      mv: null, ph: null, phSince: 0, phWo: null, phMv: null, phAt: null, phWait: null, pacc: {} };   // 세부 시간 분해 (touchAmr)
    touchAmr(m, m.amrs[amrId]);
    m.mainJigs[mjId] = { id: mjId, amrId, fixtureId: fxId };
    m.fixtures[fxId].mainJigId = mjId;
  }
  for (const [type, n] of Object.entries(cfg.fixtures.rack)) for (let k = 0; k < n; k++) m.fixtures[newFixture(type)].rack = true;

  m.lots = cfg.lots.map((l, i) => ({ id: `LOT-${pad(i + 1)}`, type: l.type, qty: l.qty, released: 0, done: 0, scrapped: 0, state: 'WAIT', tStart: null, tDone: null }));
  return m;
}

// 셀 상태 변경 + 상태별 누적 시간 (가동률·막힘 KPI)
export function setCellState(m, cell, state) {
  if (cell.state === state) return touchCell(m, cell);
  cell.acc[cell.state] = (cell.acc[cell.state] ?? 0) + (m.now - cell.since);
  cell.state = state; cell.since = m.now;
  touchCell(m, cell);
}

// ── 세부 시간 분해 (Phase 2 병목 분석) — 관측 전용: 로그·난수·이벤트를 만들지 않아 재현 해시와 무관 ─────────────
// 구간 방식: 상태가 바뀔 때마다 직전 구간 [phSince, now]를 그 구간이 시작될 때의 단계(ph)에 한 번만 더한다 → 단계 합 = 경과 시간 (중복 없음).
// 셀 단계: IDLE을 넷으로 나눔 — EXIT(앞 AMR 출차 중) · ENTRY(다음 AMR 예약 후 진입·도킹 중) · DOCKED(AMR 있음, 작업 전) · STARVED(오는 AMR 없음).
//          그 밖의 상태(BUSY·DONE·BLOCKED·WAIT_MAT·FAULT·STOPPED…)는 상태 이름 그대로.
export function cellPhase(m, c) {
  if (c.state !== 'IDLE') return c.state;
  if (c.slot) return 'DOCKED';
  if (c.leaving) return 'EXIT';
  if (c.reservedBy) return 'ENTRY';
  return 'STARVED';
}
const addTo = (o, k, dt) => { if (dt > 0) o[k] = (o[k] ?? 0) + dt; };
export function touchCell(m, c) {
  if (c.ph != null) {
    const dt = m.now - c.phSince;
    addTo(c.pacc, c.ph, dt);
    if (c.ph === 'BUSY' && c.phWo && m.wos[c.phWo]) addTo(m.wos[c.phWo].pacc, 'WORK', dt);   // 제품 한 대의 정미 작업 시간
  }
  c.ph = cellPhase(m, c); c.phSince = m.now;
  c.phWo = c.slot ? m.amrs[c.slot]?.woId ?? null : null;
}

// AMR 단계: 상태 이름 + IDLE은 CHARGING·EXCLUDED·IDLE로, MOVING은 해제(UNLOCK)·출발 대기(WAIT_TRAFFIC)·주행(TRAVEL)·정밀 도킹(ALIGN)으로.
// 이송 구간 경계는 출발할 때 정해지므로(fleet.depart가 amr.mv에 기록) 구간 중간에 집계해도 겹친 만큼만 나눠 더한다.
export function amrPhase(amr) {
  if (amr.state === 'IDLE') return amr.charging ? 'CHARGING' : amr.excluded ? 'EXCLUDED' : 'IDLE';
  return amr.state;
}
function creditAmr(m, amr, t0, t1) {
  const out = {};
  if (amr.ph === 'MOVING' && amr.phMv) {
    const v = amr.phMv;
    for (const [k, a, b] of [['UNLOCK', v.t0, v.ready], ['WAIT_TRAFFIC', v.ready, v.depart], ['TRAVEL', v.depart, v.arrive], ['ALIGN', v.arrive, v.arriveAt]]) addTo(out, k, Math.min(t1, b) - Math.max(t0, a));
    const rest = t1 - t0 - Object.values(out).reduce((s, x) => s + x, 0);   // 도착 처리가 늦어진 몫(정지 등) — 없어야 정상
    addTo(out, 'MOVING_OTHER', rest);
  } else addTo(out, amr.ph, t1 - t0);
  return out;
}
export function touchAmr(m, amr) {
  if (amr.ph != null && m.now > amr.phSince) {
    const part = creditAmr(m, amr, amr.phSince, m.now), wo = amr.phWo && m.wos[amr.phWo];
    for (const [k, dt] of Object.entries(part)) {
      addTo(amr.pacc, k, dt);
      if (wo) addTo(wo.pacc, `AMR_${k}`, dt);   // 적재 중 AMR 시간 = 그 제품의 리드타임 분해
    }
    if (amr.ph === 'BLOCKED' && amr.phWait) addTo(m.stats.blockBy, `${amr.phAt}>${amr.phWait}`, m.now - amr.phSince);   // 적체: 어디서 → 무엇을 기다림
  }
  amr.ph = amrPhase(amr); amr.phSince = m.now; amr.phWo = amr.woId; amr.phMv = amr.state === 'MOVING' ? amr.mv : null;
  amr.phAt = amr.at; amr.phWait = amr.waitFor;
}
export function setAmrState(m, amr, state) { amr.state = state; touchAmr(m, amr); }

// 투입 대기 사유 (tryRelease가 멈춘 이유) — 시간 가중 누적. WIP 부족·AMR 부족·C01 점유를 구분하는 근거
export function setReleaseWait(m, reason) {
  if (m.relWait.reason === reason) return;
  addTo(m.stats.relWait, m.relWait.reason ?? 'NONE', m.now - m.relWait.since);
  m.relWait = { reason, since: m.now };
}

// 열린 구간까지 포함한 누적값 (모델을 바꾸지 않음 — KPI·분석용)
export function cellPacc(m, c) { const o = { ...c.pacc }; if (c.ph != null) addTo(o, c.ph, m.now - c.phSince); return o; }
export function amrPacc(m, amr) { const o = { ...amr.pacc }; if (amr.ph != null && m.now > amr.phSince) for (const [k, dt] of Object.entries(creditAmr(m, amr, amr.phSince, m.now))) addTo(o, k, dt); return o; }
export function relWaitAcc(m) { const o = { ...m.stats.relWait }; addTo(o, m.relWait.reason ?? 'NONE', m.now - m.relWait.since); return o; }
export function blockByAcc(m) {
  const o = { ...m.stats.blockBy };
  for (const a of Object.values(m.amrs)) if (a.ph === 'BLOCKED' && a.phWait) addTo(o, `${a.phAt}>${a.phWait}`, m.now - a.phSince);
  return o;
}

export const fixtureTypeOf = (m, amr) => m.fixtures[m.mainJigs[amr.mainJigId].fixtureId].type;
export const inProcessCount = (m) => Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').length;

// WIP 시간 적분 (평균 WIP)
export function touchWip(m) {
  m.stats.wipInt += inProcessCount(m) * (m.now - m.stats.wipT);
  m.stats.wipT = m.now;
}
