// 제품·레시피 데이터 — 코드에 제품 종류를 하드코딩하지 않는다 (docs/02 2절).
// 근거: 후드·도어 공용 작업 구성(IMG-3.2), 생산지시 후드·도어(IMG-5). 치수·점 수·경로 길이는 모두 시연용 가정값.
// fixture: 이 제품을 싣는 변형지그 종류. 레시피 값은 셀 작업 단계 시간(cells/sequences.js)과 P4 로봇 경로에 함께 쓰인다.

export const PRODUCTS = {
  HOOD: {
    id: 'HOOD', label: '후드', fixture: 'HOOD', size: { w: 1.55, d: 1.25 },
    parts: ['OUTER', 'INNER', 'SUB-1', 'SUB-2', 'REIN-LH', 'REIN-RH', 'RAIL'],
    recipe: {
      tackWelds: 8, mainWelds: 24,             // C03 가접·본용접 점 수
      sealPerimeter: 5.4, sealInner: [0.9, 0.9], // C04 실링 경로 (m): 둘레 + 내부 2줄 (IMG-4)
      hemLength: 5.2,                           // C05 헴 길이 (m)
      hinges: 2, boltsPerHinge: 2,              // C06 장착
    },
    assumed: true,
  },
  DOOR: {
    id: 'DOOR', label: '도어', fixture: 'DOOR', size: { w: 1.2, d: 0.95 },
    parts: ['OUTER', 'INNER', 'SUB-1', 'REIN-LH', 'REIN-RH'],
    recipe: {
      tackWelds: 6, mainWelds: 18,
      sealPerimeter: 4.1, sealInner: [0.6, 0.6],
      hemLength: 3.9,
      hinges: 2, boltsPerHinge: 3,
    },
    assumed: true,
  },
};
