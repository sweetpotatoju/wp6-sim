// 품질 판단 설정 (P11·P12, docs/11 · docs/15) — 판단표 · 셀 안 확인 · QH·QZ 공간 · 수동 판정 경보. 모두 시연용 가정(DEMO_PLACEHOLDER).
// 이 파일만 고쳐 바꿀 수 있는 외부 설정. 실제 품질 기준서가 오면 DEFECT_RULES를 교체한다.
export const QH_CAPACITY = 3;   // QH 구역에 그려 둔 칸 수 (레이아웃 한계)

export const QUALITY = {
  qhSlots: 2,                   // QH 품질 보류 칸 (초기 2칸, v4 4절) — 1 ~ QH_CAPACITY
  holdAlarmMin: 30,             // HOLD 수동 판정 무응답 경보 (시뮬레이션 분). 자동 양품·자동 폐기 없음
  rescanMax: 1,                 // 판정 불가(U1) 재스캔 횟수
  maxRework: 2,                 // 제품 전체 재작업(C08·원공정 복귀) 횟수
  maxSameDefect: 1,             // 같은 결함을 재작업한 뒤 또 NG면 더 고치지 않음 (상향 onLimit)
  maxReturnPerCell: 1,          // 같은 셀로 원공정 복귀 최대 횟수
  maxFixInCell: 1,              // 결함 하나당 셀 안 현장 보정 횟수
  returnUtilMax: 0.9,           // 원공정 복귀 조건 R6: 그 셀 가동률이 이 값을 넘으면 복귀 거절 (병목 보호)
  onLimit: 'HOLD',              // 한도 초과 시 처분: 'HOLD'(수동 판정) | 'SCRAP'
  fixSuccess: 0.9,              // 셀 안 현장 보정 성공률
  // 셀 안 확인 검출률 (그 셀이 만든 결함을 셀에서 찾을 확률) — 놓친 결함만 C07로. C08은 재작업 결과 재확인
  checkDetect: { C01: 0.9, C02: 0.6, C03: 0.7, C04: 0.8, C05: 0.6, C06: 0.85, C08: 0.9 },
};

// 셀 안 확인 대상 결함 (그 셀이 만드는 결함) — 구성도 셀 부제의 "확인" 항목 (docs/15 2절)
export const CHECK_CODES = { C01: ['K1'], C02: ['D1'], C03: ['W1', 'W2'], C04: ['S1', 'S2'], C05: ['H1', 'H2'], C06: ['M1', 'M2'] };

// 불량 유형별 판단표 (docs/11 2절, 산출물 1) — 측정값 → 심각도, 셀 안 처리, C07 처리 후보 (앞에서부터 검토)
//   measure: 결함이 생길 때 뽑는 측정값 범위(시연용) · minorMax: 이하면 경미 · critical: 항상 치명(격리)
//   inCell: 심각도별 셀 안 처리 FIX(현장 보정) · NOFIX(보정 불가 — 표시 달고 다음 셀, C07에서 판단) · HOLD(상위 판단) · SCRAP(격리 판정)
//   c07: C07 처리 후보 [{ at: 'C08' | 'origin', sev: [...] }] — 아무것도 안 되면 HOLD
export const DEFECT_RULES = {
  K1: { label: '부품 누락·오적재', zone: 'kit', inCell: { minor: 'FIX' }, c07: [], c07Critical: true },   // 조립·해밍 뒤 부품 누락은 재작업 불가 → 격리
  D1: { label: '치수(갭·단차) 초과', zone: 'dimension', measure: { unit: 'mm', min: 1.2, max: 3.0 }, critical: false, minorMax: 3.0,
    inCell: { minor: 'FIX' }, c07: [], c07Critical: true },   // 해밍 전(셀 안)은 재보정 가능, 완성품은 교정 불가 → 격리
  W1: { label: '용접점 미용착', zone: 'overlap', measure: { unit: '점', from: 'points' }, minorMax: 2, inCell: { minor: 'FIX', major: 'FIX' }, c07: [{ at: 'C08', sev: ['minor'] }, { at: 'origin', sev: ['major'] }] },
  W2: { label: '용접 크랙·관통', zone: 'overlap', critical: true, inCell: { critical: 'SCRAP' }, c07: [] },
  S1: { label: '비드 끊김·폭 부족', zones: ['perimeter', 'inner'], measure: { unit: 'mm', min: 30, max: 400 }, minorMax: 150, inCell: { minor: 'FIX', major: 'FIX' }, c07: [{ at: 'C08', sev: ['minor'] }, { at: 'origin', sev: ['major'] }] },
  S2: { label: '실러 과다·누출', zone: 'hemEdge', inCell: { minor: 'FIX' }, c07: [{ at: 'C08', sev: ['minor'] }] },
  H1: { label: '헴 틈새·웨이브', zone: 'hemFlange', measure: { unit: 'mm', min: 0.2, max: 1.2 }, minorMax: 0.5, inCell: { minor: 'NOFIX', major: 'HOLD' }, c07: [{ at: 'C08', sev: ['minor'] }] },   // 재해밍 금지
  H2: { label: '헴 크랙', zone: 'hemFlange', critical: true, inCell: { critical: 'SCRAP' }, c07: [] },
  M1: { label: '힌지 토크 NG', zone: 'hinge', inCell: { minor: 'FIX' }, c07: [{ at: 'C08', sev: ['minor'] }, { at: 'origin', sev: ['minor'] }] },
  M2: { label: '힌지 위치 편차', zone: 'hinge', major: true, inCell: { major: 'FIX' }, c07: [{ at: 'origin', sev: ['major'] }] },
  V1: { label: '외관 찍힘·스크래치', zone: 'outer', measure: { unit: 'mm', min: 0.05, max: 0.6 }, minorMax: 0.2, inCell: {}, c07: [{ at: 'C08', sev: ['minor'] }] },
  U1: { label: '판정 불가 (스캔 실패·측정값 범위 밖)', zone: 'unknown', inCell: {}, c07: [] },
};
