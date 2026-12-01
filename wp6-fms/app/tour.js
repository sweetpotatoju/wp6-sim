// 시연 모드 (자동 투어) — SC-1 → SC-4 → SC-3 → SC-6을 카메라 이동·자막·자동 승인으로 재생한다. DOM 없음.
// 화면(main.js)과 테스트(tests/tour.mjs)가 같은 진행기(TourDirector)를 쓰고, 화면 조작은 io 훅으로만 한다.
//   장면 { sc, mode, title, beats } · 단계(beat):
//     t      시뮬레이션 시각(초)으로 건너뜀 (앞으로만)    speed  배속 (1·2·5·10·20)
//     view   셀 ID · 'AMR-xx'(따라가기) · null(전체 보기) · 생략 = 그대로    tab  대시보드 탭
//     until  (m) => bool — 참이 될 때까지 시뮬레이션을 돌리며 기다림 (max: 시뮬레이션 초, 넘기면 다음으로)
//     act    ['approve', { rule, key }] Agent 제안 승인 · ['compare'] SC-6 비교 실행 · ['ask', 문장] 대화 탭에 질문 — actAt(화면 초) 뒤에
//     hold   화면 초 (기다림이 끝난 뒤 자막을 보여 주는 시간)    text  자막
//     waitLabel  기다리는 동안 머리글 표시 (기본 '기다리는 중…')    progress  (m) => 0~1 — 진행 막대 (기본: hold 경과)

export const SPEEDS = [1, 2, 5, 10, 20];
export const pending = (rule, key = '') => (m) => m.agent.proposals.some((p) => p.status === 'PENDING' && p.rule === rule && p.key.startsWith(key));
const findPending = (m, { rule, key = '' }) => m.agent.proposals.find((p) => p.status === 'PENDING' && p.rule === rule && p.key.startsWith(key));

// 운영자 승인 흉내 (추천안) — 화면 버튼과 같은 경로(sim.agent.decide → OCS 게이트)
export function approvePending(sim, sel) {
  const p = findPending(sim.model, sel);
  if (!p) return { ok: false, why: '대기 중인 제안 없음' };
  return { ...sim.agent.decide(p.id, 'approve', null), id: p.id };
}

