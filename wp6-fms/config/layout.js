// WP6 공장 배치 생성기 (P14-A) — 셀별 공간 크기에서 전체 배치를 계산한다. DOM·three.js 의존 없음 (헤드리스 테스트에서도 사용).
// 근거: docs/00 (IMG-1), docs/12 3·4절, docs/15. 셀 순서·줄·통로 구조는 구성도 그대로, 치수·좌표는 모두 시연용 가정(DEMO_PLACEHOLDER).
// 좌표: 1 = 1 m, 바닥 중심 원점, x = 동쪽(+, 화면 오른쪽), z = 화면 아래쪽(+). 위 줄(C01~C05)은 z < 0, 아래 줄(C10~C06)은 z > 0.
// 생성 규칙: 줄마다 셀을 서→동으로 간격 GAP만큼 띄워 놓고, 앞면(통로 쪽)을 |z| = FRONT_Z 한 줄로 맞춘다(입구 정렬). 깊이 차이는 뒤로.
//           두 줄의 동쪽 끝을 맞추고(C05 → C06 연결로), 연결로·JCS·건물 크기는 셀 배치에서 계산한다.
// 셀 크기를 바꾸면 이 파일이 배치를 다시 계산하고, tests/layout.mjs가 겹침·AMR 경로 간섭·도킹·정비 공간을 검사한다.
import { QH_CAPACITY } from './quality.js';
import { baseOf, instanceId, normParallel, parallelKey } from './parallel.js';

const SRC = 'DEMO_PLACEHOLDER';
export const GAP = 2.5;          // 셀 펜스 사이 간격 (정비 접근 0.8 m × 2 + 여유)
export const FRONT_Z = 3.5;      // 셀 앞면 |z| (통로 반폭 2.0 + 포켓·AMR 여유 1.5)
const EAST_END = 34.5;           // 두 줄의 동쪽 끝 x

// 통로: 가운데 2차로 (위 차로 = 동쪽 방향 C01→C05, 아래 차로 = 서쪽 방향 C06→C10·JCS)
const LANES = [
  { id: 'EAST', z: -1.2, dir: +1, label: '동쪽 차로 (C01 → C05)' },
  { id: 'WEST', z: 1.2, dir: -1, label: '서쪽 차로 (C06 → C10 · JCS)' },
];

// 셀 공간 요구 (docs/12 3.2) — footprint(w = 줄 방향, d = 깊이) · 안전 거리 · 정비 접근 · 도킹 구역. 모두 DEMO_PLACEHOLDER
// clearance: 로봇 작업 반경 바깥 ~ 펜스 최소 거리 · maint: 정비 접근이 필요한 면과 폭 · dock: AMR 도킹 구역(셀 기준 중심·크기)
const SP = (w, d, o = {}) => ({ w, d, clearance: 0.3, fenceH: 1.6, maint: { sides: ['back'], width: 0.8 }, dock: { lx: 0, lz: 0, w: 1.9, d: 2.6 }, src: SRC, ...o });
export const SPACE = {
  C01: SP(11, 8, { note: '부품 랙·키팅 공간 (패널 카트·서브파트 카트, 뒤쪽 공급 통로)', maint: { sides: ['back', 'west'], width: 0.8 } }),
  C02: SP(9, 7, { note: '안착·보정 지그(서보 로케이터)·로봇 작업 공간' }),
  C03: SP(11, 8, { note: '용접 로봇 2대·용접 컨트롤러 2·팁 드레서·흄 집진', maint: { sides: ['back', 'west', 'east'], width: 0.8 } }),
  C04: SP(10, 7, { note: '실링 로봇 2대·실러 펌프·노즐 클리닝' }),
  C05: SP(13, 9, { note: '대형 해밍 프레스·해밍 전용 지그·제품 이재 공간 (금형 교체 뒤쪽)', maint: { sides: ['back', 'east'], width: 1.2 } }),
  C06: SP(10, 7, { note: '정밀 장착 로봇·힌지 랙·툴 체인저' }),
  C07: SP(8, 7, { note: '비전 측정 프레임·측정 캐비닛·판정 모니터 (로봇 없음)' }),
  C08: SP(10, 7, { note: '재작업 로봇·툴 체인저 5종·보수 자재 랙·보정 작업대' }),
  C09: SP(10, 8, { note: '출하 랙(선반 5단)·라벨러·랙 반출 공간' }),
  C10: SP(14, 8, { note: 'AMR 12칸 (충전 베이 2)·충전기', dock: null }),
  QHZ: SP(9, 7, { note: `QH 품질 보류 (최대 ${QH_CAPACITY}칸) + QZ 격리 하역 리프트 + 격리 랙`, dock: null }),
};

