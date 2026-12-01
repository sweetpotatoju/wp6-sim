// AS-IS 시나리오 · 시연(자동 투어) 정의 — plain data (docs/20). 모든 조건은 시연용 가정값 (현장 사례 아님).
// 시나리오: { id, label, seed, overrides: { ct, run, stops } } — asis/line.js createAsisLine에 그대로 넘긴다.
// 시연: To-Be와 같은 진행기(app/tour.js TourDirector) 형식 — { sc, title, beats: [{ t, speed, view, until, max, hold, text }] }

export const ASIS_SCENARIOS = {
  normal: { id: 'AS-0', label: '정상 운전 (후드 단일 품종)', seed: 1, overrides: {} },
  supplyDelay: {
    id: 'AS-1', label: '부품 공급 지연 — 내판 랙 4개 · 지게차 보충 10분', seed: 1,
    overrides: { run: { racks: { INNER: { cap: 4, reorder: 1, label: '내판 랙' } }, supplyTripS: 600 } },
  },
  inspectSlow: { id: 'AS-2', label: '검사 지연 — 검사 C/T 100 → 140초 (병목 심화)', seed: 1, overrides: { ct: { L60: 140 } } },
  equipStop: { id: 'AS-3', label: '설비 정지 — 용접 10분 정지 (8:10부터)', seed: 1, overrides: { stops: [{ id: 'L20', at: 600, sec: 600 }] } },
  palletDelay: { id: 'AS-4', label: '출하 지연 — 팔레트 반출 지게차 15분', seed: 1, overrides: { run: { shipTripS: 900 } } },
};

// 시나리오 + 로컬 값(config/asis.local.js) 합치기 — 시나리오 조건이 우선
export function scenarioOverrides(key, local) {
  const o = ASIS_SCENARIOS[key]?.overrides ?? {};
  return {
    ct: { ...(local?.ct ?? {}), ...(o.ct ?? {}) },
    run: { ...(local?.run ?? {}), ...(o.run ?? {}), racks: { ...(local?.run?.racks ?? {}), ...(o.run?.racks ?? {}) } },
    stops: o.stops ?? [],
  };
}

const st = (id, state) => (m) => m.st[id].state === state;

// 한 공정의 작업 한 사이클을 처음부터 끝까지 보여 주는 단계 2개 (asis/line.js 상태를 읽기만 함)
//   ① 새 작업이 막 시작될 때까지 빨리 감기 (×10) ② 그 작업이 끝날 때까지 공정별 배속으로 재생 + 끝난 모습 잠깐
//   진행 막대 = 그 작업의 진행률. 공정이 막혀 시작을 못 하면 max(시뮬레이션 초) 뒤 넘어감
function cycle(id, speed, text) {
  let n0 = null;
  const s = (m) => m.st[id];
  const u = (m) => { const x = s(m); return x.state === 'BUSY' ? (m.now - x.t0) / Math.max(1, x.t1 - x.t0) : n0 != null && x.done > n0 ? 1 : 0; };
  return [
    { view: id, speed: 10, waitLabel: '다음 작업 대기 · 빨리 감기', max: 400, hold: 0, text,
      until: (m) => { const x = s(m); if (x.state === 'BUSY' && u(m) < 0.1) { n0 = x.done; return true; } return false; } },
    { speed, waitLabel: `작업 진행 중 · ${speed}×`, max: 400, hold: 2.5, text, progress: u,
      until: (m) => n0 != null && s(m).done > n0 },
  ];
}