export const TOUR = [
  {
    sc: 'normal', mode: 'manual', title: 'SC-1 정상 생산',
    beats: [
      { t: 240, speed: 2, view: null, tab: 'orders', hold: 13, text: '후드·도어 외판을 만드는 10셀 유연생산 라인입니다. 위 줄 C01~C05, 아래 줄 C06~C09, 서쪽 끝에 충전 C10과 변형지그 교체 JCS. AMR 12대가 메인지그에 제품을 싣고 셀을 순서대로 돕니다.' },
      { hold: 11, text: '왼쪽 운영 현황은 출하·UPH·진행 중 WIP·NG, 오른쪽은 운영 시스템 대시보드(OCS · Agent)입니다. 생산지시 탭: 후드 10대 → 도어 8대 로트가 차례로 투입됩니다.' },
      { view: 'C01', speed: 1, hold: 12, text: 'C01 공급·키팅 — 로봇 2대가 카트의 외판·내판·보강재를 AMR 위 변형지그에 올리고 클램프를 닫습니다.' },
      { view: 'C02', hold: 11, text: 'C02 안착·보정 — 측정 헤드가 측정점 4곳을 레이저로 재고, 푸셔가 패널 가장자리를 밀어 맞춘 뒤 다시 잽니다.' },
      { view: 'C03', hold: 12, text: 'C03 가접·본용접 — 로봇 2대가 자기 쪽 용접점을 순서대로 가압·통전합니다. 용접점 수는 레시피에서 나옵니다 (후드 32점 · 도어 24점).' },
      { view: 'C04', hold: 11, text: 'C04 실링 — 노즐 2대가 둘레를 반씩 따라가며 비드를 그리고, 내부 2줄을 더한 뒤 비드를 따라 검사합니다.' },
      { view: 'C05', hold: 12, text: 'C05 해밍 — 이재 로봇이 제품을 해밍 지그로 옮기고, 프레스 2단 하강에 맞춰 헴 플랜지가 접힙니다.' },
      { view: 'C06', speed: 2, hold: 11, text: 'C06 정밀 장착 — 그리퍼로 힌지를 장착하고, 툴 체인저에서 너트러너로 바꿔 볼트를 체결합니다.' },
      { view: 'C07', hold: 11, text: 'C07 검사 — 측정 헤드가 스캔해 OK/NG를 판정합니다. NG는 C08 재작업 → C07 재검사, 2회를 넘으면 격리합니다.' },
      { view: 'C09', hold: 10, text: 'C09 양품·출하 — 클램프가 열리고 진공 그리퍼가 제품을 선반형 출하 랙에 쌓습니다. 빈 AMR은 C10 충전·대기로 돌아갑니다.' },
      { t: 1120, speed: 5, view: 'JCS', until: (m) => !!m.jcs.swap, max: 600, hold: 13, text: '로트 전환 (후드 10 → 도어 8): 도어 지그를 단 AMR이 모자라면 JCS 갠트리가 후드 변형지그를 내리고 도어 지그를 장착합니다. 라인은 멈추지 않습니다.' },
    ],
  },
  {
    sc: 'equipmentFault', mode: 'manual', title: 'SC-4 설비 이상 · Agent 대응',
    beats: [
      { t: 590, speed: 1, view: 'C03', tab: 'equip', hold: 4, text: '08:10, C03 용접기에 전류 이상이 생깁니다 (시나리오 주입). 운영 방식은 수동 — 운영자가 Agent 제안을 승인해야 실행됩니다.' },
      { until: pending('R-EQ1'), max: 120, hold: 12, text: 'Agent(규칙 R-EQ1)가 경고를 감지해 대안 3개를 만들고, 지금 상태를 복제한 트윈으로 15분 앞 출하·NG·고장을 비교했습니다. 오른쪽 위 경보창이 추천안입니다.' },
      { act: ['approve', { rule: 'R-EQ1' }], hold: 11, text: '운영자 승인 → OCS 실행 조건 게이트 5단계 → C03 정지 · C02 배출 보류 · 정비. 방치하면 60초 뒤 고장으로 전이됩니다.' },
      { tab: 'chat', act: ['ask', 'C03 왜 멈췄어?'], actAt: 1.5, hold: 11, text: '운영 대화 탭: 말로 물어보면 공장이 상태·원인을 답합니다. "C04 정비해" 같은 명령은 확인 카드를 거쳐 같은 OCS 게이트로 들어갑니다 (규칙 기반 대화).' },
      { view: 'C02', tab: 'exec', hold: 10, text: 'C02는 작업을 마친 제품을 내보내지 않고 대기합니다. 실행상태 탭에서 OCS 명령이 전송 → 실행 → 완료로 바뀐 것을 볼 수 있습니다.' },
      { speed: 10, view: null, tab: 'equip', until: pending('R-EQ2'), max: 400, hold: 8, text: '정비 중(2분)에는 상류에서 제품이 대기합니다. 정비가 끝나면 Agent(R-EQ2)가 재개를 제안합니다.' },
      { speed: 2, view: 'C03', act: ['approve', { rule: 'R-EQ2' }], hold: 11, text: '재개 승인 → C03 재개 + C02 배출 재개. 멈췄던 자세에서 작업을 이어 갑니다.' },
      { tab: 'agent', hold: 10, text: 'Agent 제안 탭에는 제안마다 관찰·분석·대안별 트윈 예측·결정 기록이 남고, 실행 10분 뒤 실행 전 10분과 출하·NG를 비교한 결과가 붙습니다.' },
    ],
  },
  {
    sc: 'amrDelay', mode: 'manual', title: 'SC-3 AMR 지연 · 배터리',
    beats: [
      // AMR-09는 454초쯤 스스로 충전하러 가서 제안이 만료됨 → 제안이 뜨자마자(1×) 4초 안에 승인
      { t: 434, speed: 1, view: null, tab: 'amr', until: pending('R-LG1', 'LG2'), max: 60, act: ['approve', { rule: 'R-LG1', key: 'LG2' }], actAt: 4, hold: 10, text: 'AMR-09 배터리가 25%로 떨어졌습니다. Agent(R-LG1)가 운반을 마치면 운행에서 빼고 완충까지 충전하자고 제안합니다 → 승인.' },
      { speed: 2, hold: 6, text: '승인 → AMR-09 운행 제외(충전 우선). 다음 투입은 다른 AMR이 맡습니다.' },
      { view: 'AMR-05', until: pending('R-LG1', 'LG1'), max: 120, hold: 9, text: 'AMR-05가 C01 도착 직후 구동부 과전류로 정지했습니다(LED 빨강). 뒤 AMR이 기다립니다. 점검 없이 복구하면 10분 뒤 재발합니다.' },
      { act: ['approve', { rule: 'R-LG1', key: 'LG1' }], hold: 10, text: '승인 → AMR-05는 싣고 있는 제품을 끝까지 운반한 뒤 C10에서 3분 점검을 받습니다. 탑재형이라 제품을 다른 AMR로 옮기지 않고, 다음 투입부터 다른 AMR을 씁니다.' },
      { view: null, hold: 10, text: 'AMR관제 탭: 운행 제외 2대. AMR 12대 − 예비 1대 = 11대 > WIP 상한 7이라 1~2대가 빠져도 처리량은 그대로입니다.' },
      { speed: 20, view: 'C10', until: (m) => !!m.amrs['AMR-05'].excluded?.inspecting, max: 1200, hold: 10, text: 'AMR-05가 C10에서 점검 중입니다. 점검이 끝나면 자동으로 운행에 복귀하고 재발하지 않습니다.' },
    ],
  },
  {
    sc: 'qualityDecision', mode: 'manual', title: 'SC-7 품질 판단 (QDE)',
    beats: [
      { t: 190, speed: 1, view: 'C03', tab: 'quality', until: (m) => m.cells.C03.check?.state === 'FIX', max: 120, hold: 11, text: 'C03이 용접 직후 스스로 결과를 확인(전류·가압)합니다. 미용착 3점을 찾아 그 자리에서 재타점 — 현장 보정. 불량은 생긴 셀에서 먼저 판단합니다.' },
      { speed: 10, view: null, until: (m) => !!m.qz.unload, max: 600, hold: 1, text: '다음 제품은 용접 크랙(치명)이 셀 안에서 발견됐습니다 → 격리 처분 → OCS 승인 뒤 이동…' },
      { speed: 1, view: 'QHZ', hold: 11, text: '격리품은 C07·C08을 거치지 않고 QZ 격리 구역으로 — 하역 리프트(시연용 가정 설비)가 들어 올려 격리 랙으로 옮기고, 빈 AMR은 충전·대기(C10)로 돌아갑니다.' },
      { speed: 10, view: 'C07', until: (m) => m.qdeLog.some((r) => r.kind === 'RETURN'), max: 900, hold: 1, text: 'C07 최종 검사 — 완성품 상태에서 실제로 손댈 수 있는 작업만 재작업 대상으로 봅니다…' },
      { speed: 2, hold: 12, text: '힌지 위치 편차(M2)는 C08이 못 고침 → 원공정 C06 복귀 조건 R1~R6(레시피·툴·접근·경로·안전·병목)을 확인해 승인. C06이 바로 못 받으면 QH에서 대기 — C07은 비워 다음 제품을 검사합니다.' },
      { speed: 10, view: 'QHZ', until: (m) => Object.values(m.products).some((p) => p.woId === 'WO-0007' && p.qc === 'hold' && /^QH-/.test(p.at)), max: 900, hold: 1, text: '판단할 수 없는 불량은 HOLD — 품질 보류 구역(QH)으로…' },
      { speed: 1, tab: 'quality', hold: 11, text: '헴 틈새 중대(재해밍 금지)는 셀에서 고칠 수 없어 상위 판단 요청 → QH 보류. HOLD는 운영자가 판정하기 전까지 그대로이고, 30분이 지나면 관리자 경보가 뜹니다. 자동으로 양품·폐기 처리하지 않습니다.' },
      { act: ['dispose', { wo: 'WO-0007', arg: 'SCRAP' }], actAt: 3, hold: 10, text: '운영자가 품질현황 탭에서 판정합니다 (추천: 격리) → OCS 게이트 → QZ로 이동. 판단 근거·선택지는 대화 탭에서 "WO-0007 왜 보류야?"로도 볼 수 있습니다.' },
    ],
  },
  {
    sc: 'compareModes', mode: 'manual', title: 'SC-6 수동 vs 자동 비교',
    beats: [
      { speed: 5, view: null, tab: 'agent', act: ['compare'], actAt: 2, hold: 20, text: '같은 시드·같은 이상(C03 용접 전류 + C04 노즐 막힘)을 운영 방식만 바꿔 3시간씩 돌립니다 (계산하는 동안 화면이 몇 초 멈춤). 3분 늦게 승인하면 경고가 고장으로 전이되고, 무응답이면 라인이 멈춥니다.' },
      { hold: 10, text: '시연 끝. Agent는 규칙 기반이며 AI 추론이 아닙니다. 모든 명령은 OCS 게이트를 거치고, 대안 효과는 트윈 예측입니다. 위쪽 시나리오 목록에서 직접 조작해 보세요.' },
    ],
  },
];

