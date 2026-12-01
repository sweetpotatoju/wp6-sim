// AMR 물류 — 탑재형 운영: AMR + 메인지그 + 변형지그 1세트가 제품 1대를 C01 → C09(또는 격리)까지 운반 (docs/05).
// · 투입 배차: 로트 순서, WIP 상한 = min(wipCap, 가동 AMR − 예비), SOC 충분, 변형지그 불일치면 JCS에서 교체
// · 목적지 예약 후 출발: 다음 셀(또는 포켓·C10 칸·JCS)을 예약해야 출발, 실패하면 현재 셀에 머물러 BLOCKED
// · 이동: 경로망 최단 경로 + 시간창 교통 예약 (P3). 기다림은 출발 위치에서, 차로 위에서는 멈추지 않음
// · C07·C08 사이 대기 포켓 2개로 교환
// · C10: 칸 12개(충전 베이 2), 기회 충전·필수 충전
// · 교착 감시: 1초마다 대기 그래프 순환 검사 → 로그 → 복구 1단계(버퍼 대피) → 2단계(투입 보류) → 3단계(정지)
// · P12 품질 처분: QDE 판단이 OCS 승인되기 전(qc 'pending')에는 출발하지 않음. QH 보류 칸·QZ 격리 하역 리프트.
//   C07 출구 정책(docs/15 4절): 신규품은 빈 출구 버퍼(포켓 + QH) ≥ 1일 때만 C07 진입 · NG 목적지에 바로 못 가면 빈 버퍼로 대피(WAIT)
//   · 양품(C09) 경로는 예약·확보하지 않음(C09 → C10은 항상 빠짐) · WIP 상한에서 HOLD로 묶인 AMR을 뺌
// · 병렬 설비 (What-if Phase 4): 목적지가 병렬 공정(m.groups, 예 C03 → C03·C03B)이면 지금 들어갈 수 있는 인스턴스를 정해진 순서(1호기 → 2호기)로 고른다.
//   둘 다 못 들어가면 두 인스턴스의 대기열에 모두 등록 → 먼저 비는 쪽으로 (대기 순서·우선순위는 기존 규칙 그대로). 대기 표시(waitFor)는 공정 ID.
import { network, pathLength } from './network.js';
import { planPath, pruneTraffic, routeBetween } from './traffic.js';
import { amrPose } from './motion.js';
import { nextDestination, usesPocket, entryPriority } from '../kernel/routing.js';
import { setCellState, fixtureTypeOf, inProcessCount, touchWip, pad, setAmrState, touchAmr, touchCell, setReleaseWait } from '../kernel/model.js';
import { accepting, onDocked } from '../cells/cell-machine.js';
import { nextLotId } from '../kernel/lots.js';

const isCell = (m, id) => !!m.cells[id] && m.cells[id].role === 'process';
const isPocket = (m, id) => !!m.pockets[id];
const isQh = (m, id) => !!m.qh[id];
const isBuffer = (m, id) => isPocket(m, id) || isQh(m, id);
const NG_WAIT = new Set(['c08', 'return', 'scrap', 'hold', 'recheck']);   // C07에서 버퍼로 대피할 수 있는 처분
export const isDepot = (id) => typeof id === 'string' && id.startsWith('C10:');

