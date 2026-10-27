// 시연 시나리오 (docs/08 3절) — plain data: { id, label, seed, overrides, inject: [{ at(초), type, ...payload }] }
// P2 커널로 실행 가능한 것만 채웠다. AMR 지연(SC-3)은 P3 경로망, Agent 대응(SC-4 승인 흐름)은 P7에서 완성.

export const SCENARIOS = {
  continuous: {
    id: 'SC-0', label: '연속 생산 (후드 60 → 도어 60, 랜덤 고장)', seed: 3,
    overrides: { lots: [{ type: 'HOOD', qty: 60 }, { type: 'DOOR', qty: 60 }] },
    inject: [],
  },
  normal: {
    id: 'SC-1', label: '정상 생산 (후드 10 → 도어 8)', seed: 1,
    overrides: { faults: { random: false } },
    inject: [],
  },
  recipeChange: {
    id: 'SC-2', label: '레시피 변경 (후드 로트 중간에 도어 우선)', seed: 2,
    overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 10 }, { type: 'DOOR', qty: 8 }] },
    // 6분: 운영 명령 LOT_REORDER(OCS 게이트 경유) → 후드 로트를 투입한 수량에서 분할, 다음 투입부터 도어 → JCS 변형지그 교체
    //      → 라인 안 후드와 새 도어가 섞여 흐름(같은 셀이 제품마다 다른 경로·클램프) → 도어 다음 남은 후드
    inject: [{ at: 360, type: 'CMD', cmd: { code: 'LOT_REORDER', target: 'LOT-02' } }],
  },
  rollerHem: {
    id: 'SC-2R', label: '롤러 해밍 설비 (hemEquip: roller · 후드 6 → 도어 6)', seed: 2,
    overrides: { faults: { random: false }, hemEquip: 'roller', lots: [{ type: 'HOOD', qty: 6 }, { type: 'DOOR', qty: 6 }] },
    inject: [],
  },
  amrDelay: {
    id: 'SC-3', label: 'AMR 지연 — AMR-05 이송 중 정지 120초 + AMR-09 배터리 25%', seed: 3,
    overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 20 }, { type: 'DOOR', qty: 16 }] },
    // 7분: AMR-05 구동부 과전류 — 다음 이송의 목적지 도착 직후 정지, 120초 뒤 자동 복구, 점검 없으면 10분 뒤 재발
    // 7분 20초: AMR-09 SOC 25% → Agent R-LG1이 각각 운행 제외(점검·충전) 제안 → 승인 → 다음 투입은 다른 AMR로
    inject: [{ at: 420, type: 'AMR_HALT', amr: 'AMR-05', sec: 120, code: 'DRIVE', nextTrip: true }, { at: 440, type: 'AMR_SOC', amr: 'AMR-09', soc: 25 }],
  },
  equipmentFault: {
    id: 'SC-4', label: '설비 이상 — C03 용접 전류 (IMG-5·6)', seed: 4,
    overrides: { faults: { random: false } },
    // 10분: 용접 전류 경고 → Agent 감지·제안(대안 비교) → 승인 → OCS 정지·C02 대기·정비 → 정비 완료 → 재개 제안 → 승인
    inject: [{ at: 600, type: 'EQUIP_WARN', cell: 'C03', code: 'WELD_CURRENT' }],
  },
  ngRework: {
    id: 'SC-5', label: '검사 NG 및 재작업 (C04 노즐 막힘 — 경보 없음 + 반복 결함)', seed: 5,
    overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 40 }, { type: 'DOOR', qty: 20 }] },
    // 10분: C04 노즐 막힘(설비 경보 없음) → 비드 끊김 NG 증가 → Agent가 NG 추세로 원인 셀 C04 추정 → 노즐 클리닝 제안
    inject: [
      // 재작업으로 고쳐지지 않는 헴 틈새(셀 안 확인에서 놓침) → C07 → C08 → 재검사 NG → 반복 방지 HOLD → 수동 판정 (v4)
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0003', code: 'H1', persistent: true, escape: true, measure: 0.3 },
      { at: 600, type: 'EQUIP_WARN', cell: 'C04', code: 'NOZZLE_CLOG' },
    ],
  },
  qualityDecision: {
    id: 'SC-7', label: '품질 판단 QDE — 셀 안 보정 · C08 · 원공정 복귀 · 격리 · HOLD (v4)', seed: 7,
    overrides: { faults: { random: false }, defects: { D1: { p: 0 }, W1: { pPerPoint: 0 }, W2: { p: 0 }, S1: { p: 0 }, S2: { p: 0 }, H1: { p: 0 }, H2: { p: 0 }, M1: { p: 0 }, M2: { p: 0 }, K1: { p: 0 }, V1: { p: 0 }, U1: { p: 0 } }, inspection: { detect: 1 }, rework: { success: 1, sideEffect: 0 }, quality: { fixSuccess: 1 }, lots: [{ type: 'HOOD', qty: 10 }, { type: 'DOOR', qty: 6 }] },
    // 결함 종류별 처리 경로를 하나씩 보이게 (모두 시연용 주입)
    inject: [
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0001', code: 'W1', detect: true, points: 3 },                 // C03 셀 안 확인 → 현장 재타점 (FIX)
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0002', code: 'M1', escape: true },                            // C07 → C08 재체결
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0003', code: 'W2', detect: true },                            // C03 셀 안 치명 → 격리 → QZ 리프트
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0004', code: 'M2', escape: true },                            // C07 → C06 원공정 복귀 (C08 불가)
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0005', code: 'S1', escape: true, measure: 260, zone: 'perimeter' },   // C07 둘레 실러 중대 — 헴 뒤 접근 불가 → HOLD
      { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0007', code: 'H1', detect: true, measure: 0.9 },              // C05 셀 안 중대 → HOLD(상위 판단) → QH
    ],
  },
  compareModes: {
    id: 'SC-6', label: '수동 vs 자동 비교용 (SC-4 + SC-5 동시)', seed: 6,
    overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 30 }, { type: 'DOOR', qty: 20 }] },
    // 같은 주입을 운영 모드만 바꿔 돌린다 (scenarios/compare.js — 자동 · 수동 3분 뒤 승인 · 수동 무응답)
    inject: [{ at: 600, type: 'EQUIP_WARN', cell: 'C03', code: 'WELD_CURRENT' }, { at: 1500, type: 'EQUIP_WARN', cell: 'C04', code: 'NOZZLE_CLOG' }],
  },
};