// role: 'process' = 제품이 통과하는 생산 셀, 'amr-depot' = AMR 대기·충전 (제품 경로 아님)
// sub: 구성도의 셀 부제 원문 (판독 불확실은 docs/00 참고)
const DEF = [
  { id: 'C01', name: '공급·키팅', sub: '외판·내판·서브파트 준비', row: 'top', role: 'process' },
  { id: 'C02', name: '안착·보정', sub: '위치·안착 확인', row: 'top', role: 'process' },
  { id: 'C03', name: '가접·본용접', sub: '용접점·전류·가압 확인', row: 'top', role: 'process' },
  { id: 'C04', name: '실링', sub: '비드 연속성·폭 확인', row: 'top', role: 'process' },
  { id: 'C05', name: '해밍', sub: '해밍 형상·틈새 확인', row: 'top', role: 'process' },
  { id: 'C06', name: '정밀 장착', sub: '후드·도어 힌지 장착', row: 'bottom', role: 'process' },
  { id: 'C07', name: '검사', sub: '최종 치수·외관', row: 'bottom', role: 'process' },
  { id: 'C08', name: '재작업', sub: '', row: 'bottom', role: 'process' },
  { id: 'C09', name: '양품·출하', sub: '출하', row: 'bottom', role: 'process' },
  { id: 'C10', name: '대기·충전', sub: 'AMR 대기·충전 전용', row: 'bottom', role: 'amr-depot' },
];
// 줄별 서 → 동 순서 (구성도: 위 C01→C05, 아래 C10→C06). QHZ는 구성도에 없는 v3 보조 구역 — C08·C07 사이(기존 포켓 자리 뒤)
const ROWS = { top: ['C01', 'C02', 'C03', 'C04', 'C05'], bottom: ['C10', 'C09', 'C08', 'QHZ', 'C07', 'C06'] };

// anchor: 'east' = 동쪽 끝을 EAST_END에 맞춤 (기본) · 숫자 = 그 x에서 서 → 동으로 (병렬 증설: 기존 셀 위치 유지)
function placeRow(ids, sign, anchor = 'east') {
  const total = ids.reduce((a, id) => a + SPACE[baseOf(id)].w, 0) + GAP * (ids.length - 1);
  let x = anchor === 'east' ? EAST_END - total : anchor;
  const west = x, out = {};
  for (const id of ids) {
    const s = SPACE[baseOf(id)];
    out[id] = { x: x + s.w / 2, z: sign * (FRONT_Z + s.d / 2), w: s.w, d: s.d };
    x += s.w + GAP;
  }
  return { out, west, east: x - GAP };
}

// C10 내부 칸 (셀 기준 좌표: lx = 줄 방향, lz = 통로 쪽 +). 충전 베이 2 (구성도) + 대기 칸 10 (가정) = AMR 12대 전부 수용
// 안쪽 줄 5칸(앞 2칸 충전) · 가운데 줄 5칸 · 입구 줄 양끝 2칸
const C10_GRID = [
  ...[-3.4, -1.7, 0, 1.7, 3.4].map((lx, i) => ({ lx, lz: -2.3, charger: i < 2 })),
  ...[-3.4, -1.7, 0, 1.7, 3.4].map((lx) => ({ lx, lz: 0, charger: false })),
  { lx: -3.4, lz: 2.3, charger: false }, { lx: 3.4, lz: 2.3, charger: false },
];
export const C10_SLOTS = C10_GRID.map((s, i) => ({ id: `C10:S${String(i + 1).padStart(2, '0')}`, ...s }));
// QH 칸 · QZ 하역 리프트 (QHZ 기준 좌표: lx = 줄 방향, lz = 통로 쪽 +). AMR은 안쪽을 보고 정차
export const QH_SLOTS = [-3.4, -1.1, 1.2].slice(0, QH_CAPACITY).map((lx, i) => ({ id: `QH-${i + 1}`, lx, lz: 0.2 }));
export const QZ_DOCK = { id: 'QZ', lx: 3.3, lz: 0.2, lift: { w: 2.0, d: 2.4, h: 1.2 }, rack: { lx: 3.0, lz: -2.6, w: 2.6, d: 1.2 } };
// 기본 공정 경로 (C10 제외). 분기 규칙은 kernel/routing에서 정책 표로 정의
export const MAIN_ROUTE = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07'];

