// 제품·지그 위치 결정 — 모델 상태(소속)와 시각만으로 계산한다. 화면과 테스트가 같은 함수를 쓴다. DOM 없음.
// 제품은 소속(p.at)에 따라: AMR 위(셀·포켓·이동 중) / 그리퍼 / C05 해밍 지그 / 출하 랙 / 격리 랙.
import { amrPose } from './motion.js';
import { frameOf, frameToWorld } from '../config/layout.js';
import { baseOf } from '../config/parallel.js';
import { CELL_EQUIP, PRODUCT_Y } from '../config/cells.js';

export const DECK_Y = 0.9;            // AMR 상판 높이 (기존 amr.glb 지그 상판 0.9 m)
export const MAINJIG_H = 0.18, FIXTURE_H = 0.17;

export const carrierOf = (m, productId) => Object.values(m.amrs).find((a) => a.productId === productId) ?? null;

export function hemJigPose(cellId = 'C05') {
  const f = frameOf(cellId), hj = CELL_EQUIP[baseOf(cellId)].equip.find((e) => e.hemJig)?.hemJig;
  const w = frameToWorld(f, hj.lx, hj.lz);
  return { x: w.x, y: hj.y, z: w.z, heading: f.yaw + Math.PI };   // AMR 위와 같은 방향 (이재 중 회전 없음)
}

// 제품 위치 { x, y, z, heading, on } — on: 'amr' | 'gripper' | 'hemjig' | 'rack' | null
export function productPose(m, p, t) {
  const at = p.at ?? '';
  if (at.startsWith('hemjig:')) return { ...hemJigPose(at.split(':')[1]), on: 'hemjig' };
  if (at.startsWith('gripper:')) {
    // P3: 로봇 동작 전이라 AMR과 해밍 지그 사이 위쪽에 표시 (P4에서 그리퍼 TCP로 교체)
    const a = carrierOf(m, p.id), cell = at.split(':')[1];
    const ap = a ? amrPose(m, a, t) : { x: 0, z: 0, heading: 0 }, hj = hemJigPose(cell);
    return { x: (ap.x + hj.x) / 2, y: 1.9, z: (ap.z + hj.z) / 2, heading: ap.heading, on: 'gripper' };
  }
  if (at.startsWith('rack:')) return { x: 0, y: 0, z: 0, heading: 0, on: 'rack' };
  if (at === 'lift:QZ') {   // QZ 하역 리프트 (P12): AMR 위에서 들어 올림 (하역 시간 앞 절반)
    const a = carrierOf(m, p.id), u = m.qz?.unload ? Math.min(1, Math.max(0, (t - m.qz.unload.t0) / m.qz.unload.ms)) : 0;
    if (!a) return null;
    const ap = amrPose(m, a, t);
    return { x: ap.x, y: PRODUCT_Y + 0.7 * Math.min(1, 2 * u), z: ap.z, heading: ap.heading, on: 'lift', amr: a.id };
  }
  const a = carrierOf(m, p.id);
  if (!a) return null;
  const ap = amrPose(m, a, t);
  return { x: ap.x, y: PRODUCT_Y, z: ap.z, heading: ap.heading, on: 'amr', amr: a.id };
}
