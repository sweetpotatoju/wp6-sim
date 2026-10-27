// 부품 보충 · 완성품 반출 물류 (C-9) — 지게차 2대. DOM 없음, 상태는 모델(m.material)에 plain data. 모두 시연용 가정(DEMO_PLACEHOLDER).
//   C01 부품 카트: 키팅 1회 = 1세트 소비. 재고가 low 이하가 되면 서쪽 지게차가 슈퍼마켓 랙 → C01 뒤로 보충(trip). 재고 0이면 C01 대기.
//   C09 출하 랙: 랙 2개를 번갈아 씀. 쓰는 랙이 cap대로 차면 다른 빈 랙으로 바꾸고, 동쪽 지게차가 찬 랙을 출하 셔터로 반출 → 빈 랙을 가져옴(trip).
//   두 랙이 모두 차 있으면 C09 언로딩 대기. 지게차는 셀 뒤 전용 통로(config/building.js FORKLIFTS)로만 다님 — AMR 경로와 분리.
export function createMaterial(K) {
  const m = K.m, C = () => m.cfg.material, T = (k) => Math.round(m.cfg.time[k] * 1000);
  const M = (m.material ??= {
    supply: { stock: m.cfg.material.supply.cap, trip: null, waiting: false },
    ship: { racks: [{ n: 0, away: false }, { n: 0, away: false }], active: 0, trip: null, waiting: false },
  });

  function startTrip(kind) {
    const trip = { kind, t0: m.now, ms: T(kind === 'supply' ? 'forklift.supply' : 'forklift.rackSwap') };
    (kind === 'supply' ? M.supply : M.ship).trip = trip;
    K.after(trip.ms, 'FORKLIFT_DONE', { kind }, 6);
    K.log('FORKLIFT_TRIP', { kind, ms: trip.ms, stock: M.supply.stock, racks: M.ship.racks.map((r) => r.n) });
  }

  // 셀 작업 시작 전 확인 (cell-machine.startOp) — false면 그 셀은 자재·랙을 기다린다(pendingStart)
  function canStart(cell) {
    if (cell.id === C().supply.cell) {
      if (M.supply.stock > 0) return true;
      if (!M.supply.waiting) { M.supply.waiting = m.now; K.log('SUPPLY_WAIT', { cell: cell.id }); }
      return false;
    }
    if (cell.id === C().ship.cell) {
      const R = M.ship.racks;
      if (R[M.ship.active].n < C().ship.cap) return true;
      const other = 1 - M.ship.active;
      if (!R[other].away && R[other].n < C().ship.cap) { M.ship.active = other; return true; }
      if (!M.ship.waiting) { M.ship.waiting = m.now; K.log('SHIP_RACK_WAIT', { cell: cell.id }); }
      return false;
    }
    return true;
  }
  // 키팅 시작 = 부품 1세트 소비
  function consume(cell) {
    if (cell.id !== C().supply.cell) return;
    M.supply.stock--;
    if (M.supply.stock <= C().supply.low && !M.supply.trip) startTrip('supply');
  }
  // 출하 랙에 제품 1대 (C09 'ship' 효과)
  function shipped() {
    const R = M.ship.racks, a = R[M.ship.active];
    a.n++;
    if (a.n >= C().ship.cap) {
      const other = 1 - M.ship.active;
      if (!R[other].away && R[other].n < C().ship.cap) M.ship.active = other;   // 빈 랙으로 바꿔 계속 언로딩
      if (!M.ship.trip) { a.away = true; startTrip('rackSwap'); }
    }
  }
  function onDone(_K, { kind }) {
    if (kind === 'supply') {
      M.supply.trip = null; M.supply.stock = C().supply.cap; m.stats.supplyTrips++;
      if (M.supply.waiting) { m.stats.supplyWaitMs += m.now - M.supply.waiting; M.supply.waiting = false; }
      K.log('SUPPLY_DONE', { stock: M.supply.stock });
      wake(C().supply.cell);
    } else {
      M.ship.trip = null; m.stats.rackSwaps++;
      const R = M.ship.racks, back = R.find((r) => r.away);
      if (back) { back.away = false; back.n = 0; }   // 빈 랙이 돌아옴
      const act = R[M.ship.active];
      if (act.n >= C().ship.cap && back) { M.ship.active = R.indexOf(back); act.away = true; startTrip('rackSwap'); }   // 그새 쓰던 랙도 찼으면 바꾸고 이어서 반출
      if (M.ship.waiting) { m.stats.shipWaitMs += m.now - M.ship.waiting; M.ship.waiting = false; }
      K.log('RACK_SWAP_DONE', { racks: M.ship.racks.map((r) => r.n) });
      wake(C().ship.cell);
    }
  }
  const wake = (id) => { const c = m.cells[id]; if (c?.pendingStart && c.slot) K.restoreCell(c); };

  return { canStart, consume, shipped, handlers: { FORKLIFT_DONE: onDone } };
}