export function createFleet(K) {
  const m = K.m, B = m.cfg.battery;
  const perMeter = 100 / (B.driveHours * 3600 * m.cfg.amr.speedLane);         // %/m
  const idleRate = (perMeter * m.cfg.amr.speedLane * B.idleFactor) / 1000;   // %/ms
  const chargeRate = 100 / (B.chargeFullMin * 60000);                       // %/ms

  // ── 배터리 (지연 계산: 상태가 바뀔 때 정산) ─────────────────
  function settle(amr) {
    const dt = m.now - amr.socT;
    amr.soc = amr.charging ? Math.min(100, amr.soc + dt * chargeRate) : Math.max(0, amr.soc - dt * idleRate);
    amr.socT = m.now;
  }
  function startCharge(amr) {
    settle(amr); amr.charging = true; amr.chargeTok++; touchAmr(m, amr);
    K.after(Math.ceil((100 - amr.soc) / chargeRate), 'CHARGE_FULL', { amr: amr.id, tok: amr.chargeTok }, 7);
    K.log('CHARGE_START', { amr: amr.id, slot: amr.at, soc: Math.round(amr.soc) });
  }
  function stopCharge(amr) { if (!amr.charging) return; settle(amr); amr.charging = false; amr.chargeTok++; touchAmr(m, amr); K.log('CHARGE_STOP', { amr: amr.id, soc: Math.round(amr.soc) }); }
  const socNow = (amr) => (amr.charging ? Math.min(100, amr.soc + (m.now - amr.socT) * chargeRate) : Math.max(0, amr.soc - (m.now - amr.socT) * idleRate));

  // ── 노드 점유 ─────────────────────────────
  const holderOf = (id) => (isCell(m, id) ? m.cells[id].slot ?? m.cells[id].reservedBy
    : isPocket(m, id) ? m.pockets[id].amr ?? m.pockets[id].reservedBy
    : id === 'JCS' ? m.jcs.amr ?? m.jcs.reservedBy
    : isDepot(id) ? m.depot[id].amr ?? m.depot[id].reservedBy
    : isQh(m, id) ? m.qh[id].amr ?? m.qh[id].reservedBy
    : id === 'QZ' ? m.qz.amr ?? m.qz.reservedBy : null);
  const freePockets = () => Object.values(m.pockets).filter((p) => !p.amr && !p.reservedBy);
  const freeQh = () => Object.values(m.qh).filter((s) => !s.amr && !s.reservedBy);
  const freeBuffers = (prefer = 'pocket') => (prefer === 'qh' ? [...freeQh(), ...freePockets()] : [...freePockets(), ...freeQh()]);
  const waitersOf = (id) => (isCell(m, id) ? m.cells[id].waiters : isPocket(m, id) ? m.pockets[id].waiters : isQh(m, id) ? m.qh[id].waiters : null);
  // 병렬 공정: 그룹 ID → 인스턴스 목록 (병렬이 아니면 null — 기본 실행은 이 분기를 타지 않음)
  const unitsOf = (to) => m.groups?.[to] ?? null;
  // 대기 그래프용 점유자: 병렬 공정은 모든 인스턴스가 찼을 때만 (1호기 점유자를 대표로) — 하나라도 비면 기다림이 아님
  const waitHolder = (id) => { const u = unitsOf(id); if (!u) return holderOf(id); const hs = u.map(holderOf); return hs.every(Boolean) ? hs[0] : null; };
  const freeSlots = (charger) => Object.values(m.depot).filter((s) => !s.amr && !s.reservedBy && (charger == null || s.charger === charger));

  function removeWaiter(amrId) {
    for (const c of Object.values(m.cells)) c.waiters = c.waiters.filter((w) => w.amr !== amrId);
    for (const p of Object.values(m.pockets)) p.waiters = p.waiters.filter((w) => w.amr !== amrId);
    for (const s of Object.values(m.qh)) s.waiters = s.waiters.filter((w) => w.amr !== amrId);
  }
  const sortWaiters = (ws) => ws.sort((a, b) => a.prio - b.prio || a.t - b.t || (a.amr < b.amr ? -1 : 1));

  function canEnterCell(to, amrId, originCell) {
    const c = m.cells[to];
    if (!accepting(c) || c.slot || c.reservedBy) return false;
    // C07 출구 용량 (docs/15 4절): 신규품(처분 없음)은 검사 뒤 NG가 나와도 갈 곳(빈 포켓 + 빈 QH)이 하나는 있을 때만 진입
    if (to === 'C07' && m.cfg.c07ExitGuard && !m.products[m.amrs[amrId].productId]?.qc && freeBuffers().length === 0) return false;
    const ws = sortWaiters([...c.waiters]);
    return !ws.length || ws[0].amr === amrId;
  }

  function reserve(id, amrId) {
    if (isCell(m, id)) { m.cells[id].reservedBy = amrId; touchCell(m, m.cells[id]); }
    else if (isPocket(m, id)) m.pockets[id].reservedBy = amrId;
    else if (id === 'JCS') m.jcs.reservedBy = amrId;
    else if (isDepot(id)) m.depot[id].reservedBy = amrId;
    else if (isQh(m, id)) m.qh[id].reservedBy = amrId;
    else if (id === 'QZ') m.qz.reservedBy = amrId;
  }

  // C10 칸 고르기: 충전이 필요하면 빈 충전 베이, 아니면 빈 대기 칸 (칸 번호 순)
  function pickDepotSlot(amr) {
    const wantCharge = socNow(amr) < B.opportunistic;
    return (wantCharge ? freeSlots(true)[0] : null) ?? freeSlots(false)[0] ?? freeSlots(null)[0];
  }

  // ── 이동 ─────────────────────────────
  function depart(amrId, to) {
    const amr = m.amrs[amrId], from = amr.at;
    if (to === 'C10') { const s = pickDepotSlot(amr); if (!s) throw new Error('C10 빈 칸 없음'); to = s.id; reserve(to, amrId); }
    if (amr.productId && (isDepot(to) || to === 'JCS')) throw new Error(`적재 AMR(${amrId})은 ${to}에 들어갈 수 없음`);
    removeWaiter(amrId);
    stopCharge(amr); settle(amr);
    const path = routeBetween(from, to, m.cfg.parallel);
    const fromDock = isCell(m, from) || from === 'JCS' || from === 'QZ';
    const tReady = m.now + (fromDock ? Math.round(m.cfg.amr.unlockS * 1000) : 0);
    const plan = planPath(m, path, tReady, (e) => (e.kind === 'lane' ? m.cfg.amr.speedLane : m.cfg.amr.cellSpeed));
    pruneTraffic(m);
    amr.soc = Math.max(0, amr.soc - pathLength(network(m.cfg.parallel), path) * perMeter);
    const pose = amrPose(m, amr, m.now);
    amr.motion = { pts: plan.pts, h0: pose.heading };
    const toDock = isCell(m, to) || to === 'JCS' || to === 'QZ';
    const arriveAt = plan.arrive + (toDock ? Math.round(m.cfg.amr.alignS * 1000) : 0);
    // 출발지를 비우는 시각: 셀·JCS는 입구 노드를 지날 때, 포켓·C10 칸은 첫 간선을 지날 때
    const outIdx = fromDock ? path.indexOf(from === "QZ" ? "QHZ:in" : `${from}:in`) : 1;   // QZ 리프트는 QHZ 구역 입구로 나감
    const leaveAt = plan.pts[outIdx].t;
    amr.to = to; amr.waitFor = null; amr.blockedSince = null; amr.stallLogged = false;
    amr.mv = { t0: m.now, ready: tReady, depart: plan.depart, arrive: plan.arrive, arriveAt };   // 이송 구간 경계 (세부 시간 분해)
    setAmrState(m, amr, 'MOVING');
    if (amr.productId) m.products[amr.productId].at = 'transit';
    const fromCell = isCell(m, from) ? m.cells[from] : null;
    if (fromCell) {
      // 셀 슬롯은 이탈을 시작하는 순간 다음 AMR이 예약할 수 있다 (입구 구간은 교통 예약으로 이탈이 끝날 때까지 점유)
      fromCell.slot = null; fromCell.leaving = { amr: amrId, until: leaveAt };
      if (!fromCell.fault && !fromCell.stopped) setCellState(m, fromCell, 'IDLE');
      touchCell(m, fromCell);
    }
    if (fromCell || isBuffer(m, from) || from === 'JCS' || from === 'QZ' || isDepot(from)) K.at(leaveAt, 'SLOT_FREE', { node: from, amr: amrId });
    K.at(arriveAt, 'AMR_ARRIVE', { amr: amrId, to });
    K.log('AMR_DEPART', { amr: amrId, from, to, wo: amr.woId, depart: plan.depart, arrive: arriveAt, waitMs: plan.depart - tReady });
    if (fromCell) { serveWaiters(from); if (from === 'C01') queueRelease(); }
  }

  function onArrive(_K, { amr: amrId, to }) {
    const amr = m.amrs[amrId];
    // 이송 중 구동 오류 (SC-3): 차로 위에서는 멈추지 않는 교통 모델이라 다음 정차 위치(목적지 도킹)에서 정지한다.
    // 목적지 예약은 그대로 유지 → 복구되면 도착 처리를 이어서 함 (그동안 그 셀은 비어 있고 뒤 AMR은 기다림)
    if (amr.haltPending && (!amr.haltPending.loaded || amr.productId)) { const h = amr.haltPending; amr.haltPending = null; startHalt(amr, h, to); return; }
    settle(amr);
    amr.at = to; amr.to = null;
    K.log('AMR_ARRIVE', { amr: amrId, at: to, wo: amr.woId });
    if (isCell(m, to)) {
      const c = m.cells[to], p = m.products[amr.productId];
      c.slot = amrId; c.reservedBy = null; setAmrState(m, amr, 'IN_CELL'); touchCell(m, c);
      p.at = to; p.history.push(to);
      const c07 = p.history.filter((h) => h === 'C07').length;
      if (c07 > m.cfg.quality.maxRework + 3) throw new Error(`재작업 무한 반복: ${p.woId} C07 방문 ${c07}회`);   // 재작업 한도 + 재검사(RECHECK) 여유
      onDocked(K, c);
    } else if (isPocket(m, to)) {
      const pk = m.pockets[to]; pk.amr = amrId; pk.reservedBy = null; setAmrState(m, amr, 'IN_POCKET');
      m.products[amr.productId].at = to; m.stats.pocketUses++;
      tryDepart(amrId);
    } else if (isQh(m, to)) {   // 품질 보류 칸: HOLD면 수동 판정까지 대기, 목적지 대기(WAIT)면 바로 다시 시도
      const s = m.qh[to]; s.amr = amrId; s.reservedBy = null; setAmrState(m, amr, 'IN_QH');
      const p = m.products[amr.productId]; p.at = to; m.stats.bufferUses++;
      K.log('QH_IN', { amr: amrId, slot: to, wo: amr.woId, qc: p.qc });
      tryDepart(amrId);
    } else if (to === 'QZ') {   // 격리 하역 리프트: 하역 시간 뒤 제품 격리 랙으로 → 빈 AMR은 C10
      m.qz.amr = amrId; m.qz.reservedBy = null; setAmrState(m, amr, 'UNLOAD');
      const p = m.products[amr.productId], ms = Math.max(1, Math.round(m.cfg.time['qz.unload'] * 1000));
      p.at = 'lift:QZ'; m.qz.unload = { amr: amrId, wo: amr.woId, t0: m.now, ms };
      K.log('QZ_UNLOAD', { amr: amrId, wo: amr.woId });
      K.after(ms, 'QZ_UNLOADED', { amr: amrId });
    } else if (to === 'JCS') {
      m.jcs.amr = amrId; m.jcs.reservedBy = null;
      startSwap(amr, amr.purpose);
    } else {   // C10 칸
      const s = m.depot[to]; s.amr = amrId; s.reservedBy = null;
      amr.idleSince = m.now; amr.purpose = null; setAmrState(m, amr, 'IDLE');
      if (amr.excluded?.reason === 'inspect' && !amr.excluded.inspecting) startInspect(amr);
      if (s.charger && amr.soc < 100) startCharge(amr);
      assignChargers();
      queueRelease();
    }
  }

  const needCharge = () => Object.values(m.amrs)
    .filter((a) => a.state === 'IDLE' && isDepot(a.at) && !m.depot[a.at].charger && (socNow(a) < B.opportunistic || a.excluded?.reason === 'charge'))
    .sort((a, b) => (b.excluded?.reason === 'charge') - (a.excluded?.reason === 'charge') || socNow(a) - socNow(b) || (a.id < b.id ? -1 : 1));

  // 빈 충전 베이가 있으면 C10 대기 칸에서 SOC가 가장 낮은 AMR을 보낸다 (기회 충전).
  // 충전이 끝난 AMR이 베이를 차지하고 있으면 대기 칸으로 비키게 한다 (비킨 뒤 SLOT_FREE에서 다시 배정).
  function assignChargers() {
    for (const bay of freeSlots(true)) {
      const cand = needCharge()[0];
      if (!cand) return;
      reserve(bay.id, cand.id); depart(cand.id, bay.id);
    }
    if (!needCharge().length) return;
    for (const bay of Object.values(m.depot).filter((s) => s.charger && s.amr)) {
      const a = m.amrs[bay.amr], wait = freeSlots(false)[0];
      // 비키는 동안 칸 2개를 잡으므로 빈 칸이 하나 더 있을 때만 (C10으로 돌아오는 AMR이 빈 칸을 못 찾는 일 방지)
      if (!wait || freeSlots(null).length < 2 || a.state !== 'IDLE' || a.charging || socNow(a) < B.opportunistic) continue;
      reserve(wait.id, a.id); depart(a.id, wait.id);
      K.log('CHARGER_YIELD', { amr: a.id, bay: bay.id, to: wait.id });
    }
  }

  function onChargeFull(_K, { amr: amrId, tok }) {
    const amr = m.amrs[amrId];
    if (amr.chargeTok !== tok) return;
    settle(amr); amr.soc = 100; amr.charging = false; amr.chargeTok++; touchAmr(m, amr);
    K.log('CHARGE_FULL', { amr: amrId });
    if (amr.excluded?.reason === 'charge') include(amr.id, 'charged');
    assignChargers();   // 충전이 필요한 AMR이 있으면 베이를 비워 준다
  }

  function onQzUnloaded(_K, { amr: amrId }) {
    const amr = m.amrs[amrId], p = m.products[amr.productId];
    m.qz.unload = null;
    finishProduct(amr, p, 'SCRAPPED');
    setAmrState(m, amr, 'IN_CELL');
    tryDepart(amrId);
  }

  // 작업이 끝난 AMR을 다음 목적지로 (예약 실패 시 BLOCKED)
  function tryDepart(amrId) {
    const amr = m.amrs[amrId], from = amr.at;
    if (amr.state === 'MOVING' || amr.halt || amr.state === 'UNLOAD') return false;
    if (isCell(m, from)) {
      const c = m.cells[from];
      if (c.op || c.pendingStart || c.stopped || c.holdOut) return false;
    }
    const p = m.products[amr.productId ?? amr.lastProductId];
    if (amr.productId && p.qc === 'pending') return false;   // QDE 판단 → OCS 승인 대기 (승인되면 applyDisposition이 다시 부름)
    if (isQh(m, from) && amr.productId && p.qc === 'hold') return false;   // 수동 판정 대기 (HOLD 유지 — 자동 처분 없음)
    const parked = isBuffer(m, from) && amr.nextDest;
    const origin = parked ? amr.pocketFrom : from;
    let to = parked ? amr.nextDest : nextDestination(m, p, from);
    if (!to) throw new Error(`경로 없음: ${amrId} @ ${from} (qc=${p?.qc})`);
    if (!amr.productId) { depart(amrId, to); return true; }   // 빈 AMR → C10
    if (to === 'QH' && isQh(m, from)) { amr.nextDest = null; return false; }   // 이미 QH 칸에 있음
    if (to === 'QH' || to === 'QZ') {   // 품질 구역: 빈 칸(리프트)을 예약해 이동, 없으면 버퍼 대피 또는 대기
      const slot = to === 'QH' ? freeQh()[0]?.id : holderOf('QZ') ? null : 'QZ';
      if (slot) { reserve(slot, amrId); amr.nextDest = null; depart(amrId, slot); return true; }
    } else {
      const unit = (unitsOf(to) ?? [to]).find((id) => canEnterCell(id, amrId, origin));
      if (unit) { reserve(unit, amrId); amr.nextDest = null; depart(amrId, unit); return true; }
    }
    // 목적지에 바로 못 들어감 → C07 NG 처분(또는 C07·C08 교환)이면 빈 버퍼로 대피 (C07을 비워 다음 제품을 받음)
    if (!isBuffer(m, from) && (usesPocket(m, from, to) || (from === 'C07' && NG_WAIT.has(p.qc)))) {
      const b = freeBuffers(to === 'C08' || to === 'C07' ? 'pocket' : 'qh')[0];
      if (b) {
        reserve(b.id, amrId); amr.nextDest = to; amr.pocketFrom = from;
        K.log(isPocket(m, b.id) ? 'POCKET_USE' : 'BUFFER_USE', { amr: amrId, pocket: b.id, from, to, wo: amr.woId });
        depart(amrId, b.id); return true;
      }
    }
    if (to === 'QH' || to === 'QZ') {
      if (amr.state !== 'BLOCKED' && !isBuffer(m, from)) { amr.waitFor = to; amr.blockedSince = m.now; setAmrState(m, amr, 'BLOCKED'); if (isCell(m, from)) setCellState(m, m.cells[from], 'BLOCKED'); K.log('AMR_BLOCKED', { amr: amrId, at: from, waitFor: to, wo: amr.woId }); }
      amr.waitFor = to;
      return false;
    }
    const prio = entryPriority(m, isBuffer(m, from) ? 'PK' : from, to);
    for (const ws of (unitsOf(to) ?? [to]).map(waitersOf)) if (ws && !ws.some((w) => w.amr === amrId)) ws.push({ amr: amrId, prio, t: m.now });
    if (isBuffer(m, from)) { amr.waitFor = to; return false; }   // 버퍼에서 대기 (상태는 IN_POCKET·IN_QH 유지)
    if (amr.state !== 'BLOCKED') {
      amr.waitFor = to; amr.blockedSince = m.now; setAmrState(m, amr, 'BLOCKED');
      if (isCell(m, from)) setCellState(m, m.cells[from], 'BLOCKED');
      K.log('AMR_BLOCKED', { amr: amrId, at: from, waitFor: to, wo: amr.woId });
    }
    return false;
  }

  function serveWaiters(id) {
    const ws = waitersOf(id);
    if (ws) for (const w of sortWaiters([...ws])) { if (holderOf(id)) break; tryDepart(w.amr); }
    if (isBuffer(m, id) || id === 'C07' || id === 'C08') {
      for (const a of Object.values(m.amrs)) if (a.state === 'BLOCKED' && freeBuffers().length) tryDepart(a.id);
    }
    if (isQh(m, id) || id === 'QZ') {   // 품질 구역이 비면 그곳을 기다리던 AMR (막힘·버퍼 대기)
      for (const a of Object.values(m.amrs).sort((x, y) => (x.id < y.id ? -1 : 1))) if ((a.waitFor === 'QH' || a.waitFor === 'QZ' || a.nextDest === 'QH' || a.nextDest === 'QZ') && a.state !== 'MOVING') tryDepart(a.id);
    }
  }

  function onSlotFree(_K, { node, amr: amrId }) {
    if (isCell(m, node)) { const c = m.cells[node]; if (c.leaving?.amr === amrId) { c.leaving = null; touchCell(m, c); } }
    else if (isPocket(m, node)) { if (m.pockets[node].amr === amrId) m.pockets[node].amr = null; }
    else if (isQh(m, node)) { if (m.qh[node].amr === amrId) m.qh[node].amr = null; }
    else if (node === 'QZ') { if (m.qz.amr === amrId) m.qz.amr = null; }
    else if (node === 'JCS') { if (m.jcs.amr === amrId) m.jcs.amr = null; }
    else if (isDepot(node)) { if (m.depot[node].amr === amrId) m.depot[node].amr = null; if (m.depot[node].charger) assignChargers(); }
    serveWaiters(node);
    if (node === 'C01' || node === 'JCS') queueRelease();
  }

  // ── 투입 배차 ─────────────────────────────
  function queueRelease() {
    if (m.releaseQueued) return;
    m.releaseQueued = true;
    K.after(0, 'RELEASE_CHECK', {}, 9);
  }

  const currentLot = () => m.lots.find((l) => l.released < l.qty) ?? null;
  // 투입 후보: JCS에서 교체를 마친 AMR 먼저, 그다음 SOC가 높은 순 (차량을 돌려 써서 충전할 틈을 만든다), 같으면 ID 순
  const idleAmrs = () => Object.values(m.amrs).filter((a) => a.state === 'IDLE' && !a.excluded && (isDepot(a.at) || a.at === 'JCS'))
    .map((a) => ({ a, soc: Math.floor(socNow(a)) }))
    .sort((x, y) => (x.a.at === 'JCS' ? 0 : 1) - (y.a.at === 'JCS' ? 0 : 1) || y.soc - x.soc || (x.a.id < y.a.id ? -1 : 1))
    .map((x) => x.a);
  const rackHas = (type) => Object.values(m.fixtures).some((f) => f.rack && f.type === type);

  // WIP 상한 = min(wipCap, 쓸 수 있는 AMR − 예비) — 정지·운행 제외 AMR은 빼고 센다 (P9)
  // P12: QH에서 수동 판정을 기다리는(HOLD) AMR도 뺀다 — 보류가 늘면 투입이 자동으로 줄어듦
  const holdAmrs = () => Object.values(m.amrs).filter((a) => a.productId && m.products[a.productId].qc === 'hold').length;
  const wipCapNow = () => Math.min(m.cfg.wipCap, Object.values(m.amrs).filter((a) => !a.excluded && !a.halt).length - m.cfg.amr.reserve - holdAmrs());

  function tryRelease() {
    m.releaseQueued = false;
    // 멈춘 이유를 시간 가중으로 남긴다 (setReleaseWait) — 병목 분류: WIP_CAP(WIP 상한) · AMR_CAP(가용 AMR로 정해진 상한) · NO_IDLE_AMR(C10 대기 AMR 부족)
    //   · C01_BUSY(첫 셀 점유) · SOC(충전 부족) · JCS(변형지그 교체) · NO_FIXTURE · NO_LOT · HOLD(정지·투입 보류)
    const stop = (reason) => { setReleaseWait(m, reason); };
    if (m.halted || m.feedHold || m.sysHold) return stop('HOLD');
    for (;;) {
      const lot = currentLot();
      if (!lot) return stop('NO_LOT');
      const cap = wipCapNow();
      if (inProcessCount(m) >= cap) return stop(cap < m.cfg.wipCap ? 'AMR_CAP' : 'WIP_CAP');
      const idle = idleAmrs();
      if (idle.length <= m.cfg.amr.reserve) return stop('NO_IDLE_AMR');
      const ready = idle.filter((a) => socNow(a) >= B.releaseNeed);
      const match = ready.find((a) => fixtureTypeOf(m, a) === lot.type);
      if (match) {
        if (!canEnterCell('C01', match.id, null)) return stop('C01_BUSY');
        releaseWo(lot, match); continue;
      }
      if (!rackHas(lot.type)) return stop('NO_FIXTURE');
      const staged = idle.find((a) => a.at === 'JCS');
      if (staged) { startSwap(staged, lot.type); return stop('JCS'); }
      if (holderOf('JCS')) return stop('JCS');
      const a = ready.find((x) => isDepot(x.at) && fixtureTypeOf(m, x) !== lot.type);
      if (!a) return stop(ready.length ? 'JCS' : 'SOC');
      a.purpose = lot.type; reserve('JCS', a.id); depart(a.id, 'JCS');
      K.log('JCS_REQUEST', { amr: a.id, product: lot.type });
      return stop('JCS');
    }
  }

  function releaseWo(lot, amr) {
    touchWip(m);
    const n = Object.keys(m.wos).length + 1, woId = `WO-${pad(n, 4)}`, pId = `P-${pad(n, 4)}`;
    const fxId = m.mainJigs[amr.mainJigId].fixtureId;
    m.products[pId] = { id: pId, woId, type: lot.type, fixtureId: fxId, stage: 'RELEASED', at: 'transit', defects: [], reworkCount: 0, history: [], qc: null };
    m.wos[woId] = { id: woId, lotId: lot.id, type: lot.type, state: 'IN_PROCESS', productId: pId, amrId: amr.id, tRelease: m.now, tDone: null, pacc: {} };   // pacc: 리드타임 분해 (AMR_* 적재 AMR 단계 · WORK 셀 정미 작업)
    lot.released++; if (lot.state === 'WAIT') { lot.state = 'RUN'; lot.tStart = m.now; }
    amr.productId = pId; amr.lastProductId = pId; amr.woId = woId;
    m.stats.released++;
    K.log('WO_RELEASE', { wo: woId, lot: lot.id, product: lot.type, amr: amr.id, fixture: fxId, soc: Math.round(socNow(amr)) });
    reserve('C01', amr.id); depart(amr.id, 'C01');
  }

  // 교체 시작: 화면의 JCS 갠트리가 이 기록(시작 시각·전후 종류)으로 교체 동작을 시각에 맞춰 재생한다
  function startSwap(amr, type) {
    const ms = Math.round(m.cfg.jcs.swapS * 1000);
    amr.purpose = type; setAmrState(m, amr, 'SWAP');
    m.jcs.swap = { amr: amr.id, t0: m.now, ms, from: fixtureTypeOf(m, amr), to: type };
    K.after(ms, 'JCS_DONE', { amr: amr.id, type });
  }

  function onJcsDone(_K, { amr: amrId, type }) {
    const amr = m.amrs[amrId], mj = m.mainJigs[amr.mainJigId], old = m.fixtures[mj.fixtureId];
    const nu = Object.values(m.fixtures).filter((f) => f.rack && f.type === type).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (!nu) throw new Error(`JCS 랙에 ${type} 변형지그 없음`);
    old.mainJigId = null; old.rack = true;
    nu.rack = false; nu.mainJigId = mj.id; mj.fixtureId = nu.id;
    m.stats.swaps++; m.jcs.swap = null;
    amr.purpose = null; amr.idleSince = m.now; setAmrState(m, amr, 'IDLE');
    K.log('FIXTURE_SWAP', { amr: amrId, from: old.id, to: nu.id });
    queueRelease();
  }

  function finishProduct(amr, p, result) {
    const wo = m.wos[p.woId], lot = m.lots.find((l) => l.id === wo.lotId);
    touchWip(m);
    p.stage = result; p.at = result === 'SHIPPED' ? 'rack:C09-SHIP' : amr.at === 'QZ' ? 'rack:QZ' : 'rack:C08-QUARANTINE';
    p.qc = result === 'SHIPPED' ? p.qc : 'quarantined';
    wo.state = result === 'SHIPPED' ? 'COMPLETED' : 'SCRAPPED'; wo.tDone = m.now;
    amr.productId = null; amr.woId = null;
    // 리드타임 분해 마감: 지금까지의 AMR·셀 구간을 이 작업지시에 닫는다 (이후 구간은 빈 AMR 몫)
    touchAmr(m, amr); if (isCell(m, amr.at)) touchCell(m, m.cells[amr.at]);
    if (result === 'SHIPPED') for (const [k, v] of Object.entries(wo.pacc)) m.stats.leadParts[k] = (m.stats.leadParts[k] ?? 0) + v;
    m.stats.finished++; m.stats.leadAllSum += m.now - wo.tRelease;   // 출하 + 격리 모두 (리틀 법칙 검증: 산출률 = WIP ÷ 체류시간)
    if (result === 'SHIPPED') {
      lot.done++; m.stats.shipped++; m.stats.shippedBy[p.type] = (m.stats.shippedBy[p.type] ?? 0) + 1;
      m.stats.escaped += p.defects.filter((d) => !d.fixed).length ? 1 : 0;
      m.stats.leadSum += m.now - wo.tRelease;
    } else {
      lot.scrapped++; m.stats.scrapped++;
      if (m.cfg.replaceScrap) {
        const last = m.lots[m.lots.length - 1];
        if (last.type === p.type && last.state !== 'DONE') last.qty++;
        else m.lots.push({ id: nextLotId(m), type: p.type, qty: 1, released: 0, done: 0, scrapped: 0, state: 'WAIT', tStart: null, tDone: null, replacement: true });
      }
    }
    if (lot.done + lot.scrapped >= lot.qty && lot.released >= lot.qty) { lot.state = 'DONE'; lot.tDone = m.now; }
    K.log(result === 'SHIPPED' ? 'WO_COMPLETE' : 'WO_SCRAP', { wo: wo.id, product: p.type, rework: p.reworkCount });
    queueRelease();
  }

  // ── 교착 감시 (docs/05 8절) ─────────────────────────────
  function watchdog() {
    const D = m.cfg.deadlock;
    K.after(Math.round(D.watchdogS * 1000), 'WATCHDOG', {}, 8);
    for (const a of Object.values(m.amrs)) {
      if (a.state === 'BLOCKED' && !a.stallLogged && m.now - a.blockedSince >= D.stallS * 1000) {
        a.stallLogged = true; m.stalls++;
        K.log('STALL', { amr: a.id, at: a.at, waitFor: a.waitFor, s: (m.now - a.blockedSince) / 1000 });
      }
    }
    const edge = {};
    for (const a of Object.values(m.amrs)) {
      if (a.state !== 'BLOCKED') continue;
      const h = waitHolder(a.waitFor);
      if (h && m.amrs[h].state === 'BLOCKED') edge[a.id] = h;
    }
    const cycles = [], seen = new Set();
    for (const start of Object.keys(edge).sort()) {
      if (seen.has(start)) continue;
      const path = []; let cur = start;
      while (cur && !seen.has(cur) && !path.includes(cur)) { path.push(cur); cur = edge[cur]; }
      if (cur && path.includes(cur)) cycles.push(path.slice(path.indexOf(cur)).sort());
      path.forEach((x) => seen.add(x));
    }
    for (const d of m.deadlocks.filter((x) => !x.resolved)) {
      if (!cycles.some((c) => c.join() === d.amrs.join())) {
        d.resolved = true; d.tResolved = m.now;
        K.log('DEADLOCK_RESOLVED', { amrs: d.amrs, stage: d.stage });
        if (d.stage >= 2) { m.sysHold = false; queueRelease(); }
      }
    }
    for (const c of cycles) {
      let d = m.deadlocks.find((x) => !x.resolved && x.amrs.join() === c.join());
      if (!d) {
        d = { t: m.now, amrs: c, nodes: c.map((id) => ({ amr: id, at: m.amrs[id].at, waitFor: m.amrs[id].waitFor })), stage: 0, resolved: false };
        m.deadlocks.push(d);
        K.log('DEADLOCK', { amrs: c, nodes: d.nodes });
      }
      recover(d);
    }
  }

  function recover(d) {
    if (d.stage < 1) {
      d.stage = 1;
      const order = [...d.amrs].sort((a, b) => (m.amrs[a].productId ? 1 : 0) - (m.amrs[b].productId ? 1 : 0) || (a < b ? 1 : -1));
      const pk = freeBuffers()[0];
      if (pk) {
        const a = m.amrs[order[0]];
        if (isCell(m, a.at) && a.productId) {
          a.nextDest = a.waitFor; a.pocketFrom = a.at;
          reserve(pk.id, a.id); depart(a.id, pk.id);
          K.log('DEADLOCK_RECOVER', { stage: 1, amr: a.id, pocket: pk.id });
          return;
        }
      }
    }
    if (d.stage < 2) {
      d.stage = 2; m.sysHold = true;
      K.log('DEADLOCK_RECOVER', { stage: 2, action: 'FEED_HOLD(system)' });
      return;
    }
    if (d.stage < 3 && m.now - d.t >= m.cfg.deadlock.unresolvedS * 1000) {
      d.stage = 3; m.halted = true;
      K.log('DEADLOCK_UNRESOLVED', { amrs: d.amrs });
    }
  }

  // ── AMR 정지·운행 제외 (P9 SC-3 · OCS AMR_EXCLUDE/AMR_INCLUDE) ─────────────
  function startHalt(amr, h, to = null) {
    amr.faulty = !!m.cfg.amrOps.haltCodes[h.code]?.recurS;   // 점검 전까지 같은 이상이 다시 날 수 있음
    amr.halt = { code: h.code, since: m.now, until: m.now + Math.round(h.sec * 1000), at: to ?? amr.at, arriving: to, prev: amr.state };
    setAmrState(m, amr, 'HALT'); m.stats.amrHalts++;
    K.after(Math.round(h.sec * 1000), 'AMR_RECOVER', { amr: amr.id });
    K.log('AMR_HALT', { amr: amr.id, at: amr.halt.at, code: h.code, sec: h.sec, wo: amr.woId });
  }
  // nextTrip: 지금 서 있으면 다음 이송(도착 직후)에 정지 — 시나리오가 '이송 중 정지'를 확실히 재현하도록
  function onHalt(_K, { amr: amrId, sec, code, recur, nextTrip }) {
    const amr = m.amrs[amrId];
    if (amr.halt || amr.haltPending) return;
    // 그사이 점검을 받았거나, 점검을 위해 운행 제외된 뒤(점검 전까지 저부하 운행 — 가정, P14-A에서 경로가 길어져 명시)면 재발 없음
    if (recur && (!amr.faulty || amr.excluded?.reason === 'inspect')) return;
    if (amr.state === 'MOVING' || nextTrip) { amr.haltPending = { sec, code, loaded: !!nextTrip }; K.log('AMR_HALT_PENDING', { amr: amrId, to: amr.to, code }); }
    else startHalt(amr, { sec, code });
  }
  function onRecover(_K, { amr: amrId }) {
    const amr = m.amrs[amrId], h = amr.halt;
    if (!h) return;
    amr.halt = null;
    K.log('AMR_RECOVER', { amr: amrId, at: h.at, haltS: Math.round((m.now - h.since) / 1000) });
    const recur = m.cfg.amrOps.haltCodes[h.code]?.recurS;
    if (amr.faulty && recur) K.after(Math.round(recur * 1000), 'AMR_HALT', { amr: amrId, sec: Math.round((h.until - h.since) / 1000), code: h.code, recur: true });
    if (h.arriving) { amr.state = 'MOVING'; onArrive(K, { amr: amrId, to: h.arriving }); return; }   // 정지 해제 즉시 도착 처리 (0초 구간 — 분해 대상 아님)
    setAmrState(m, amr, h.prev);
    if (amr.excluded?.reason === 'inspect' && !amr.excluded.inspecting && amr.state === 'IDLE' && isDepot(amr.at)) startInspect(amr);
    if (amr.state === 'IN_CELL' || amr.state === 'IN_POCKET' || amr.state === 'BLOCKED') tryDepart(amrId);
    queueRelease();
  }
  function onSetSoc(_K, { amr: amrId, soc }) {
    const amr = m.amrs[amrId];
    settle(amr); amr.soc = soc;
    K.log('AMR_SOC', { amr: amrId, soc });
    if (amr.charging) { amr.chargeTok++; startCharge(amr); }
  }
  // 운행 제외: 투입 배차에서 뺀다. 지금 싣고 있는 제품은 끝까지 운반(탑재형 — 제품을 다른 AMR로 옮길 수 없음).
  //   reason 'inspect': C10에 돌아오면 점검(inspectS) 뒤 자동 복귀 · 'charge': 완충 뒤 자동 복귀 · 'manual': 복귀 명령까지
  function exclude(amrId, reason) {
    const amr = m.amrs[amrId];
    amr.excluded = { reason, since: m.now, inspecting: false }; touchAmr(m, amr);
    K.log('AMR_EXCLUDE', { amr: amrId, reason });
    if (reason === 'inspect' && amr.state === 'IDLE' && isDepot(amr.at)) startInspect(amr);
    if (reason === 'charge' && amr.state === 'IDLE' && isDepot(amr.at)) assignChargers();
  }
  function include(amrId, why = 'command') {
    const amr = m.amrs[amrId];
    if (!amr.excluded) return;
    amr.excluded = null; touchAmr(m, amr);
    K.log('AMR_INCLUDE', { amr: amrId, why });
    queueRelease();
  }
  function startInspect(amr) {
    amr.excluded.inspecting = true;
    K.after(Math.round(m.cfg.amrOps.inspectS * 1000), 'AMR_INSPECT_DONE', { amr: amr.id, since: amr.excluded.since });
    K.log('AMR_INSPECT', { amr: amr.id });
  }
  function onInspectDone(_K, { amr: amrId, since }) {
    const amr = m.amrs[amrId];
    if (amr.excluded?.reason === 'inspect' && amr.excluded.since === since) { amr.faulty = false; include(amrId, 'inspected'); }
  }

  // 초기 충전 (C10 충전 베이에 놓인 AMR)
  function init() {
    for (const a of Object.values(m.amrs)) if (m.depot[a.at]?.charger && a.soc < 100) startCharge(a);
  }

  return {
    tryDepart, tryRelease, serveWaiters, finishProduct, queueRelease, watchdog, init, socNow, exclude, include, wipCapNow, holdAmrs, freeBuffers,
    handlers: {
      AMR_ARRIVE: onArrive, SLOT_FREE: onSlotFree, JCS_DONE: onJcsDone, CHARGE_FULL: onChargeFull,
      RELEASE_CHECK: () => tryRelease(), WATCHDOG: () => watchdog(),
      AMR_HALT: onHalt, AMR_RECOVER: onRecover, AMR_SOC: onSetSoc, AMR_INSPECT_DONE: onInspectDone, QZ_UNLOADED: onQzUnloaded,
    },
  };
}
