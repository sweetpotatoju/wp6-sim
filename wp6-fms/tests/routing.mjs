// 라우팅·재작업 (지시서 15절 + v4) — QDE 처분별 경로: C08 재작업 · 원공정 복귀 · 셀 안 격리(QZ) · HOLD(QH, 수동 판정)
// C10이 제품 공정에 없음 · 제품 상태 유지 · 무한 반복 없음
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('라우팅·재작업 (QDE 처분 경로)');
const H = 3600 * 1000;
const base = { faults: { random: false }, lots: [{ type: 'HOOD', qty: 12 }] };
export const NO_DEFECTS = { D1: { p: 0 }, W1: { pPerPoint: 0 }, W2: { p: 0 }, S1: { p: 0 }, S2: { p: 0 }, H1: { p: 0 }, H2: { p: 0 }, M1: { p: 0 }, M2: { p: 0 }, K1: { p: 0 }, V1: { p: 0 }, U1: { p: 0 } };
const wo = (sim, id) => Object.values(sim.model.products).find((x) => x.woId === id);
const run = (seed, inject, over = {}, hours = 4, op = 600) => { const s = createSim({ seed, overrides: { ...base, defects: NO_DEFECTS, inspection: { detect: 1 }, rework: { sideEffect: 0 }, ...over }, scenario: { inject } }); return runWithOperator(s, hours * H, { holdDelayS: op }); };

// 1) 결함 없음 → 모든 제품 C01~C07 → C09
{
  const sim = createSim({ seed: 1, overrides: { ...base, defects: NO_DEFECTS } });
  sim.advanceTo(4 * H);
  const ps = Object.values(sim.model.products);
  t.check('결함 없음: 12대 모두 출하', sim.kpi().shipped === 12 && ps.every((p) => p.stage === 'SHIPPED'));
  t.check('경로 = C01…C07,C09', ps.every((p) => p.history.join() === 'C01,C02,C03,C04,C05,C06,C07,C09'), ps[0].history.join());
}

