// 셀 안 로봇·설비 배치 (P3) — DOM·three.js 없음. 근거: 구성도 IMG-1.3(셀 안 설비), docs/02 5절, docs/07 3절.
// 좌표는 셀 기준(lx = 줄 방향, lz = 통로 쪽 +, 원점 = 셀 중심 = AMR 도킹 위치). 로봇 대수·종류는 구성도, 위치·치수는 시연용 가정값.
// 로봇은 기본적으로 도킹한 AMR(셀 중심)을 바라본다. tool은 P3.5에서 Blender 형상으로 바뀌는 엔드이펙터 키.
// reach: 이 로봇의 툴 끝이 닿아야 하는 지점 (셀 기준, y = 높이). P3 테스트에서 팔 길이로 1차 확인, P4에서 IK로 전수 확인.

// 6축 팔 치수 (기존 arm6.glb·js/factory.js의 관절 계층 수치 — 코드 복사 없이 값만 참조)
export const ARM = { base: 0.4, shoulder: 0.42, upper: 1.1, fore: 0.9, flange: 0.13, tip: 0.17 };
export const PRODUCT_Y = 1.25;   // AMR 상판 + 메인지그 + 변형지그 위 제품 높이 (가정)

const R = (id, lx, lz, tool, opts = {}) => ({ id, lx, lz, tool, scale: 1, pedestal: 0.45, ...opts });
const E = (kind, lx, lz, w, d, h, opts = {}) => ({ kind, lx, lz, w, d, h, rot: 0, ...opts });
const P = (lx, lz, y = PRODUCT_Y) => ({ lx, lz, y });