// 배치 생성 (What-if Phase 4) — parallel = { C03: 2 } 이면 2호기(C03B)를 1호기 바로 서쪽(상류 쪽)에 넣는다.
//   생성 규칙은 기본과 같음(동쪽 끝 고정) → 가장 하류 쪽 증설 공정의 1호기와 그 하류(동쪽 연결로 → C06 …)·아래 줄 전체는 제자리이고
//   (C03만: C03·C04·C05 제자리 · C05 증설 포함: C05 제자리, C04 이서는 2호기 폭만큼 서쪽), 늘어난 길이는 서쪽(C01·C02·서쪽 연결로·JCS)으로 밀린다
//   → 동쪽 연결로(C05 → C06) 고리 길이를 바꾸지 않고, 늘어난 거리는 주로 투입 구간(C10 → C01)이 받는다. C05까지 늘리면 C04 → C05 구간이 2호기 폭만큼 길어진다.
//   건물(84 m) 서쪽 밖으로 나간 부분은 "가상 증설 구역". 병렬이 없으면 기존 생성 규칙 그대로 (기본 배치 = 지금까지와 같은 좌표).
export function makeLayout(parallel = {}) {
  const P = normParallel(parallel), key = parallelKey(P);
  const top = ROWS.top.flatMap((id) => Array.from({ length: P[id] ?? 1 }, (_, k) => instanceId(id, (P[id] ?? 1) - 1 - k)));   // [C03B, C03] — 2호기가 서쪽
  const TOP = placeRow(top, -1), BOT = placeRow(ROWS.bottom, +1);
  const POS = { ...TOP.out, ...BOT.out };
  const defOf = (id) => {
    const d = DEF.find((x) => x.id === baseOf(id));
    return id === d.id ? d : { ...d, id, sub: `${d.name} ${id.slice(3)}호기 · 병렬 가상 증설 (What-if)`, virtual: true, baseId: d.id };
  };
  const order = DEF.flatMap((d) => (d.row === 'top' ? top.filter((id) => baseOf(id) === d.id).reverse() : [d.id]));   // 목록 순서는 1호기 → 2호기
  const CELLS = order.map((id) => {
    const c = defOf(id), p = POS[id];
    return {
      ...c, x: p.x, z: p.z, w: p.w, d: p.d, yaw: p.z < 0 ? 0 : Math.PI, dock: { lx: 0, lz: 0 },
      space: SPACE[baseOf(id)],
      entry: { x: p.x, z: p.z - Math.sign(p.z) * (p.d / 2) },   // 셀 출입구: 통로를 향한 면 가운데 (셀마다 1개)
      assumed: true,
    };
  });

  // 연결로: 동쪽 끝 = 두 줄 동쪽 끝 + 2.5 m · 서쪽 끝 = 가장 서쪽 셀 입구보다 서쪽 (통로 영역 안, 셀 줄과 겹치지 않음)
  const westEntry = Math.min(...CELLS.map((c) => c.entry.x));
  const AISLE = {
    halfWidth: 2.0, lanes: LANES,
    eastLink: { x: EAST_END + 2.5, label: '동쪽 끝 연결로 (C05 → C06)' },   // 구성도: 통로 오른쪽 끝에서 C06으로 꺾임
    westLink: { x: westEntry - 3.5, label: '서쪽 끝 연결로 (C10·JCS → C01)' },
    assumed: true,
  };

  // 보조 설비 (C01~C10에 포함되지 않음)
  //  JCS: 서쪽 연결로 바깥 통로 영역, 앞면(로컬 +z)이 연결로(동쪽)를 향함 (yaw 90°). w·d는 세계 x·z 크기
  //  QHZ: 품질 보류(QH)·격리(QZ) 구역 — 아래 줄 C08·C07 사이, 앞면이 통로(위쪽)를 향함 (아래 줄 셀과 같은 yaw 180°)
  const qhz = POS.QHZ;
  const AUX = [
    { id: 'JCS', name: '변형지그 교체 스테이션', sub: '보조 설비 · 위치는 시연용 가정', x: AISLE.westLink.x - 3.1, z: 0, w: 4.4, d: 5.5, role: 'aux', yaw: Math.PI / 2, dock: { lx: 0, lz: 0.4 }, space: { src: SRC, note: '갠트리·제품별 변형지그 보관 스택' } },
    { id: 'QHZ', name: '품질 보류·격리 구역', sub: 'QH 보류 · QZ 격리 하역 (v3, 가정)', x: qhz.x, z: qhz.z, w: qhz.w, d: qhz.d, role: 'quality', yaw: Math.PI, dock: { lx: 0, lz: 0 }, space: SPACE.QHZ, entry: { x: qhz.x, z: qhz.z - qhz.d / 2 } },
  ];

  // C07·C08 교환 대기 포켓 2개 — QHZ 앞 서쪽 차로 바깥 가장자리 (가운데는 QHZ 입구 진입로로 비움)
  const POCKETS = [
    { id: 'PK-1', x: qhz.x - 2.6, z: 2.75, w: 2.2, d: 1.5 },
    { id: 'PK-2', x: qhz.x + 2.6, z: 2.75, w: 2.2, d: 1.5 },
  ];

  // 건물 (초기 시연용 가정값 84 × 40 m, docs/15 D4-6) — 배치가 안에 들어가는지는 테스트가 확인 (기본 배치)
  //   병렬 증설로 서쪽이 건물 밖으로 나가면 virtual = 건물 밖 가상 증설 구역 (x0 = 사용 범위 서쪽 끝 · x1 = 서쪽 외벽)
  const minX = Math.min(BOT.west, TOP.west, AUX[0].x - AUX[0].w / 2), maxX = AISLE.eastLink.x + 1.6;
  const BUILDING = { w: 84, d: 40, assumed: true, src: SRC, used: { x0: minX, x1: maxX } };
  if (key && minX < -BUILDING.w / 2 + 1) BUILDING.virtual = { x0: minX - 1.5, x1: -BUILDING.w / 2, note: '병렬 설비 가상 증설 구역 (건물 밖 · What-if)' };

  const frameOf = (id) => CELLS.find((c) => c.id === id) ?? AUX.find((a) => a.id === id) ?? null;
  return { key, parallel: P, CELLS, AISLE, AUX, POCKETS, BUILDING, C10_SLOTS, QH_SLOTS, QZ_DOCK, MAIN_ROUTE, frameOf, rows: { top: TOP, bottom: BOT } };
}
const LAYOUTS = {};
export const layoutFor = (parallel = {}) => (LAYOUTS[parallelKey(parallel)] ??= makeLayout(parallel));

