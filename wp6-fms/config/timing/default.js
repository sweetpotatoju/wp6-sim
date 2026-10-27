// 공정시간 기본값 (docs/13 · docs/15 5절) — 모두 DEMO_PLACEHOLDER: 시연용 임시값이며 실제 제조 사양이 아님.
// 실측·사양값은 site.js (tools/import-timing.mjs가 CSV에서 생성)로 같은 키를 덮어쓴다. 코드는 이 키로만 시간을 읽는다.
// 값 v: 숫자 또는 null(입력 없음). unit: s · m/s · min · h · ratio. 셀 사이클(cycle)은 비워 두면 단계 합을 쓴다.
const D = (v, unit, note = '') => ({ v, unit, src: 'DEMO_PLACEHOLDER', note });
const CELLS = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09'];

export const DEFAULT_TIMING = {
  // ── 작업 단계 (cells/sequences.js) ──
  'C01.arrive': D(3, 's', 'AMR 도착·위치 확인·레시피 로드'), 'C01.pickOuter': D(12, 's', '외판 피킹 → 변형지그 안착'), 'C01.innerSub': D(15, 's', '내판 안착 ∥ 서브파트·보강재 적재'), 'C01.preclamp': D(3, 's', '레일 클램프 예비 잠금'),
  'C02.arrive': D(3, 's'), 'C02.measure': D(5, 's', '1차 측정'), 'C02.correct': D(8, 's', '보정'), 'C02.remeasure': D(4, 's'), 'C02.clamp': D(3, 's', '본 클램프'),
  'C03.arrive': D(3, 's'), 'C03.toStart': D(2, 's'), 'C03.approach': D(1.2, 's'), 'C03.tackPerPoint': D(2.2, 's', '가접 1점 (로봇 2대 분담 전)'), 'C03.mainPerPoint': D(2.4, 's', '본용접 1점 (분담 전)'), 'C03.verify': D(2, 's', '전류·가압 확인'), 'C03.exit': D(2.5, 's'),
  'C04.arrive': D(3, 's'), 'C04.approach': D(2, 's'), 'C04.sealSpeed': D(0.3, 'm/s', '실링 도포 속도'), 'C04.beadInspectSpeed': D(0.8, 'm/s', '비드 검사 속도'), 'C04.exit': D(2, 's'),
  'C05.dock': D(3, 's'), 'C05.pick': D(6, 's'), 'C05.toHemJig': D(7, 's'), 'C05.fix': D(3, 's'), 'C05.pressBase': D(7, 's'), 'C05.pressPerRef': D(7, 's', '기준 헴 길이당 추가'), 'C05.pressRefLen': D(5.2, 'm'),
  'C05.rollerBase': D(4, 's'), 'C05.rollerSpeed': D(0.8, 'm/s', '롤러 해밍 이송 속도'), 'C05.retrieve': D(6, 's'), 'C05.reseat': D(7, 's'),
  'C06.arrive': D(3, 's'), 'C06.hingePer': D(7, 's', '힌지 1개 피킹·정렬·장착'), 'C06.toolChange': D(6, 's'), 'C06.boltPer': D(3, 's', '볼트 1개 체결'), 'C06.exit': D(6, 's'),
  'C07.arrive': D(3, 's'), 'C07.scan': D(10, 's'), 'C07.judge': D(1, 's'), 'C07.rearrive': D(3, 's'), 'C07.rescan': D(6, 's'),
  'C08.arrive': D(3, 's'), 'C08.toolChange': D(4, 's', '툴 교환 1회 (가져오기·돌려놓기 2회)'), 'C08.scrapMove': D(12, 's'), 'C08.reworkReq': D(1, 's'),
  'C09.arrive': D(3, 's'), 'C09.unclamp': D(3, 's'), 'C09.unload': D(14, 's'),
  // ── 재작업 (C08 결함별 보수 시간 · 원공정 복귀 레시피) ──
  'rework.W1': D(15, 's'), 'rework.S1': D(20, 's'), 'rework.H1': D(25, 's'), 'rework.M1': D(8, 's'), 'rework.default': D(10, 's'),
  'rework.S2': D(10, 's', '실러 닦아 내기'), 'rework.V1': D(15, 's', '외관 연마·터치업'),
  'rework.W1.C03': D(20, 's', 'C03 복귀 재타점'), 'rework.S1.C04': D(25, 's', 'C04 복귀 재도포'), 'rework.M1.C06': D(12, 's', 'C06 복귀 재체결'), 'rework.M2.C06': D(22, 's', 'C06 복귀 힌지 재장착'),
  // ── 셀 안 품질 확인 · 현장 보정 (P11, docs/15 2절) — 사이클에 포함 ──
  'C01.check': D(2, 's', '부품 누락·오적재 확인'), 'C02.check': D(2, 's', '위치·안착 확인'), 'C05.check': D(3, 's', '해밍 형상·틈새 확인'), 'C06.check': D(2, 's', '힌지 위치·토크 확인'), 'C08.check': D(3, 's', '재작업 결과 재확인'),
  'check.recheck': D(2, 's', '현장 보정 뒤 재확인'),
  'fix.K1': D(9, 's', '부품 재적재 (서브파트 카트 왕복 — 관절 속도 여유)'), 'fix.D1': D(8, 's', '재보정·재측정'), 'fix.W1': D(8, 's', '재타점'), 'fix.S1': D(10, 's', '재도포'), 'fix.S2': D(6, 's'), 'fix.M1': D(6, 's', '재체결'), 'fix.M2': D(14, 's', '힌지 재장착'),
  'qz.unload': D(40, 's', 'QZ 리프트 격리 하역'),
  // ── 지게차 (C-9) ──
  'forklift.supply': D(180, 's', '슈퍼마켓 랙 → C01 부품 카트 보충 1회 (왕복·적재)'), 'forklift.rackSwap': D(240, 's', 'C09 찬 출하 랙 반출 → 빈 랙 반입 (왕복)'),
  // ── AMR · JCS · 충전 ──
  'amr.speedLane': D(1.2, 'm/s'), 'amr.speedCell': D(0.8, 'm/s'), 'amr.align': D(3, 's', '정밀 도킹'), 'amr.unlock': D(2, 's', '로케이터 해제'),
  'amr.inspect': D(180, 's', '운행 제외 후 점검'), 'battery.driveHours': D(3, 'h'), 'battery.chargeFullMin': D(60, 'min'),
  'jcs.swap': D(90, 's', '변형지그 교체'),
  // ── 설비 정지·복구 ──
  ...Object.fromEntries(CELLS.map((c, i) => [`fault.${c}.mtbfH`, D([10, 10, 6, 8, 8, 10, 14, 12, 12][i], 'h')])),
  'fault.mttrMin': D(60, 's'), 'fault.mttrMax': D(180, 's'), 'fault.warnEscalate': D(60, 's', '경고 방치 시 고장 전이'), 'ops.maint': D(120, 's', '정비 지시 소요'),
  // ── 편차 · 순간 정지 (확률 모델 — 기준 시간과 따로) ──
  ...Object.fromEntries(CELLS.map((c, i) => [`${c}.cv`, D([0.08, 0.07, 0.04, 0.05, 0.04, 0.07, 0.05, 0.10, 0.06][i], 'ratio', '제품 한 대 공통 변동계수')])),
  'step.cv': D(0.03, 'ratio'),
  ...Object.fromEntries(CELLS.map((c, i) => [`${c}.minorStop.p`, D([0.08, 0.06, 0.05, 0.05, 0.04, 0.07, 0.04, 0.03, 0.05][i], 'ratio')])),
  'minorStop.min': D(5, 's'), 'minorStop.max': D(35, 's'),
  // ── 셀 총 사이클 (정미, 도킹 완료 → 마지막 단계 끝, 제품별) — 입력 없음(null)이면 단계 합 (docs/15 5절 합산 규칙) ──
  ...Object.fromEntries(CELLS.flatMap((c) => ['HOOD', 'DOOR'].map((t) => [`${c}.cycle.${t}`, D(null, 's', '셀 총 사이클 (실측 입력 대기)')]))),
};
