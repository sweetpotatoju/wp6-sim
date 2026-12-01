// AS-IS 현행 라인 (후드 조립) — 배치·공정·인원·물류 데이터. DOM·three.js 없음 (docs/20).
// 공개 저장소용 일반화 모델: 공정은 일반적인 차체 후드 조립 단계로만 표기하고, 시간·인원·배치·용량은 모두 시연용 가정값
// (DEMO_PLACEHOLDER). 수요기업 현장 자료(공정 코드·사양 C/T·인원·설비 사양)는 이 파일에 넣지 않는다.
// 실제 값은 저장소에 올리지 않는 로컬 파일 config/asis.local.js 로만 덮어쓴다 (.gitignore, 형식은 docs/20 3절).
// 좌표: 세계 x = 라인 진행 방향(서 → 동), z = 남(+). 스테이션 기준(lx, lz)은 스테이션 중심 원점, 회전 없음.
// To-Be와 같은 건물(config/building.js)·같은 설비 모델(config/cells.js 형식의 equip)·같은 지그(메인지그 + 변형지그)를 쓴다 —
// 차이는 공정 구성(고정 순서 직렬 라인 · 작업자 투입 · 지게차 물류 · 지그가 AMR이 아닌 고정 받침대 위)만 보이게.
import { PRODUCT_Y, CELL_EQUIP } from './cells.js';
import { BUILDING } from './layout.js';

export const ASIS_REF = {
  src: 'DEMO_PLACEHOLDER',
  note: '공정 단계는 일반화한 후드 조립 흐름 · 시간·인원·배치·물류는 시연용 가정 (현장 값 아님)',
};

// 실행 설정 (가정값)
export const ASIS_RUN = {
  xferS: 6,            // 공정 간 이송 컨베이어 1회 (지그 → 컨베이어 → 다음 지그). C/T = 투입 이송 + 작업 + 배출 이송으로 보고 작업 시간에서 뺀다
  manualCv: 0.05,      // 수작업 공정(작업자 투입·검사) 작업 시간 변동 ±5% (균등)
  subBuf: 2,           // 서브 조립 → 첫 공정 대차 칸 수
  racks: {             // 부품 랙 (지게차 보충): 용량 · 보충 요청 시점(남은 수)
    SUB: { cap: 12, reorder: 3, label: '서브파트 박스' },
    INNER: { cap: 10, reorder: 3, label: '내판 랙' },
    OUTER: { cap: 10, reorder: 3, label: '외판 랙' },
  },
  supplyTripS: 150,    // 지게차 랙 보충 왕복
  pallet: { cap: 6 },  // 완성품 팔레트 적재 수 (세워 적재)
  shipTripS: 120,      // 지게차 팔레트 반출·빈 팔레트 투입 (이 동안 마지막 공정은 적재 불가)
};

// 라인 순서 (SUB는 첫 공정에 서브 조립품을 공급하는 보조 공정)
export const ASIS_LINE = ['L10', 'L20', 'L30', 'L40', 'L50', 'L60', 'L70', 'L80'];
export const ASIS_FEEDER = 'SUB';
export const ASIS_ORDER = [ASIS_FEEDER, ...ASIS_LINE];

const E = (kind, lx, lz, w, d, h, opts = {}) => ({ kind, lx, lz, w, d, h, rot: 0, ...opts });   // config/cells.js와 같은 형식
const R = (id, lx, lz, tool, opts = {}) => ({ id, lx, lz, tool, scale: 1.1, pedestal: 0.45, face: { lx: 0, lz: 0 }, ...opts });