// 화면(3D)이 쓰는 현재 배치 — 기본 배치. What-if 3D 보기는 화면을 만들기 전에 useLayout(parallel)로 바꾼다 (ES 모듈 live binding).
// 시뮬레이션 커널은 이 값을 쓰지 않는다 (모델마다 layoutFor(cfg.parallel)) — 한 페이지에서 여러 배치를 동시에 돌려도 섞이지 않음.
const D = layoutFor({});
export let CELLS = D.CELLS, AISLE = D.AISLE, AUX = D.AUX, POCKETS = D.POCKETS, BUILDING = D.BUILDING, ACTIVE = D;
export function useLayout(parallel = {}) {
  const L = layoutFor(parallel);
  CELLS = L.CELLS; AISLE = L.AISLE; AUX = L.AUX; POCKETS = L.POCKETS; BUILDING = L.BUILDING; ACTIVE = L;
  return L;
}

export const frameOf = (id) => CELLS.find((c) => c.id === id) ?? AUX.find((a) => a.id === id) ?? null;

// 셀·보조 설비 기준 좌표 → 세계 좌표. 로컬 +z = 앞면(통로 쪽). yaw는 three.js rotation.y와 같은 뜻
// (위 줄 0, 아래 줄·QHZ 180°, JCS 90°)
export function frameToWorld(f, lx, lz) {
  const c = Math.cos(f.yaw), s = Math.sin(f.yaw);
  return { x: f.x + lx * c + lz * s, z: f.z - lx * s + lz * c };
}

// 사각형 겹침 검사 (테스트·배치 검증용)
export function overlaps(a, b, margin = 0) {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w + margin * 2 && Math.abs(a.z - b.z) * 2 < a.d + b.d + margin * 2;
}
