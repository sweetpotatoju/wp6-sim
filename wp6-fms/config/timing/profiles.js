// 공정시간 프로필 (선택형) — 기본 실행(DEMO)을 바꾸지 않고 시뮬레이션 overrides로만 적용한다 (createSim({ overrides: { timingProfile } })).
// 근거: HOOD ASSY 조립설비 사양서 공정표(S10~A80, 합 680초)를 기존 10-Cell에 재배분한 값 — 독립 셀 실측이 아님.
// 출처 구분: 공정표 원본만 VENDOR_SPEC. 셀 값은 DERIVED(공정표 합에서 계산 — ref에 식) 또는 ASSUMED(세부 분할 근거 없음).
// HOOD 사이클 키(Cxx.cycle.HOOD)만 넣는다 — DOOR는 실제 공정시간이 없어 DEMO 값을 그대로 쓴다 (HOOD 수치를 DOOR에 쓰지 않음).

// HOOD ASSY 사양서 공정별 C/T (s) — 원본 참고 표
export const HOOD_ASSY_SPEC = {
  src: 'VENDOR_SPEC', ref: 'HOOD ASSY 조립설비 사양서 공정표',
  ct: { S10: 103, A10: 80, A20: 50, A30: 79, A40: 86, A50: 56, A60: 144, A70: 50, A80: 32 },
};

const E = (v, src, ref) => ({ v, unit: 's', src, ref });
const BASE = {
  'C01.cycle.HOOD': E(35, 'ASSUMED', 'S10/A10 중 로딩·부품 공급 — 세부 분할 근거 없음'),
  'C02.cycle.HOOD': E(35, 'ASSUMED', 'S10/A10 중 안착·클램프·보정 — 세부 분할 근거 없음'),
  'C03.cycle.HOOD': E(202, 'DERIVED', 'S10+A10+A20+A30(312) − C01(35) − C02(35) − C04(40)'),
  'C04.cycle.HOOD': E(40, 'ASSUMED', 'A30 중 실러분 — A30 용접:실러 비중 미확인'),
  'C05.cycle.HOOD': E(142, 'DERIVED', 'A40(86) + A50(56)'),
  'C06.cycle.HOOD': E(90, 'ASSUMED', 'A60 중 볼트 체결 — A60 체결:검사 비중 미확인'),
  'C07.cycle.HOOD': E(54, 'DERIVED', 'A60(144) − C06(90, 가정값에 의존)'),
};

export const TIMING_PROFILES = {
  'hood-b': {
    id: 'hood-b', product: 'HOOD', label: 'HOOD 사양 재배분 B안 (680초 · A70 포함 · 비교용)', short: 'HOOD B안 680초 (비교용)', provisional: false,
    note: 'A70 이송 50초를 C09에 포함 — AMR 주행과 중복될 수 있음',
    entries: { ...BASE, 'C09.cycle.HOOD': E(82, 'DERIVED', 'A70(50) + A80(32)') },
  },
  'hood-c': {
    id: 'hood-c', product: 'HOOD', label: 'HOOD 사양 재배분 C안 (630초 · A70 제외 · 잠정 기준)', short: 'HOOD C안 630초 (잠정)', provisional: true,
    note: 'A70 이송 50초는 AMR 주행과 같은 작업이라고 가정해 제외 — 중복 여부 미확정 (확정 생산시간 아님)',
    entries: { ...BASE, 'C09.cycle.HOOD': E(32, 'DERIVED', 'A80(32) — A70(50)은 AMR 주행과 중복 가정으로 제외') },
  },
};

// 프로필 → createSim overrides의 time·timeSrc 조각
export function profileOverrides(id) {
  const p = TIMING_PROFILES[id];
  if (!p) throw new Error(`알 수 없는 공정시간 프로필: ${id} (사용 가능: ${Object.keys(TIMING_PROFILES).join(', ')})`);
  return {
    time: Object.fromEntries(Object.entries(p.entries).map(([k, e]) => [k, e.v])),
    timeSrc: Object.fromEntries(Object.entries(p.entries).map(([k, e]) => [k, e.src])),
  };
}
