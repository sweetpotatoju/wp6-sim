// 운영 대화 (agent/chat.js) — 질문 종류별 답 · 명령은 확인 전 실행 안 됨 · OCS 게이트(출처 chat) · 예측 · Agent 제안 승인
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { reply, execute, parseCommand, EXAMPLES } from '../agent/chat.js';

const t = suite('운영 대화 (채팅)');
const sc = SCENARIOS.equipmentFault, sim = createSim({ seed: sc.seed, scenario: sc }), m = sim.model;
sim.setMode('manual'); sim.advanceTo(300000);

// 1) 질문: 모델을 읽기만 함 (해시 그대로)
const h0 = sim.hash(), n0 = m.ocs.cmds.length;
const qa = {
  '지금 상황 어때?': /출하 \d+대/, '병목 어디야?': /병목은 C0\d/, 'C03 상태': /C03 가접·본용접/, 'C02 왜 멈췄어?': /^C02: /,
  'AMR-05 어디 있어?': /AMR-05: .*위치/, 'AMR 상황은?': /AMR 12대/, '품질은?': /검사 NG/, '로트 알려줘': /LOT-01 후드/, '도움말': /이렇게 물어보세요/, '아무말 대잔치': /잘 모르겠어요/,
};
const bad = Object.entries(qa).filter(([q, re]) => !re.test(reply(sim, q).text)).map(([q]) => `${q} → ${reply(sim, q).text.split('\n')[0]}`);
t.check(`질문 ${Object.keys(qa).length}종 답변`, !bad.length, bad.join(' | '));
t.check('질문은 상태를 바꾸지 않음 (해시·명령 수 그대로)', sim.hash() === h0 && m.ocs.cmds.length === n0);
t.check('셀·AMR 질문은 카메라 이동 대상 포함', reply(sim, 'C05 보여줘').focus === 'C05' && reply(sim, 'AMR-03 어디?').focus === 'AMR-03');
const ex = EXAMPLES.filter((e) => /잘 모르겠어요/.test(reply(sim, e).text));
t.check('예시 문장은 모두 알아들음', !ex.length, ex.join(', '));

// 2) 명령 해석: 확인 카드만 만들고 실행하지 않음
const parse = {
  'C04 정비해': ['CELL_STOP:C04', 'FEED_HOLD:C03', 'MAINT:C04'], 'C03 멈춰': ['CELL_STOP:C03'], 'C03 75%로 감속': ['CELL_SPEED:C03'],
  'C02 배출 보류': ['FEED_HOLD:C02'], 'AMR-07 운행 제외': ['AMR_EXCLUDE:AMR-07'], '도어 먼저 투입해': ['LOT_REORDER:LOT-02'],
};
const pbad = Object.entries(parse).filter(([q, want]) => (parseCommand(sim, q) ?? []).map((c) => `${c.code}:${c.target}`).join() !== want.join()).map(([q]) => q);
t.check('명령 문장 해석 (정비 = 정지 + 상류 보류 + 정비 묶음)', !pbad.length, pbad.join(', '));
const r = reply(sim, 'C04 정비해');
t.check('명령은 확인 카드만 — 확인 전 OCS 명령 없음', !!r.confirm && m.ocs.cmds.length === n0 && r.focus === 'C04');

// 3) 실행: OCS 게이트 경유 (출처 chat) → 커널 반영 · 거절은 사유 그대로
const ok = execute(sim, r.confirm.cmds);
sim.advanceTo(m.now + 1000);
const recs = m.ocs.cmds.filter((c) => c.source === 'chat');
t.check('확인 → OCS 전송 (출처 chat) → C04 정비', ok.ok && recs.length === 3 && recs.every((c) => c.state === 'DONE') && !!m.cells.C04.maint, ok.text);
const rej = execute(sim, parseCommand(sim, 'C04 재개해'));
t.check('게이트 거절은 사유와 함께 답함 (정비 중 재개 불가)', !rej.ok && /거절/.test(rej.text), rej.text.split('\n')[0]);
t.check('"왜" 질문: 정비 중인 이유와 명령 출처', /정비 중.*대화 명령/.test(reply(sim, 'C04 왜 멈췄어?').text), reply(sim, 'C04 왜 멈췄어?').text);

// 4) 예측: 명령을 넣은 경우와 안 넣은 경우 15분 비교 — 지금 시뮬레이션은 그대로
{
  const h1 = sim.hash(), w = reply(sim, 'C03 50%로 돌리면?');
  t.check('"~하면?" 예측: 15분 트윈 비교 + 실행 카드 · 원래 상태 그대로', /그대로: 출하 \d+.*\n· 실행하면: 출하 \d+/.test(w.text) && !!w.confirm && sim.hash() === h1, w.text.split('\n').slice(2, 4).join(' / '));
}

// 5) Agent 제안: 대화에서 승인
{
  sim.advanceTo(605000);
  const w = reply(sim, 'C03 왜 그래?').text;
  t.check('경고 중인 셀: 경고·고장 전이·대기 제안까지 답함', /용접 전류 이상 경고/.test(w) && /Agent 제안 AG-/.test(w) && /⚠ C03/.test(reply(sim, '상황 어때?').text), w.split('\n').slice(1).join(' / '));
  const a = reply(sim, '승인');
  t.check('"승인" → 가장 최근 대기 제안 (R-EQ1)', a.decide === 'approve' && m.agent.proposals.find((p) => p.id === a.proposal)?.rule === 'R-EQ1', a.text.split('\n')[0]);
  const d = sim.agent.decide(a.proposal, a.decide);
  t.check('승인 → OCS 실행 (C03 정지·정비)', d.ok && (sim.advanceTo(m.now + 1000), !!m.cells.C03.maint));
}

// 6) 품질 보류(HOLD) 대화 (P13): 목록 · 근거 · 판정 명령(확인 카드 → OCS QDE_DISPOSITION)
{
  const q = createSim({ seed: 3, overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 8 }] }, scenario: { inject: [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0002', code: 'H1', detect: true, measure: 1.0 }] } }), qm = q.model;
  q.setMode('manual'); q.advanceTo(1500e3);
  t.check('"보류 목록" → HOLD 제품과 근거', /보류 1건/.test(reply(q, '보류 목록').text) && /WO-0002/.test(reply(q, '보류 목록').text), reply(q, '보류 목록').text.split('\n')[1]);
  const w = reply(q, 'WO-0002 왜 보류야?');
  t.check('"WO 왜 보류야?" → 결함·판단 근거·선택지 · 카메라는 그 AMR', /헴 틈새/.test(w.text) && /선택지/.test(w.text) && /^AMR-/.test(w.focus ?? ''), w.text.split('\n').slice(1, 3).join(' / '));
  const c = reply(q, 'WO-2 격리해');
  t.check('"WO 격리해" → 확인 카드 (QDE_DISPOSITION SCRAP) · 실행 전 변화 없음', c.confirm?.cmds[0]?.code === 'QDE_DISPOSITION' && c.confirm.cmds[0].arg === 'SCRAP' && Object.values(qm.products).find((p) => p.woId === 'WO-0002').qc === 'hold');
  const r = execute(q, c.confirm.cmds); q.advanceTo(q.now + 120e3);
  const p2 = Object.values(qm.products).find((p) => p.woId === 'WO-0002');
  t.check('실행 → OCS 게이트 → 격리(QZ) 진행·완료', r.ok && (p2.qc === 'scrap' || p2.stage === 'SCRAPPED'), `${p2.stage} @ ${p2.at}`);
}
t.done();