// 진행기 — tick(화면 경과 초)을 매 프레임 부른다. io: { sim(), start(sc, mode), jump(sec), speed(x), view(id), tab(k), act(name, arg) → { ok }, end() }
export class TourDirector {
  constructor(io, tour = TOUR) {
    this.io = io; this.tour = tour; this.active = false; this.paused = false;
    this.log = [];   // 단계별 결과 (테스트·디버그용): { scene, beat, timeout, act }
  }
  get scene() { return this.tour[this.si]; }
  get beat() { return this.scene?.beats[this.bi]; }
  get total() { return this.tour.reduce((s, x) => s + x.beats.length, 0); }
  get index() { return this.tour.slice(0, this.si).reduce((s, x) => s + x.beats.length, 0) + this.bi; }

  start(si = 0) { this.active = true; this.paused = false; this.enterScene(Math.max(0, Math.min(si, this.tour.length - 1))); }
  stop() { if (!this.active) return; this.active = false; this.paused = false; this.io.end?.(); }
  togglePause() { if (this.active) this.paused = !this.paused; return this.paused; }
  next() { if (this.active) this.enterBeat(this.bi + 1); }
  nextScene() { if (this.active) this.enterScene(this.si + 1); }
  restartScene() { if (this.active) this.enterScene(this.si); }

