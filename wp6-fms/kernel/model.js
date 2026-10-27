// 시뮬레이션 모델 초기 상태 — 모두 plain data, 객체 사이 참조는 ID로만 (docs/03 3절).
import { CELLS, POCKETS, C10_SLOTS, QH_SLOTS } from '../config/layout.js';
import { initStreams } from './rng.js';
import { createTraffic } from '../logistics/traffic.js';

export const pad = (n, w = 2) => String(n).padStart(w, '0');

export function createModel(cfg, seed) {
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
    stats: { released: 0, shipped: 0, shippedBy: {}, scrapped: 0, escaped: 0, ng: 0, reworks: 0, swaps: 0, wipInt: 0, wipT: 0, leadSum: 0, pocketUses: 0, faults: 0, amrHalts: 0, bufferUses: 0, accepted: 0, holdAlarms: 0, supplyTrips: 0, rackSwaps: 0, supplyWaitMs: 0, shipWaitMs: 0, qde: {}, inCell: { checks: 0, found: 0, fixed: 0, hold: 0 } },
    log: [], logN: 0, hash: 0x811c9dc5,
  };
  for (const c of CELLS) {
    m.cells[c.id] = {
      id: c.id, role: c.role, state: 'IDLE', since: 0, slot: null, reservedBy: null, waiters: [],
      op: null, lastOp: null, leaving: null, speed: 1, fault: null, maint: null, warn: null, stopped: false, awaitResume: false, holdOut: false, pendingStart: false,
      acc: {}, processed: 0, check: null,
    };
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
    m.amrs[amrId] = { id: amrId, state: 'IDLE', at: slot, soc: 100 - ((i * 17) % 46), socT: 0, charging: false, chargeTok: 0, motion: null, to: null, mainJigId: mjId, productId: null, lastProductId: null, woId: null, nextDest: null, pocketFrom: null, waitFor: null, blockedSince: null, stallLogged: false, idleSince: 0, purpose: null, halt: null, haltPending: null, excluded: null, faulty: false };
    m.mainJigs[mjId] = { id: mjId, amrId, fixtureId: fxId };
    m.fixtures[fxId].mainJigId = mjId;
  }
  for (const [type, n] of Object.entries(cfg.fixtures.rack)) for (let k = 0; k < n; k++) m.fixtures[newFixture(type)].rack = true;

  m.lots = cfg.lots.map((l, i) => ({ id: `LOT-${pad(i + 1)}`, type: l.type, qty: l.qty, released: 0, done: 0, scrapped: 0, state: 'WAIT', tStart: null, tDone: null }));
  return m;
}

// 셀 상태 변경 + 상태별 누적 시간 (가동률·막힘 KPI)
export function setCellState(m, cell, state) {
  if (cell.state === state) return;
  cell.acc[cell.state] = (cell.acc[cell.state] ?? 0) + (m.now - cell.since);
  cell.state = state; cell.since = m.now;
}

export const fixtureTypeOf = (m, amr) => m.fixtures[m.mainJigs[amr.mainJigId].fixtureId].type;
export const inProcessCount = (m) => Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').length;

// WIP 시간 적분 (평균 WIP)
export function touchWip(m) {
  m.stats.wipInt += inProcessCount(m) * (m.now - m.stats.wipT);
  m.stats.wipT = m.now;
}