// 스테이션 정의 — ct: 공정 C/T 가정값(초) · kind: 3D 구성 · manual: 수작업 변동 · fence: 안전 펜스 면('N' 북 · 'S' 남)
// takes: 작업 시작 때 랙에서 꺼내는 부품 · bead: 실링 경로('inner' 내부 줄 · 'perimeter' 둘레)
// tobe: 같은 일을 하는 To-Be 셀 (비교 표시용, 일반화한 대응) · equip: 주변 설비 (To-Be 설비 모델 재사용)
const HEM_PRESS = CELL_EQUIP.C05.equip.find((e) => e.kind === 'hemPress');   // To-Be C05와 같은 해밍 프레스 (해밍 지그 높이 포함)
const DEF = [
  { id: 'SUB', name: '서브 조립', sub: '보강재·브래킷 가조립 (보조 공정)', tobe: ['C01'], equip: [E('weldCtrl', 1.7, -2.7, 1.0, 0.7, 1.9, { label: '용접 컨트롤러' })], kind: 'sub', ct: 90, w: 5, d: 7, manual: true, fence: 'N', takes: ['SUB'],
    robots: [R('R-SUB', 0, -1.25, 'spotgun', { scale: 1.0 })], operators: [{ id: 'OP-1', home: [0, 1.1], fetch: [0, 4.6], role: '서브파트 투입' }] },
  { id: 'L10', name: '공급·안착', sub: '작업자가 내판·서브 조립품 투입, 위치 맞춤·클램프', tobe: ['C01', 'C02'], equip: [E('cabinet', 2.4, -2.7, 0.8, 0.6, 1.8, { label: '공정 제어반' })], kind: 'load', ct: 75, w: 6, d: 7, manual: true, fence: '', takes: ['INNER'],
    robots: [], operators: [{ id: 'OP-2', home: [0, -1.35], fetch: [0, -4.6], fetch2: [-3.3, -1.55], role: '내판·서브 투입' }] },
  { id: 'L20', name: '용접', sub: '내판 어셈블리 스폿 용접 (고정 경로 반복)', tobe: ['C03'], equip: [E('weldCtrl', -3.3, -2.9, 1.0, 0.7, 1.9, { label: '용접 컨트롤러' }), E('weldCtrl', 3.3, -2.9, 1.0, 0.7, 1.9, { label: '용접 컨트롤러' }), E('tipDresser', -2.7, -1.6, 0.4, 0.4, 1.2, { label: '팁 드레서' }), E('fumeHood', 0, -3.0, 3.2, 0.9, 2.6, { label: '흄 집진' })], kind: 'weld', ct: 60, w: 8, d: 7, fence: 'NS',
    robots: [R('R-L20-1', -1.6, -1.35, 'spotgun'), R('R-L20-2', 1.6, -1.35, 'spotgun'), R('R-L20-3', 0, 1.4, 'spotgun')] },
  { id: 'L30', name: '실링 (내판)', sub: '내판 실러 도포', tobe: ['C04'], equip: [E('sealerPump', 1.9, -2.6, 1.1, 0.9, 1.4, { label: '실러 펌프·드럼' }), E('nozzleClean', -1.3, -1.9, 0.4, 0.4, 1.1, { label: '노즐 클리닝' })], kind: 'seal', ct: 45, w: 5.5, d: 7, fence: 'NS', bead: 'inner',
    robots: [R('R-L30', 0, -1.35, 'nozzle')] },
  { id: 'L40', name: '외판 투입·실링', sub: '작업자가 외판 투입 · 헴 부위 실러 도포', tobe: ['C04'], equip: [E('sealerPump', -1.9, 2.6, 1.1, 0.9, 1.4, { label: '실러 펌프·드럼' }), E('nozzleClean', 1.3, 1.9, 0.4, 0.4, 1.1, { label: '노즐 클리닝' })], kind: 'seal', ct: 55, w: 5.5, d: 7, manual: true, fence: 'S', bead: 'perimeter', takes: ['OUTER'],
    robots: [R('R-L40', 0, 1.35, 'nozzle')], operators: [{ id: 'OP-3', home: [0, -1.35], fetch: [0, -4.6], role: '외판 투입' }] },
  // 프레스는 To-Be와 같은 모델을 90° 돌려 놓음 (기둥이 북·남, 라인 방향이 열려 이송 컨베이어가 드나듦) — 해밍 지그·램은 제품 방향 그대로
  { id: 'L50', name: '결합·해밍', sub: '내·외판을 맞춰 프레스 해밍 (결합·해밍 한 공정)', tobe: ['C05'], equip: [{ ...HEM_PRESS, lx: 0, lz: 0, rot: Math.PI / 2 }, E('cabinet', -3.3, -2.7, 0.8, 0.6, 1.8, { label: '프레스 제어반' })], table: { y: HEM_PRESS.hemJig.y }, kind: 'hem', ct: 90, w: 8, d: 7, fence: 'NS',
    robots: [] },
  { id: 'L60', name: '검사', sub: '작업자 외관·헴 상태 육안 검사', tobe: ['C07'], equip: [E('monitor', 2.3, -2.4, 1.0, 0.3, 1.9, { label: '검사 기록 단말' })], kind: 'inspect', ct: 100, w: 6, d: 7, manual: true, fence: '',
    robots: [], operators: [{ id: 'OP-4', home: [-0.6, 1.35], sway: 0.5, role: '검사' }, { id: 'OP-5', home: [0.6, -1.35], sway: 0.5, role: '검사' }] },
  { id: 'L70', name: '이송·대기', sub: '컨베이어 이송·대기', tobe: ['AMR 이송'], kind: 'convey', ct: 40, w: 5, d: 7, fence: '', robots: [] },
  { id: 'L80', name: '반전·적재', sub: '반전 · 로봇 팔레트 적재', tobe: ['C09'], equip: [E('labeler', 2.3, -2.7, 0.6, 0.5, 1.3, { label: '라벨러' })], kind: 'unload', ct: 35, w: 6, d: 7, fence: 'N',
    robots: [R('R-L80', 0, 1.35, 'vacuum', { scale: 1.25 })] },
];