  enterScene(si) {
    if (si >= this.tour.length) return this.stop();
    this.si = si;
    this.io.start(this.scene.sc, this.scene.mode ?? 'manual');
    this.enterBeat(0);
  }
  enterBeat(bi) {
    if (bi >= this.scene.beats.length) return this.enterScene(this.si + 1);
    this.bi = bi;
    const b = this.beat, io = this.io;
    if (b.t != null && b.t * 1000 > io.sim().now) io.jump(b.t);
    if (b.speed) io.speed(b.speed);
    if (b.view !== undefined) io.view(b.view);
    if (b.tab) io.tab(b.tab);
    this.phase = b.until ? 'wait' : 'hold'; this.t0 = io.sim().now; this.held = 0; this.acted = !b.act;
    this.rec = { scene: this.scene.sc, beat: bi, timeout: false, act: null };
    this.log.push(this.rec);
  }
  tick(rdt) {
    if (!this.active || this.paused) return;
    const b = this.beat, m = this.io.sim().model;
    if (this.phase === 'wait') {
      if (b.until(m)) this.phase = 'hold';
      else if (m.now - this.t0 > (b.max ?? 900) * 1000) { this.rec.timeout = true; this.phase = 'hold'; }
      else return;
    }
    this.held += rdt;
    if (!this.acted && this.held >= (b.actAt ?? 3)) { this.acted = true; this.rec.act = this.io.act(...b.act); }
    if (this.held >= (b.hold ?? 8)) this.enterBeat(this.bi + 1);
  }
  // 자막 패널 표시용 상태
  status() {
    if (!this.active) return null;
    const b = this.beat;
    return {
      scene: this.scene.title, sceneNo: this.si + 1, scenes: this.tour.length, step: this.index + 1, steps: this.total,
      text: b.text, paused: this.paused, waiting: this.phase === 'wait', waitLabel: b.waitLabel ?? '기다리는 중…',
      progress: b.progress ? Math.max(0, Math.min(1, b.progress(this.io.sim().model) || 0)) : this.phase === 'wait' ? 0 : Math.min(1, this.held / (b.hold ?? 8)), hint: !this.acted && b.act?.[0] === 'approve',
    };
  }
}
