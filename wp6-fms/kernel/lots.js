// 로트(생산지시) 순서 — 다음 투입 제품 변경 (OCS LOT_REORDER, docs/06 · SC-2). DOM 없음.
// 진행 중인 로트는 이미 투입한 수량까지만 남기고(분할), 남은 수량은 새 로트로 우선 로트 뒤에 붙인다.
// 이미 라인에 있는 제품은 그대로 흐르고(혼재 흐름), 다음 투입부터 우선 로트 제품이 들어간다 → 변형지그 교체는 기존 투입 로직(JCS)이 처리.
import { pad } from './model.js';

export const currentLot = (m) => m.lots.find((l) => l.released < l.qty) ?? null;
export const nextLotId = (m) => `LOT-${pad(Math.max(0, ...m.lots.map((l) => +l.id.slice(4))) + 1)}`;

export function reorderLot(m, lotId) {
  const lot = m.lots.find((l) => l.id === lotId), cur = currentLot(m);
  if (!lot || !cur || lot === cur || lot.released >= lot.qty) return null;
  let rest = null;
  if (cur.released > 0) {
    rest = { id: nextLotId(m), type: cur.type, qty: cur.qty - cur.released, released: 0, done: 0, scrapped: 0, state: 'WAIT', tStart: null, tDone: null, splitFrom: cur.id };
    cur.qty = cur.released;
    if (cur.done + cur.scrapped >= cur.qty) { cur.state = 'DONE'; cur.tDone = m.now; }
  }
  m.lots.splice(m.lots.indexOf(lot), 1);
  if (rest) m.lots.splice(m.lots.indexOf(cur) + 1, 0, lot, rest);
  else m.lots.splice(m.lots.indexOf(cur), 0, lot);
  return { lot: lot.id, before: cur.id, split: rest ? { from: cur.id, kept: cur.qty, rest: rest.id, qty: rest.qty } : null };
}