// 로컬 덮어쓰기 (저장소 밖 값): { ct: { L60: 120, ... }, run: { xferS: 5, ... } } — 화면은 config/asis.local.js 를 동적으로 읽어 넘긴다
export function applyLocal(local) {
  if (!local) return { ct: {}, run: {} };
  const ct = Object.fromEntries(Object.entries(local.ct ?? {}).filter(([k, v]) => ASIS_ORDER.includes(k) && Number.isFinite(v) && v > 0));
  return { ct, run: local.run ?? {}, label: local.label ?? '로컬 값' };
}

const GAP = 1.2, LINE_Z = 0;
const total = DEF.reduce((s, d) => s + d.w, 0) + GAP * (DEF.length - 1);
let x = -total / 2;
export const ASIS_STATIONS = {};
for (const d of DEF) {
  ASIS_STATIONS[d.id] = { ...d, x: x + d.w / 2, z: LINE_Z, ctSrc: 'DEMO_PLACEHOLDER', takes: d.takes ?? [], operators: d.operators ?? [], equip: d.equip ?? [], tobe: d.tobe ?? [], table: { lx: 0, lz: 0, y: PRODUCT_Y, ...(d.table ?? {}) } };
  x += d.w + GAP;
}
export const ASIS_OPERATORS = DEF.flatMap((d) => (d.operators ?? []).map((o) => ({ ...o, station: d.id })));   // 작업자 배치 (가정)

export const TABLE_Y = PRODUCT_Y;  // 제품 원점 높이 = To-Be와 같음 (고정 받침대 0.9 m + 메인지그 + 변형지그)
export const STAND_H = PRODUCT_Y - 0.35;   // 고정 받침대 높이 (= AMR 상판 높이, 지그 두께 0.35 m)
export const CONVEYOR_Y = PRODUCT_Y;   // 컨베이어 윗면 = 지그 위 제품 높이 (공정 간 이송 컨베이어와 같은 높이)

// 건물 = To-Be와 같은 건물 (84 × 40 m) · 지게차 통로: 북 = 서쪽 입고 셔터 줄(z −9), 남 = 동쪽 출하 셔터 줄(z +9)
export const ASIS_BUILDING = { w: BUILDING.w, d: BUILDING.d, lanes: { supplyZ: -9, shipZ: 9 } };

// 부품 랙·박스 위치 (세계 좌표) — 랙은 스테이션 북쪽(공급 통로 쪽), 서브파트 박스는 SUB 남쪽
const S = ASIS_STATIONS;
export const ASIS_RACKS = {
  SUB: { station: 'SUB', x: S.SUB.x, z: S.SUB.z + 5.4, kind: 'bin' },
  INNER: { station: 'L10', x: S.L10.x, z: S.L10.z - 5.4, kind: 'rack' },
  OUTER: { station: 'L40', x: S.L40.x, z: S.L40.z - 5.4, kind: 'rack' },
};
export const SUB_CART = { x: S.L10.x - 3.3, z: S.L10.z - 0.9 };   // 서브 조립품 대차 (첫 공정 서쪽)
// 팔레트 (마지막 공정 기준): 남쪽, 제품을 세워서 z 방향으로 적재 — 슬롯 i 의 lz = slotZ0 + i × pitch
export const ASIS_PALLET = { station: 'L80', lx: 0, slotZ0: 2.9, pitch: 0.24, baseY: 0.25 };

// 지게차 대기 위치 (세계 좌표): 공급 = 서쪽 출입구, 출하 = 동쪽 출입구
export const ASIS_FORKLIFTS = {
  supply: { home: [-ASIS_BUILDING.w / 2 + 2.5, ASIS_BUILDING.lanes.supplyZ], laneZ: ASIS_BUILDING.lanes.supplyZ },   // To-Be 부품 보충 지게차와 같은 주차 위치
  ship: { home: [ASIS_BUILDING.w / 2 - 2.8, ASIS_BUILDING.lanes.shipZ], laneZ: ASIS_BUILDING.lanes.shipZ },
};