export const ASIS_TOUR = [
  {
    sc: 'normal', title: 'AS-0 현행 라인 흐름',
    beats: [
      { t: 900, speed: 2, view: null, hold: 13, text: '현행(AS-IS) 후드 조립 라인을 일반화한 모델입니다. To-Be와 같은 건물에 공정 9개를 서 → 동 한 줄로 놓았고(가정 배치), 지그는 AMR이 아니라 고정 받침대 위에 있습니다. 제품은 공정 사이 롤러 컨베이어를 타고 다음 공정 지그로 넘어갑니다.' },
      { hold: 11, text: '오른쪽 운영 현황: 공정별 C/T·상태·점유율과 병목. 공정마다 같은 일을 하는 To-Be 셀을 함께 적었습니다. 공정 단계는 일반화한 흐름이고 시간·인원·배치는 시연용 가정값입니다.' },
      ...cycle('SUB', 5, '서브 조립 — 작업자가 박스에서 서브파트를 꺼내 올리고 로봇이 가조립 용접을 합니다. 완성 세트는 대차(2칸)에 쌓여 첫 공정으로 갑니다.'),
      ...cycle('L10', 5, '공급·안착 — 작업자가 랙에서 내판을 들고 와 지그에 놓고, 대차의 서브 조립품을 더해 클램프합니다. To-Be에서는 C01 로봇 키팅과 C02 자동 보정이 하는 일입니다.'),
      ...cycle('L20', 2, '용접 — 로봇 3대가 정해진 순서로 32점을 용접합니다. 경로는 고정이라 위치 편차를 스스로 보정하지 않습니다 (To-Be C03). 끝나면 제품이 컨베이어를 타고 다음 공정으로 갑니다.'),
      ...cycle('L40', 2, '외판 투입·실링 — 작업자가 외판을 놓으면 로봇이 헴 부위 둘레에 실러를 도포합니다 (To-Be C04).'),
      ...cycle('L50', 5, '결합·해밍 — 내·외판을 맞춘 제품이 컨베이어로 프레스에 들어가고, To-Be C05와 같은 프레스가 2단으로 눌러 헴을 접습니다.'),
      ...cycle('L60', 5, '검사 — 작업자 2명이 육안 검사합니다. C/T가 가장 긴 공정이라 라인 전체 속도(패널의 이론 UPH)를 정하고, 앞 공정들은 이 공정이 빌 때까지 기다립니다 (막힘).'),
      ...cycle('L80', 2, '반전·적재 — 로봇이 제품을 들어 세운 뒤 팔레트에 쌓습니다. 팔레트가 차면 지게차가 반출하고, 빈 팔레트가 올 때까지 적재가 멈춥니다.'),
    ],
  },
  {
    sc: 'equipStop', title: 'AS-3 설비 정지 전파',
    beats: [
      { t: 580, speed: 1, view: 'L20', until: st('L20', 'DOWN'), max: 60, hold: 9, text: '08:10, 용접 설비가 멈춥니다 (시나리오 주입 · 10분). 작업 중이던 로봇은 그 자세에서 섭니다.' },
      { speed: 5, view: null, until: (m) => m.st.L10.state === 'BLOCKED' && m.st.L80.state === 'STARVED', max: 600, hold: 12, text: '공정 사이 버퍼가 없어 앞 공정은 막히고(노란 등), 뒤 공정은 하나씩 비어 갑니다. 설비 1대가 서면 라인 전체가 멈춥니다.' },
      { hold: 12, text: 'To-Be에서도 모든 제품이 용접을 거쳐야 하는 것은 같지만, 셀 운영통제(OCS)가 정지 셀 앞 공정의 배출을 보류하고 Agent가 정비·재개를 제안합니다 (To-Be 시연 SC-4 설비 이상과 비교).' },
      { speed: 10, view: 'L20', until: st('L20', 'BUSY'), max: 900, hold: 10, text: '정지가 끝나면 멈췄던 자세에서 용접을 이어 가고, 막혔던 앞 공정부터 다시 흐릅니다. 오른쪽 표의 빨간 "설비 정지" 비중을 보세요.' },
    ],
  },
  {
    sc: 'supplyDelay', title: 'AS-1 부품 공급 지연',
    beats: [
      { speed: 10, view: 'L10', until: st('L10', 'WAIT_MAT'), max: 1800, hold: 11, text: '내판 랙이 작고(4개) 지게차 보충이 늦어지는 경우 — 랙이 비면 첫 공정이 부품을 기다리고(빨간 라벨), 뒤 공정들이 차례로 빕니다.' },
      { speed: 5, view: null, until: (m) => m.st.L10.state === 'BUSY', max: 900, hold: 10, text: '지게차가 랙을 채우면 다시 흐릅니다. 부품 투입이 작업자·지게차 운반에 묶여 있어 물류 지연이 곧 라인 정지가 됩니다.' },
      { hold: 10, text: '시연 끝. 위쪽 목록에서 AS-IS 시나리오(검사 지연·출하 지연 등)를 바꿔 보거나, TO-BE 버튼으로 같은 시점의 To-Be 라인과 비교해 보세요.' },
    ],
  },
];
