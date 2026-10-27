// 공장 건축물 데이터 (P14-A, docs/12 2절) — 벽·기둥·보행로·출입구·부대설비 평면 위치. DOM 없음.
// 화면(visualization/building.js)이 이 데이터로 그리고, tests/layout.mjs가 AMR 경로·셀·구역과 겹치지 않는지 검사한다.
// 모두 시연용 가정(DEMO_PLACEHOLDER) — 실제 건축 자료가 오면 P14-B에서 교체.
import { BUILDING } from './layout.js';

const X = BUILDING.w / 2, Z = BUILDING.d / 2;
export const WALL = { t: 0.25, h: 10, ridge: 12, curb: 1.2 };   // 벽 두께·처마·용마루·하부 콘크리트 높이

// 기둥: 외벽 선 6 m 간격 + 셀 뒤 유틸리티 구역 안쪽 줄(|z| = 15.5) 12 m 간격 — 공정·통로 영역 안에는 기둥 없음 (경간 방향 무주)
const COL = 0.45;
export const COLUMNS = [];
for (let x = -X; x <= X + 1e-9; x += 6) for (const z of [-Z + 0.3, Z - 0.3]) COLUMNS.push({ x: Math.min(X - 0.3, Math.max(-X + 0.3, x)), z, w: COL, d: COL, kind: 'wall' });
for (const z of [-14, -4, 4, 14]) for (const x of [-X + 0.3, X - 0.3]) COLUMNS.push({ x, z, w: COL, d: COL, kind: 'wall' });
for (let x = -36; x <= 36; x += 12) for (const z of [-15.5, 15.5]) COLUMNS.push({ x, z, w: COL, d: COL, kind: 'interior' });

// 보행로 (녹색) — 셀 뒤 두 줄 + 동쪽 외벽 쪽 연결 (AMR 통로를 가로지르지 않는 순환 보행로)
export const WALKWAYS = [
  { id: 'WALK-N', x: -1, z: -14.5, w: 80, d: 1.0 }, { id: 'WALK-S', x: -1, z: 14.5, w: 80, d: 1.0 },
  { id: 'WALK-E', x: 40.5, z: 0, w: 1.0, d: 30 },
];

// 출입구 (셔터 4 · 비상구 4) — side: 'N'|'S'|'E'|'W', at: 그 벽을 따라 위치
export const DOORS = [
  { id: 'SH-IN', kind: 'shutter', side: 'W', at: -9, w: 4.6, label: '자재 입고' },
  { id: 'SH-OUT', kind: 'shutter', side: 'E', at: 9, w: 4.6, label: '완성품 출하' },
  { id: 'SH-QZ', kind: 'shutter', side: 'S', at: 7, w: 3.6, label: '격리품 반출' },
  { id: 'SH-EQ', kind: 'shutter', side: 'N', at: 26, w: 5.0, label: '설비 반입' },
  { id: 'EX-1', kind: 'exit', side: 'S', at: -28, w: 1.2 }, { id: 'EX-2', kind: 'exit', side: 'N', at: -36, w: 1.2 },
  { id: 'EX-3', kind: 'exit', side: 'N', at: 33, w: 1.2 }, { id: 'EX-4', kind: 'exit', side: 'S', at: 30, w: 1.2 },
];

// 구획·부대설비 평면 (x, z 중심 · w × d · h) — 건물 화면과 배치 검증 공용
const P = (id, kind, x, z, w, d, h, o = {}) => ({ id, kind, x, z, w, d, h, ...o });
export const PROPS = [
  P('OFFICE', 'office', 0, -17.6, 9, 3.4, 3.1, { label: 'OCS 운영실' }),
  P('MCC', 'cabinets', -21, -18.9, 20, 0.6, 2.1, { label: 'MCC 전기실 · 고압 주의' }),
  P('MCC-WALL', 'partition', -21, -18.0, 21, 0.15, 3.0, { label: '전기실 칸막이' }),
  P('UTIL', 'compressor', 15.5, -18.3, 8, 1.8, 1.9, { label: '공기 압축기 · 냉각기' }),
  P('SEALER-ST', 'tank', 30, -18.4, 4, 1.4, 2.0, { label: '실러 원액 저장' }),
  P('RACK-N', 'palletRack', -27, -16.6, 13.5, 1.1, 3.8, { label: '부품 공급 (슈퍼마켓)' }),
  P('RACK-S1', 'palletRack', -32.5, 16.6, 13.5, 1.1, 3.8, { label: '부품 보관' }),
  P('RACK-S2', 'palletRack', 24, 16.6, 13.5, 1.1, 3.8, { label: '부품 보관' }),
  P('FG', 'pallets', -14, 16.4, 6, 1.2, 1.2, { label: '완성품 적재' }),
  P('QZ-OUT', 'pallets', 7, 16.4, 4, 1.2, 1.0, { label: '격리품 반출 대기' }),
  P('C10-PANEL', 'cabinets', -32, 12.6, 4, 0.5, 1.8, { label: '충전기 판넬' }),
];

