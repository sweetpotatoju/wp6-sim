// 운영 정책·가정값 — 커널은 이 값만 해석한다 (셀 ID·제품 종류 하드코딩 없음).
// 근거 문서: docs/02 6절(재작업), docs/03(커널), docs/05(AMR·JCS·교착). 값은 모두 시연용 가정(⚑).
// 시간 값(속도·도킹·교체·점검·충전·고장·정비·재작업·편차·순간 정지)의 원천은 config/timing/ (P10) — 아래 null 칸은 applyTiming이 채운다.
import { TIMING, applyTiming } from './timing/index.js';
import { QUALITY } from './quality.js';

export const POLICIES = {
  // ── 생산계획: 로트 순서 (IMG-5: 후드 10 생산중 → 도어 8 대기) ──
  lots: [{ type: 'HOOD', qty: 10 }, { type: 'DOOR', qty: 8 }],
  replaceScrap: true,          // 최종 불량이면 같은 제품 보충 작업지시를 로트 끝에 추가

  // ── AMR · 메인지그 · 변형지그 (docs/05) ──
  amr: {
    count: 12,                 // 구성도 약 13대 → 12대
    reserve: 1,                // C10에 항상 남겨 둘 예비 AMR (재배차용)
    speedLane: null,           // ← timing amr.speedLane (통로 주행, 적재·빈 차 같은 속도 — 같은 차로에서 추월 없음)
    cellSpeed: null,           // ← timing amr.speedCell (셀 입구·셀 안·포켓·C10 내부)
    alignS: null, unlockS: null,   // ← timing amr.align · amr.unlock
  },
  // 통로 교통 (logistics/traffic.js) — AMR 길이 약 2 m, 차간 1 m 이상
  traffic: { headwayS: 2.5, nodeWindowS: 1.5 },
  // 배터리·충전 (C10 전용, docs/05 9절)
  battery: {
    driveHours: null,          // ← timing battery.driveHours (만충으로 통로 속도 주행 가능 시간)
    idleFactor: 0.1,           // 정지 중 소모 = 주행의 10%
    chargeFullMin: null,       // ← timing battery.chargeFullMin
    opportunistic: 80,         // C10 대기 중 이 값 미만이면 빈 충전 베이로
    mustCharge: 30,            // 이 값 미만이면 투입 배차 제외
    releaseNeed: 35,           // 투입 시 필요한 최소 SOC (전체 경로 + 재작업 여유 + 25%)
  },
  parallel: {},                // What-if Phase 4 병렬 설비 { C03: 2, C05: 2 } — 기본 없음 (config/parallel.js)
  wipCap: 7,                   // OCS WIP 상한 (탑재형: 실제 상한 = min(wipCap, AMR − 예비)).
                               // P3 측정(8h × 시드 3): 5→32.4, 6→37.8, 7→41.9, 8→41.4, 10→41.2 UPH — 7에서 처리량 포화, 그 이상은 막힘·리드타임만 증가
  fixtures: {
    mounted: { HOOD: 8, DOOR: 4 },   // 처음 AMR에 끼워진 변형지그 (AMR 12대)
    rack: { HOOD: 0, DOOR: 4 },      // JCS 보관 랙
  },
  jcs: { swapS: null },        // ← timing jcs.swap
  // AMR 운행 제외 후 점검 시간 · 충전 제외 가능 SOC 상한 · 정지 종류 (recurS: 점검 없이 복구하면 그 뒤 다시 정지, 가정) — P9 SC-3
  amrOps: { inspectS: null, excludeChargeSoc: 80, haltCodes: { DRIVE: { label: '구동부 과전류 정지', recurS: 600 }, OBSTACLE: { label: '안전 스캐너 장애물 정지', recurS: 0 } } },
  hemEquip: 'press',           // C05 해밍 설비: 'press' 테이블형 프레스 2단 / 'roller' 롤러 전용 로봇 2패스 (docs/02 Q16, P6)
  rollerSpeed: null,           // ← timing C05.rollerSpeed (롤러 해밍 이송 속도)

  // ── 공정 시간 편차 (작업 시작 시 단계마다 한 번 뽑음) ──
  // 실제 라인처럼 셀마다 편차가 다르고 오른쪽 꼬리가 긴 로그정규 분포. cv = 제품 한 대 공통 변동계수 (부품 맞춤·측정 재시도가 많은 셀일수록 큼),
  // stepCv = 단계마다 따로 흔들리는 몫. 순간 정지(초코정): 작업마다 확률 p로 단계 사이에 한 번 — 로봇은 앞 단계 끝 자세로 대기. 시간은 s 범위 (가정값)
  timing: {   // cv · stepCv · minorStop.p · minorStop.s ← timing (Cxx.cv · step.cv · Cxx.minorStop.p · minorStop.min/max)
    minorStop: {
      why: {
        C01: ['부품 재파지 (진공 압력 부족)', '카트 부품 위치 재인식'], C02: ['측정값 범위 밖 → 재측정', '로케이터 재안착'],
        C03: ['팁 드레싱', '가압 재확인'], C04: ['노즐 퍼지', '실러 압력 안정 대기'], C05: ['해밍 지그 안착 재확인', '라이트 커튼 재기동'],
        C06: ['볼트 재체결 (토크 미달)', '힌지 정렬 재시도'], C07: ['스캔 재시도 (반사)', '측정 헤드 영점'], C08: ['툴 체인저 재결합'], C09: ['출하 랙 선반 위치 확인', '그리퍼 재파지'],
      },
    },
  },

  // ── 결함 확률 (확률 모델, 물리 원인 해석 아님) ──
  defects: {
    D1: { cell: 'C02', p: 0.008, reworkable: false, label: '치수(갭·단차) 초과' },
    W1: { cell: 'C03', pPerPoint: 0.0008, reworkable: true, label: '용접점 미용착' },   // reworkS ← timing rework.<코드>
    W2: { cell: 'C03', p: 0.002, reworkable: false, label: '용접 크랙·관통' },
    S1: { cell: 'C04', p: 0.02, reworkable: true, label: '비드 끊김·폭 부족' },
    H1: { cell: 'C05', p: 0.015, reworkable: true, label: '헴 틈새·웨이브' },
    H2: { cell: 'C05', p: 0.002, reworkable: false, label: '헴 크랙' },
    M1: { cell: 'C06', p: 0.01, reworkable: true, label: '힌지 토크 NG' },
    // v3·v4 추가 (docs/11 2절, 가정)
    K1: { cell: 'C01', p: 0.01, reworkable: true, label: '부품 누락·오적재' },
    S2: { cell: 'C04', p: 0.008, reworkable: true, label: '실러 과다·누출' },
    M2: { cell: 'C06', p: 0.005, reworkable: true, label: '힌지 위치 편차' },
    V1: { cell: 'C05', p: 0.004, reworkable: true, label: '외관 찍힘·스크래치 (이재·취급)' },
    U1: { cell: 'C07', p: 0.006, reworkable: false, label: '판정 불가 (스캔 실패·측정값 범위 밖)' },
  },
  inspection: { detect: 0.97 },
  rework: {
    max: 2,                    // 제품 1대의 C08 재작업 최대 횟수
    success: 0.9,              // 결함별 재작업 성공률
    sideEffect: 0.03,          // 재작업이 새 결함을 만들 확률
    sideEffectCode: 'S1',
  },

  // ── 라우팅 표 (커널 routing.js가 해석) — C10은 빈 AMR만. when = 제품 처분 상태(qc), '*' = 어느 셀에서든 먼저 봄 ──
  //    QDE 처분(P12): scrap → QZ(격리 하역) · hold → QH(보류) · c08 → C08 · return → 처분 목적지(원공정) · reworked·recheck → C07 재검사 · ok·accept → C09
  routes: {
    '*': [{ when: 'scrap', to: 'QZ' }, { when: 'hold', to: 'QH' }, { when: 'reworked', to: 'C07' }, { when: 'recheck', to: 'C07' }],
    C01: [{ to: 'C02' }], C02: [{ to: 'C03' }], C03: [{ to: 'C04' }], C04: [{ to: 'C05' }], C05: [{ to: 'C06' }], C06: [{ to: 'C07' }],
    C07: [{ when: 'ok', to: 'C09' }, { when: 'accept', to: 'C09' }, { when: 'c08', to: 'C08' }, { when: 'return', to: '@disposition' }],
    QH: [{ when: 'accept', to: 'C09' }, { when: 'c08', to: 'C08' }, { when: 'return', to: '@disposition' }],
    C08: [{ when: 'quarantined', to: 'C10', empty: true }],
    C09: [{ to: 'C10', empty: true }],
    QZ: [{ to: 'C10', empty: true }],
  },
  // C07·C08 사이 대기 포켓을 쓰는 이동 (docs/05 7.1)
  pocketPairs: [['C07', 'C08'], ['C08', 'C07']],
  pockets: 2,                  // 0이면 포켓 없음 (교착 시험용)
  c07ExitGuard: true,          // C07 출구 용량 (docs/15 4절): 빈 출구 버퍼(포켓 + QH) ≥ 1일 때만 신규품 진입 — false는 교착 감지 시험용
  // 같은 셀로 들어가려는 AMR이 여럿일 때의 우선순위 (작을수록 먼저)
  entryPriority: { 'C08>C07': 1, 'PK>C07': 1, 'C07>C08': 2, 'PK>C08': 2, 'C02>C03': 3 },

  // ── 설비 이상 ──
  faults: {
    random: true,
    mtbfH: null, mttrS: null,  // ← timing fault.<셀>.mtbfH · fault.mttrMin/Max
    autoResume: false,         // P7: 수리 후 셀은 정지 상태로 남고, OCS 재개 명령(Agent 제안·승인)이 있어야 재개
    warnEscalateS: null,       // ← timing fault.warnEscalate (경고형 이상 방치 시 고장으로 전이, escalate인 종류만)
    // 경고 종류: defectMul 결함률 배수 · escalate 고장 전이 · silent 설비 경보 없음(센서로 안 잡힘 → Agent가 NG 추세로 찾아야 함)
    warnTypes: {
      WELD_CURRENT: { label: '용접 전류 이상', defectMul: 8, escalate: true, silent: false },
      NOZZLE_CLOG: { label: '실링 노즐 막힘', defectMul: 20, escalate: false, silent: true },   // 비드 끊김 약 40% (시연용)
    },
    warnDefectMul: 8,          // warnTypes에 없는 경고의 결함률 배수
  },

  // ── OCS · Agent (docs/06) ──
  ops: {
    mode: 'auto',              // 'manual'(운영자 승인) | 'auto'(추천안 자동 실행) — 화면 시연 기본은 수동(IMG-5 승인 버튼)
    ackS: 0.3,                 // OCS 명령 전송 → 셀 수신·실행 지연
    agentTickS: 1,             // Agent 관찰 주기
    maintS: null,              // ← timing ops.maint (정비 지시 소요)
    reviewMin: 10,             // 실행 결과 비교 구간 (분)
    twinMin: 15,               // 대안 비교 트윈 전방 실행 (분)
    ngWindow: 8, ngRate: 0.25, // NG 증가 판정: 최근 8대(첫 검사) 중 25% 이상
    qaCoolMin: 15,             // 같은 셀 품질 제안 재발 방지 (분)
    qa3WindowMin: 60, qa3Count: 3,   // R-QA3: 같은 셀 셀 안 확인 결함 60분 안 3건 이상 → 정비 제안 (v4 후속)
  },

  // ── 교착 감지·복구 (docs/05 8절) ──
  deadlock: { watchdogS: 1, stallS: 120, unresolvedS: 300 },

  // ── 부품 보충 · 완성품 반출 (C-9, logistics/material.js) — 지게차 2대 · 시간은 timing forklift.* (가정) ──
  material: {
    supply: { cell: 'C01', cap: 20, low: 6 },   // C01 부품 카트 세트 수 · 보충 시작 재고
    ship: { cell: 'C09', cap: 5 },              // 출하 랙 1개 적재 수 (선반 5단) · 랙 2개 교대
  },

  // ── 품질 판단 (P11·P12, config/quality.js) — QH 칸 수·HOLD 경보·한도·셀 안 검출률. overrides.quality로 바꿀 수 있음 ──
  quality: QUALITY,

  // ── 공정시간 (P10, config/timing/) — 값 · 출처. overrides.time으로 시나리오·테스트가 바꿀 수 있음 ──
  time: TIMING.time, timeSrc: TIMING.timeSrc,
};
applyTiming(POLICIES);
