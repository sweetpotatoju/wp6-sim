// OCS · Agent (P7) — 지시서 15절 "OCS 명령이 실제 시뮬레이션 상태에 반영되는지" + 구성도 IMG-5·6 흐름
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { validate } from '../ocs/gate.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('OCS · Agent');
const S = (s) => s * 1000;

// 1) 실행 조건 게이트 — 거절 사례
{
  const sim = createSim({ seed: 1, overrides: { faults: { random: false } } }), m = sim.model;
  sim.advanceTo(S(300));
  const rej = (cmd) => validate(m, cmd);
  t.check('해석: 알 수 없는 명령 거절', !rej({ code: 'FLY' }).ok);
  t.check('대상: C10·없는 셀 거절', !rej({ code: 'CELL_STOP', target: 'C10' }).ok && !rej({ code: 'CELL_STOP', target: 'C99' }).ok);
  t.check('실행 가능성: 정지 아닌 셀 재개 거절', !rej({ code: 'CELL_RESUME', target: 'C03' }).ok);
  t.check('실행 가능성: 작업 중 셀 정비는 정지 먼저', (() => { const r = rej({ code: 'MAINT', target: 'C01' }); return m.cells.C01.state === 'IDLE' || !r.ok; })());
  t.check('파싱: 속도 범위 밖 거절', !rej({ code: 'CELL_SPEED', target: 'C03', arg: 2 }).ok);
  const [rec] = sim.ocs.submit({ code: 'CELL_RESUME', target: 'C05' });
  t.check('거절된 명령은 REJECTED로 기록, 커널 변화 없음', rec.state === 'REJECTED' && rec.gate.some((g) => g.status === 'fail') && !m.cells.C05.stopped);
  // 묶음: 정지 → 정비 (같은 묶음 안의 정지를 반영해 정비 허용)
  const recs = sim.ocs.submit([{ code: 'CELL_STOP', target: 'C03' }, { code: 'MAINT', target: 'C03' }]);
  t.check('묶음 명령: 정지 뒤 정비 허용', recs.every((r) => r.state === 'SENT'));
  sim.step(0.5);
  t.check('수신 확인 지연 후 실행 → 커널 상태 반영 (정지 + 정비)', recs.every((r) => r.state === 'DONE') && m.cells.C03.stopped && m.cells.C03.state === 'MAINT');
  sim.step(m.cfg.ops.maintS + 1);
  t.check('정비 완료 후 정지 상태 유지 (재개 명령 필요)', m.cells.C03.state === 'STOPPED' && !m.cells.C03.maint);
}

// 2) IMG-5·6 흐름 — 수동 모드: 제안은 승인 전까지 실행되지 않음
{
  const sim = createSim({ seed: 4, scenario: SCENARIOS.equipmentFault }), m = sim.model;
  sim.setMode('manual');
  sim.advanceTo(S(605));
  const p = m.agent.proposals.find((x) => x.rule === 'R-EQ1');
  t.check('경고 감지 → Agent 제안 (규칙 R-EQ1)', !!p && p.cell === 'C03' && p.status === 'PENDING', p?.title);
  t.check('대안 3개 + 트윈 15분 비교 결과', p.options.length === 3 && p.options.every((o) => o.twin && Number.isFinite(o.twin.shipped)), p.options.map((o) => `${o.key}:출하${o.twin.shipped}/고장${o.twin.faults}`).join(' '));
  t.check('추천안 = 정지·C02 대기·정비 (IMG-5 문구)', p.recommended === 'A' && /C02에서 대기/.test(p.options[0].label));
  t.check('승인 전에는 셀이 멈추지 않음', !m.cells.C03.stopped);
  sim.agent.decide(p.id, 'approve');
  sim.step(1);
  t.check('승인 → OCS 실행 → C03 정지(정비) · C02 배출 보류 (IMG-6)', m.cells.C03.stopped && m.cells.C02.holdOut && ['MAINT', 'STOPPED'].includes(m.cells.C03.state));
  t.check('정지 조치로 고장 전이 없음', !m.cells.C03.fault);
  sim.advanceTo(S(600 + m.cfg.ops.maintS + 10));
  const r = m.agent.proposals.find((x) => x.rule === 'R-EQ2' && x.cell === 'C03');
  t.check('정비 완료 → 재개 제안', r?.status === 'PENDING');
  sim.agent.decide(r.id, 'approve'); sim.step(1);
  t.check('재개 승인 → C03 작업 재개 · C02 배출 재개', !m.cells.C03.stopped && !m.cells.C02.holdOut);
  runWithOperator(sim, S(3 * 3600));
  t.check('로트 모두 완료 (품질 HOLD는 운영자 판정 가정)', sim.kpi().lots.every((l) => l.state === 'DONE'));
  t.check('실행 결과 비교(전후 10분) 기록', !!p.review?.after && !!r.review?.after, JSON.stringify(p.review));
}

// 3) 거부하면 아무 조치 없음 → 경고가 고장으로 전이
{
  const sim = createSim({ seed: 4, scenario: SCENARIOS.equipmentFault }), m = sim.model;
  sim.setMode('manual'); sim.advanceTo(S(605));
  const p = m.agent.proposals.find((x) => x.rule === 'R-EQ1');
  sim.agent.decide(p.id, 'reject');
  sim.advanceTo(S(700));
  t.check('거부 → 조치 없음 → 경고가 고장으로 전이 (트윈 예측과 일치)', p.status === 'REJECTED' && m.log.some((e) => e.type === 'EQUIP_FAULT' && e.cell === 'C03') && p.options.find((o) => o.key === 'C').twin.faults > 0);
}

// 4) 센서로 안 잡히는 품질 이상 — Agent가 NG 추세로 원인 셀 추정 (자동 모드)
{
  const sim = createSim({ seed: 5, scenario: SCENARIOS.ngRework }), m = sim.model;
  sim.advanceTo(S(3600));
  const q = m.agent.proposals.find((x) => x.rule === 'R-QA1');
  t.check('NG 증가 → 원인 셀 C04 추정 → 정비(노즐 클리닝) 제안', q?.cell === 'C04' && /노즐 클리닝/.test(q.options[0].label), q?.obs);
  t.check('자동 모드: 추천안 실행 · 경고 해제', q.status === 'EXECUTED' && !m.cells.C04.warn);
  t.check('감지 시각 (막힘 10분 뒤 시작)', q.t > S(600) && q.t < S(600 + 20 * 60), `${((q.t - S(600)) / 60000).toFixed(1)}분 뒤`);
  t.check('모든 Agent·QDE 조치가 OCS 게이트 경유', m.ocs.cmds.filter((c) => c.source === 'agent').length > 0 && m.log.filter((e) => e.type === 'CMD_EXEC').every((e) => ['agent', 'manual', 'scenario', 'system', 'qde', 'chat'].includes(e.source)) && m.log.filter((e) => e.type === 'QDE_DISPOSITION').length === m.log.filter((e) => e.type === 'CMD_EXEC' && /^QDE_/.test(e.code)).length);
}

// 5) 재현성: 같은 시드·같은 결정이면 같은 제안·같은 결과
{
  const run = () => { const s = createSim({ seed: 4, scenario: SCENARIOS.equipmentFault }); s.advanceTo(S(1800)); return s.hash(); };
  t.check('Agent·OCS 포함 시드 재현', run() === run());
}
t.done();