// 지게차 2대 (C-9, logistics/material.js) — 셀 뒤 전용 통로로만 다님 (AMR 경로와 분리). route: 주차 → 작업 위치 (꺾은선)
//   FL-W: 서쪽 입고 셔터 옆 주차 → 슈퍼마켓 랙 앞 → C01 뒤 부품 카트 보충 · FL-E: 동쪽 출하 셔터 옆 주차 → C09 뒤 출하 랙 반출
export const FORKLIFTS = [
  { id: 'FL-W', kind: 'supply', w: 1.2, d: 2.6, route: [[-39.5, -9], [-39.5, -12.8], [-24, -12.8]], label: '부품 보충 지게차' },
  { id: 'FL-E', kind: 'rackSwap', w: 1.2, d: 2.6, route: [[39.2, 9], [39.2, 12.8], [-17.5, 12.8]], label: '출하 랙 반출 지게차' },
];

// 높은 곳 설비 (평면 겹침 검사 제외 — 화면 레이어 utilitiesHigh)
export const OVERHEAD = {
  trayY: 4.6, pipeY: 5.2, ductY: 8.6,
  trays: [{ x: -1, z: -15.5, w: 78 }, { x: -1, z: 15.5, w: 78 }],      // 케이블 트레이 본선 (셀 뒤)
  pipes: [{ x: -1, z: -15.9, w: 78, color: 0x2f6fb5, label: '압축공기' }, { x: -1, z: 15.9, w: 78, color: 0x2f6fb5, label: '압축공기' }],
  ducts: [{ x: 1, z: -11.5, w: 12, label: '용접 흄 배기 (C03)' }],
};
export const BUILDING_SPEC = { ...BUILDING, wall: WALL, columns: COLUMNS, walkways: WALKWAYS, doors: DOORS, props: PROPS, overhead: OVERHEAD, forklifts: FORKLIFTS };

// 지게차 위치 = 시각의 함수 (화면·테스트 공용): 작업 중이면 갈 때 0~0.4 · 작업 0.4~0.6 ·돌아올 때 0.6~1, 아니면 주차
export function forkliftPose(f, trip, t) {
  const R = f.route, seg = R.slice(1).map((p, i) => Math.hypot(p[0] - R[i][0], p[1] - R[i][1])), L = seg.reduce((a, b) => a + b, 0);
  const u = trip ? Math.min(1, Math.max(0, (t - trip.t0) / trip.ms)) : 0;
  const s = (u < 0.4 ? u / 0.4 : u < 0.6 ? 1 : 1 - (u - 0.6) / 0.4) * L, back = u >= 0.6;
  let acc = 0;
  for (let i = 0; i < seg.length; i++) {
    if (s <= acc + seg[i] || i === seg.length - 1) {
      const k = seg[i] ? Math.min(1, (s - acc) / seg[i]) : 0, a = R[i], b = R[i + 1];
      const h = Math.atan2(b[0] - a[0], b[1] - a[1]) + (back ? Math.PI : 0);
      return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k, heading: trip ? h : Math.atan2(R[1][0] - R[0][0], R[1][1] - R[0][1]), loaded: !!trip && (f.kind === 'supply' ? u < 0.5 : u >= 0.5), working: !!trip };
    }
    acc += seg[i];
  }
  return { x: R[0][0], z: R[0][1], heading: 0, loaded: false, working: false };
}