export const CELL_EQUIP = {
  C01: {
    robots: [
      R('R01-1', -1.8, -0.5, 'vacuum', { scale: 1.1, reach: [P(-0.6, 0), P(0.4, 0), P(-3.0, -2.0, 1.1)] }),
      R('R01-2', 1.8, -0.5, 'finger', { assumed2nd: true, reach: [P(0.6, 0), P(-0.3, 0), P(2.9, -2.0, 1.0)] }),
    ],
    equip: [
      // 패널 카트: 외판·내판을 눕혀 쌓음 (구성도의 패널 랙을 로봇 도달 높이에 맞춘 가정 — 높은 랙 위칸은 팔이 닿지 않음)
      E('panelRack', -3.0, -2.0, 1.8, 1.4, 1.0, { label: '패널 카트 (외판·내판)', color: 0x2f9e57, pick: { y: 1.04 } }),
      E('partRack', 2.9, -2.0, 1.6, 1.2, 0.9, { label: '서브파트 카트', color: 0x2f6fb5, pick: { y: 0.94 } }),
      E('cabinet', 3.8, 2.6, 0.8, 0.6, 1.8, { label: '셀 컨트롤러' }),
    ],
  },
  C02: {
    robots: [
      R('R02-1', -1.8, -0.4, 'pusher', { reach: [P(-0.7, 0), P(0, -0.5)] }),
      R('R02-2', 1.8, -0.4, 'measure', { reach: [P(0.7, 0.5), P(0.7, -0.5), P(0, 0.5)] }),
    ],
    equip: [
      E('locator', 0, -1.7, 1.6, 0.3, 1.0, { label: '서보 로케이터' }),
      E('fixtureStand', -3.4, -2.4, 1.4, 1.0, 1.2, { label: '보조 거치대' }),
      E('cabinet', 3.8, -2.6, 0.8, 0.6, 1.8, { label: '측정 컨트롤러' }),
    ],
  },
  C03: {
    robots: [
      R('R03-1', -1.8, -0.3, 'spotgun', { scale: 1.15, reach: [P(-0.7, 0.5), P(-0.7, -0.5), P(0.2, 0), P(-2.9, -1.9, 1.2)] }),
      R('R03-2', 1.8, -0.3, 'spotgun', { scale: 1.15, reach: [P(0.7, 0.5), P(0.7, -0.5), P(-0.2, 0)] }),
    ],
    equip: [
      E('weldCtrl', -3.7, -2.7, 1.0, 0.7, 1.9, { label: '용접 컨트롤러 (전류·가압)' }),
      E('weldCtrl', 3.7, -2.7, 1.0, 0.7, 1.9, { label: '용접 컨트롤러' }),
      E('tipDresser', -2.9, -1.9, 0.4, 0.4, 1.2, { label: '팁 드레서' }),
      E('fumeHood', 0, -2.9, 3.2, 0.9, 2.6, { label: '흄 집진' }),
    ],
  },
  C04: {
    robots: [
      R('R04-1', -1.8, -0.3, 'nozzle', { scale: 1.15, reach: [P(-0.75, 0.6), P(-0.75, -0.6), P(0.75, 0.6), P(0.75, -0.6)] }),
      R('R04-2', 1.8, -0.3, 'nozzle', { scale: 1.15, reach: [P(0.75, 0.6), P(0.75, -0.6), P(-0.3, 0)] })   // 2대가 둘레를 반씩 (비드 검사 센서 일체형 노즐, 가정),
    ],
    equip: [
      E('sealerPump', -3.6, -2.6, 1.1, 0.9, 1.4, { label: '실러 펌프·드럼' }),
      E('nozzleClean', -2.9, -1.7, 0.4, 0.4, 1.1, { label: '노즐 클리닝' }),
      E('cabinet', 3.8, -2.6, 0.8, 0.6, 1.8, { label: '디스펜서 컨트롤러' }),
    ],
  },
  C05: {
    // 로봇 1대가 AMR(셀 중심)과 해밍 전용 지그(오른쪽 프레스 안) 사이를 이재 (D-Q1)
    // hem: 해밍 설비 설정(policies hemEquip)에 따라 있는 것 — 'press' 테이블형 프레스 / 'roller' 앤빌 테이블 + 롤러 전용 로봇 (P6)
    robots: [
      R('R05-1', 1.35, -1.75, 'vacuum', { scale: 1.2, reach: [P(0, 0), P(-0.6, 0), P(3.0, -0.4, 1.05)] }),
      // 롤러 해밍 로봇: 해밍 지그 긴 변 앞 (R05-1은 먼 모서리 3.1 m에 닿지 않음 — 가정 배치). 베이스는 셀 끝(+x)을 보게 설치해
      // 대기 자세가 해밍 지그 위(R05-1 이재 경로)를 비우고, 해밍 때만 J1을 돌려 지그로
      R('R05-2', 3.0, 1.05, 'hemroller', { scale: 1.2, hem: 'roller', face: { lx: 4.5, lz: 1.05 }, reach: [P(3.0, -0.4, 1.05), P(3.75, -1.0, 1.05), P(2.25, -1.0, 1.05), P(3.75, 0.2, 1.05)] }),
    ],
    equip: [
      E('hemPress', 3.0, -0.4, 2.4, 2.2, 3.2, { hem: 'press', label: '해밍 프레스 (테이블형, 가정)', hemJig: { lx: 3.0, lz: -0.4, y: 1.0 } }),
      E('hemTable', 3.0, -0.4, 1.9, 1.5, 0.75, { hem: 'roller', label: '롤러 해밍 앤빌 테이블 (가정)', hemJig: { lx: 3.0, lz: -0.4, y: 1.0 } }),
      E('cabinet', -3.8, -2.6, 0.8, 0.6, 1.8, { label: '셀 컨트롤러' }),
    ],
  },
  C06: {   // 힌지 2개가 제품 앞쪽 끝 양옆 → 로봇을 앞쪽 왼편(AMR 진입로 밖)에 두어 두 힌지 모두 도달 (P5 IK 검사 기준, 가정)
    robots: [R('R06-1', -1.6, 1.4, 'finger', { scale: 1.2, tools: ['finger', 'nutrunner'], reach: [P(-0.5, 0.56), P(0.5, 0.56), P(-3.3, 0.8, 1.05), P(-3.3, 2.3, 1.2)] })],
    equip: [
      E('partRack', -3.3, 0.8, 1.4, 1.0, 1.0, { label: '힌지 부품 랙', color: 0x2f6fb5, pick: { y: 1.04 } }),
      E('toolStand', -3.3, 2.3, 0.9, 0.5, 1.1, { label: '툴 체인저 (그리퍼 ↔ 너트러너)', toolY: 1.2 }),
      E('partRack', 3.6, -1.0, 1.0, 2.0, 1.6, { label: '볼트·부품 랙', color: 0x2f6fb5 }),
    ],
  },
  C07: {
    robots: [],   // 구성도: 로봇 없음
    equip: [
      E('inspectFrame', 0, 0, 3.4, 1.0, 2.9, { label: '비전 측정 프레임 (카메라 승강)' }),
      E('cabinet', 3.2, -2.4, 1.0, 0.8, 2.0, { label: '측정 캐비닛' }),   // P14-A: C07 폭 8 m에 맞춰 안쪽으로
      E('monitor', -3.2, 1.6, 1.0, 0.3, 1.9, { label: '판정 모니터 (OK/NG)' }),
    ],
  },
  C08: {   // 결함마다 툴을 바꿔 보수 (툴 체인저). 격리 대차는 로봇 쪽 (도달 범위, 가정)
    robots: [R('R08-1', 1.8, -0.8, 'spotgun', { scale: 1.2, tools: ['spotgun', 'nozzle', 'hemroller', 'nutrunner', 'vacuum'], reach: [P(0.7, 0.5), P(-0.3, 0.3), P(0, -0.5), P(1.2, -2.3, 1.2), P(3.4, 0.6, 1.0)] })],
    equip: [
      E('quarantineRack', 3.4, 0.6, 1.7, 1.4, 0.9, { label: '격리 대차 (최종 불량)', color: 0xc23b3b, pick: { y: 0.92 }, flat: true }),
      E('toolStand', 1.2, -2.3, 0.9, 0.5, 1.1, { label: '재작업 툴 체인저', toolY: 1.2 }),   // 로봇 옆(작업 방향 기준 약 90°) — 뒤쪽이면 J1이 ±180°를 넘음
      E('partRack', -3.2, -1.6, 1.6, 2.4, 2.0, { label: '보수 자재 랙', color: 0x2f6fb5 }),
    ],
  },
  C09: {   // 로봇이 AMR과 선반형 출하 랙 사이에서 제품을 옮겨 쌓음 (선반 5단, 가정)
    robots: [R('R09-1', 1.8, -1.2, 'vacuum', { scale: 1.2, reach: [P(0, 0), P(0.6, 0), P(3.5, -0.4, 0.5), P(3.5, -0.4, 1.6)] })],
    equip: [
      E('shipRack', 3.5, -0.4, 1.8, 1.5, 1.75, { label: '출하 랙 (선반 5단)', color: 0x2f6fb5, shelves: [0.35, 0.67, 0.99, 1.31, 1.63], flat: true }),
      E('labeler', -3.6, -2.4, 0.6, 0.5, 1.3, { label: '라벨러' }),
    ],
  },
  C10: {
    robots: [],
    equip: [E('charger', -2.55, -3.6, 3.0, 0.35, 1.5, { label: '충전기 (베이 2)' })],   // P14-A: C10 깊이 8 m — 충전 칸 뒤로
  },
  QHZ: {   // 품질 보류(QH)·격리(QZ) 구역 (v3·v4, 가정): 하역 리프트(문형 — AMR이 아래로 들어감) + 격리 랙
    robots: [],
    equip: [
      E('qzLift', 3.3, 0.2, 2.0, 2.4, 2.4, { label: 'QZ 격리 하역 리프트 (시연용 가정 설비)', overAmr: true }),
      E('quarantineRack', 3.0, -2.6, 2.6, 1.2, 1.6, { label: '격리 랙', color: 0xc23b3b, shelves: [0.4, 0.9, 1.4], flat: true }),
      E('cabinet', -3.8, -2.9, 0.8, 0.6, 1.6, { label: '품질 판정 단말' }),
    ],
  },
  JCS: {   // 앞면이 동쪽 연결로를 향함 (로컬 lz ±2.2, lx ±2.75), AMR 도킹 위치 (0, 0.4)
    // 갠트리가 변형지그를 들어 AMR 양옆의 제품별 보관 스택으로 옮긴다 (교체 로봇 대신 갠트리 — 1.45 m 지그 취급, 가정)
    robots: [],
    equip: [
      E('jcsGantry', 0, 0.4, 5.3, 2.4, 2.6, { label: '변형지그 교체 갠트리', travel: 1.85 }),
      E('fixtureStack', 1.85, 0.4, 1.5, 1.2, 0.5, { label: '후드 변형지그 보관', stackType: 'HOOD' }),
      E('fixtureStack', -1.85, 0.4, 1.5, 1.2, 0.5, { label: '도어 변형지그 보관', stackType: 'DOOR' }),
    ],
  },
};

// 팔이 닿는 최대 거리 (어깨 기준, 툴 포함 대략) — P3 1차 확인용
// 설정에 맞는 셀 설비 (C05 해밍 설비 press / roller). hem 표시가 없는 항목은 항상 있음
export function equipOf(cellId, hemEquip = 'press') {
  const eq = CELL_EQUIP[cellId] ?? { robots: [], equip: [] };
  const on = (x) => x.hem == null || x.hem === hemEquip;
  return { ...eq, robots: eq.robots.filter(on), equip: eq.equip.filter(on) };
}

export function armReach(robot, toolLen = 0.3) {
  const s = robot.scale;
  return (ARM.upper + ARM.fore) * s + (ARM.flange + ARM.tip) * s + toolLen;
}
export const shoulderHeight = (robot) => robot.pedestal + (ARM.base + ARM.shoulder) * robot.scale;
