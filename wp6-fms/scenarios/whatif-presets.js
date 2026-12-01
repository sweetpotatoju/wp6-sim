// What-if 기본 실험 (Phase 3) — 요청서 7절 시나리오 중 지금 엔진으로 실행 가능한 것만 정의한다.
// 병렬 설비(EXP-01·01B·02·02W)는 Phase 4에서 구현. 가상 버퍼(EXP-04)·복합 개선(EXP-06)은 Phase 5 — 목록에만 "미구현"으로 둔다 (실행 불가).
// C/T 단축 값은 요청서 6.2절 예시 — 근거 있는 개선안이 아니라 민감도 확인용 가정값이다.
export const WHATIF_PRESETS = [
  { id: 'BASE', def: { name: 'BASE', note: '기준 — HOOD 사양 재배분 C안 (잠정)', profile: 'hood-c' } },
  { id: 'EXP-03', def: { name: 'EXP-03 C03 180초', note: 'C03 공정시간 단축 202 → 180초 (가정)', profile: 'hood-c', cycle: { C03: 180 } } },
  { id: 'EXP-03B', def: { name: 'EXP-03B C03 150초', note: 'C03 공정시간 단축 202 → 150초 (가정)', profile: 'hood-c', cycle: { C03: 150 } } },
  { id: 'EXP-03C', def: { name: 'EXP-03C C03 150 · C05 120초', note: 'C/T 단축 복합 (병렬 설비 아님) — C03 150 · C05 120초 (가정)', profile: 'hood-c', cycle: { C03: 150, C05: 120 } } },
  { id: 'EXP-01', def: { name: 'EXP-01 C03 2대', note: 'C03 설비 2대 병렬 (가상 증설 · 독립 자원) — C/T 202초 그대로', profile: 'hood-c', parallel: { C03: 2 } } },
  { id: 'EXP-01B', def: { name: 'EXP-01B C05 2대', note: 'C05 설비 2대 병렬 (가상 증설 · 독립 자원) — C/T 142초 그대로', profile: 'hood-c', parallel: { C05: 2 } } },
  { id: 'EXP-02', def: { name: 'EXP-02 C03·C05 2대', note: 'C03·C05 각각 2대 병렬 (가상 증설 · 독립 자원)', profile: 'hood-c', parallel: { C03: 2, C05: 2 } } },
  { id: 'EXP-02W', def: { name: 'EXP-02W C03·C05 2대 · WIP 10', note: 'C03·C05 2대 + WIP 상한 10 · HOOD 변형지그 11 (병렬로 늘어난 동시 작업 수 반영 — 지그 8개면 실제 상한 8)', profile: 'hood-c', parallel: { C03: 2, C05: 2 }, wipCap: 10, amr: { hoodJigs: 11 } } },
  { id: 'EXP-05', def: { name: 'EXP-05 WIP 5', note: 'WIP 상한 7 → 5', profile: 'hood-c', wipCap: 5 } },
  { id: 'EXP-05B', def: { name: 'EXP-05B WIP 9', note: 'WIP 상한 7 → 9 (실제 상한은 HOOD 지그 8개·AMR − 예비로 다시 제한됨)', profile: 'hood-c', wipCap: 9 } },
  { id: 'AMR-08', def: { name: 'AMR 8대', note: 'AMR 12 → 8대 (HOOD 지그 8 · 예비 1)', profile: 'hood-c', amr: { count: 8 } } },
];

export const WHATIF_PLANNED = [
  { id: 'EXP-04', name: 'C03 앞 가상 버퍼 (AMR 대기 포켓)', phase: 5 },
  { id: 'EXP-06', name: '복합 개선 (병렬 + 버퍼 + C/T)', phase: 5 },
];