// 2) C07에서 찾은 경미한 실링 끊김(셀 안 확인에서 놓침) → QDE: C08 → OCS 승인 → C08 보수 → C07 재검사 → C09
{
  const sim = run(2, [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0002', code: 'S1', escape: true, measure: 80, zone: 'inner' }], { rework: { success: 1, sideEffect: 0 } });
  const p = wo(sim, 'WO-0002'), m = sim.model;
  t.check('NG(S1 경미) → C08 → C07 재검사 → C09', p.history.join() === 'C01,C02,C03,C04,C05,C06,C07,C08,C07,C09', p.history.join());
  t.check('재작업 1회, 결함 해소 · 출하', p.reworkCount === 1 && p.defects.every((d) => d.fixed) && p.stage === 'SHIPPED');
  const dec = m.log.filter((e) => e.type === 'QDE_DECISION' && e.wo === 'WO-0002');
  t.check('QDE 판단 C08 → OCS QDE_ROUTE(출처 qde) 승인 후 이동', dec[0]?.kind === 'C08' && m.ocs.cmds.some((c) => c.cmd.code === 'QDE_ROUTE' && c.cmd.target === 'WO-0002' && c.source === 'qde' && c.state === 'DONE'), dec.map((e) => e.reason).join(' | '));
  const ins = m.log.filter((e) => e.type === 'INSPECT_RESULT' && e.wo === 'WO-0002').map((e) => e.qc);
  t.check('검사 결과 순서 ng → ok', ins.join() === 'ng,ok', ins.join());
}

// 3) 셀 안 확인: C03 용접 미용착 → 그 자리에서 재타점(FIX) → C07로 가지 않고 정상 흐름
{
  const sim = run(3, [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0003', code: 'W1', detect: true, points: 3 }], { quality: { fixSuccess: 1 } });
  const p = wo(sim, 'WO-0003'), m = sim.model;
  const chk = m.log.filter((e) => e.type === 'CELL_CHECK' && e.wo === 'WO-0003' && e.cell === 'C03').map((e) => e.state);
  t.check('C03 셀 안 확인 FIX → 재확인 OK → 정상 경로 출하', chk.join() === 'FIX,OK' && p.history.join() === 'C01,C02,C03,C04,C05,C06,C07,C09' && p.stage === 'SHIPPED', `${chk.join()} · ${p.history.join()}`);
  t.check('현장 보정 단계가 C03 작업 안에 들어감 (C03-FIX-W1)', m.log.some((e) => e.type === 'STEP_END' && e.cell === 'C03' && e.step === 'C03-FIX-W1'));
}

// 4) 치명 결함(용접 크랙)을 셀 안에서 발견 → 상위 판단(HOLD 상태) → 격리 처분 → C03에서 바로 QZ로 (C07·C08 거치지 않음) → 리프트 하역 → 보충 WO
{
  const sim = run(4, [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0001', code: 'W2', detect: true }]);
  const p = wo(sim, 'WO-0001'), m = sim.model;
  t.check('W2 → C03 셀 안 HOLD → 격리 → QZ 하역 → SCRAPPED', p.stage === 'SCRAPPED' && p.history.at(-1) === 'C03' && !p.history.includes('C07') && !p.history.includes('C08') && m.log.some((e) => e.type === 'QZ_UNLOAD' && e.wo === 'WO-0001') && p.at === 'rack:QZ', p.history.join());
  t.check('보충 작업지시 추가 (12대 출하 + 격리 1)', sim.kpi().shipped === 12 && sim.kpi().scrapped === 1, JSON.stringify(sim.kpi().lots));
}

// 5) C07 원공정 복귀: 힌지 위치 편차(M2)는 C08 불가 → C06 복귀 조건 R1~R6 충족 → C06 재장착 → C07 재검사
{
  const sim = run(5, [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0002', code: 'M2', escape: true }], { rework: { success: 1, sideEffect: 0 } });
  const p = wo(sim, 'WO-0002'), m = sim.model;
  const dec = m.log.find((e) => e.type === 'QDE_DECISION' && e.wo === 'WO-0002');
  t.check('M2 → QDE RETURN(C06) → 버퍼 대기 → C06 재작업 → C07 → C09', dec?.kind === 'RETURN' && dec.to === 'C06' && /C06,C07,C06,C07,C09$/.test(p.history.join()) && p.stage === 'SHIPPED', `${dec?.reason} · ${p.history.join()}`);
  t.check('복귀 셀에서는 재작업 레시피만 (C06-RT-M2), 정상 공정 반복 없음', m.log.some((e) => e.type === 'STEP_END' && e.step === 'C06-RT-M2') && m.log.filter((e) => e.type === 'STEP_END' && e.step === 'C06-2').length === sim.model.stats.released);
}

// 6) 재작업으로 안 고쳐지는 결함 → C08 1회 → 같은 결함 재발 → HOLD(QH) → 운영자 판정 전까지 유지 → 30분 경보 → 판정(격리) → QZ
{
  const sim = run(6, [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0001', code: 'H1', persistent: true, escape: true, measure: 0.3 }], {}, 5, 45 * 60);
  const p = wo(sim, 'WO-0001'), m = sim.model;
  const kinds = m.log.filter((e) => e.type === 'QDE_DECISION' && e.wo === 'WO-0001').map((e) => e.kind);
  t.check('H1(경미) → C08 → 재검사 NG → 반복 방지 HOLD', kinds.join() === 'C08,HOLD' && p.history.join().includes('C07,C08,C07'), `${kinds.join()} · ${p.history.join()}`);
  const holdIn = m.log.find((e) => e.type === 'QH_IN' && e.wo === 'WO-0001'), alarm = m.log.find((e) => e.type === 'HOLD_ALARM' && e.wo === 'WO-0001');
  const disp = m.log.find((e) => e.type === 'QDE_DISPOSITION' && e.wo === 'WO-0001' && e.by !== 'qde');
  t.check('HOLD → QH 칸 대기 · 30분 무응답 경보 · 자동 처분 없음(운영자 45분 뒤 판정)', !!holdIn && !!alarm && disp && disp.t - alarm.t > 0 && m.log.filter((e) => e.type === 'QDE_DISPOSITION' && e.wo === 'WO-0001' && e.by === 'qde').every((e) => e.kind === 'C08' || e.kind === 'HOLD'), `QH ${holdIn?.slot} · 경보 ${alarm ? (alarm.t / 60000).toFixed(0) : '-'}분 · 판정 ${disp ? `${disp.kind} by ${disp.by}` : '-'}`);
  t.check('판정(격리) → QZ 하역 → SCRAPPED · 재작업 1회', p.stage === 'SCRAPPED' && p.reworkCount === 1 && m.wos['WO-0001'].state === 'SCRAPPED');
}

// 7) 장시간 무작위 (+ 운영자 HOLD 판정 10분): C10·JCS가 제품 경로에 없음, 기본 경로 순서, 무한 반복 없음
{
  const sim = createSim({ seed: 11, overrides: { lots: [{ type: 'HOOD', qty: 200 }, { type: 'DOOR', qty: 200 }], defects: { S1: { p: 0.15 } } } });
  runWithOperator(sim, 8 * H);
  const ps = Object.values(sim.model.products);
  t.check('제품 경로에 C10·JCS 없음', ps.every((p) => !p.history.includes('C10') && !p.history.includes('JCS')));
  t.check('C07 방문 ≤ 재작업 한도 + 3 (재검사 포함)', ps.every((p) => p.history.filter((h) => h === 'C07').length <= sim.model.cfg.quality.maxRework + 3));
  const MAIN = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07'];
  t.check('모든 제품이 기본 경로 순서를 지킴 (셀 안 격리는 중간에서 끝남)', ps.every((p) => p.history.slice(0, Math.min(7, p.history.length)).every((h, i) => h === MAIN[i])));
  const amrLoadedInDepot = sim.model.log.some((e) => e.type === 'AMR_ARRIVE' && (e.at.startsWith('C10') || e.at === 'JCS') && e.wo);
  t.check('빈 AMR은 C10 칸으로 복귀', sim.model.log.some((e) => e.type === 'AMR_ARRIVE' && /^C10:S\d\d$/.test(e.at) && !e.wo));
  t.check('적재 AMR이 C10·JCS에 들어간 적 없음', !amrLoadedInDepot);
  const q = sim.model.stats;
  t.check('셀 안 보정 · C07 재작업 · 처분 모두 발생', q.inCell.fixed > 0 && q.reworks > 0 && Object.keys(q.qde).length >= 2, `셀 안 보정 ${q.inCell.fixed} · 재작업 ${q.reworks} · 처분 ${JSON.stringify(q.qde)} · 격리 ${q.scrapped}`);
}
t.done();
