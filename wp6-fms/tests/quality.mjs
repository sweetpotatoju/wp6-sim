// Quality Decision Engine (P11·P12, docs/11 · docs/15) — 판단표 전 항목 · 셀 안 상태 · 원공정 복귀 조건 · 한도 · HOLD 무응답 · OCS 승인 뒤 이동 · C07 출구 · QH 설정
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { decideFinal, canReturn } from '../quality/qde.js';
import { DEFECT_RULES } from '../config/quality.js';
import { CAPABILITY } from '../config/capability.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('품질 판단 QDE (P11·P12)');
const H = 3600e3;
const NO = { D1: { p: 0 }, W1: { pPerPoint: 0 }, W2: { p: 0 }, S1: { p: 0 }, S2: { p: 0 }, H1: { p: 0 }, H2: { p: 0 }, M1: { p: 0 }, M2: { p: 0 }, K1: { p: 0 }, V1: { p: 0 }, U1: { p: 0 } };

// 1) 판단표 (산출물 1) — 완성품(C07, 제품 단계 INSPECTED) 상태에서 결함 유형·심각도·위치별 처분
{
  const m = createSim({ seed: 1, overrides: { faults: { random: false } } }).model;
  const D = (code, sev, zone = null) => ({ code, cell: m.cfg.defects[code].cell, sev, zone, detected: true, fixed: false });
  const P = (defects, o = {}) => ({ woId: 'WO-T', stage: 'INSPECTED', reworkCount: 0, returns: {}, defects, ...o });
  const cases = [
    ['W1 경미 → C08', [D('W1', 'minor', 'overlap')], 'C08'], ['W1 중대(헴 뒤 접근 불가) → HOLD', [D('W1', 'major', 'overlap')], 'HOLD'],
    ['W2 치명 → 격리', [D('W2', 'critical')], 'SCRAP'], ['S1 경미 → C08', [D('S1', 'minor', 'inner')], 'C08'],
    ['S1 중대 내부 줄(장착 뒤) → HOLD', [D('S1', 'major', 'inner')], 'HOLD'], ['S1 중대 둘레 → HOLD', [D('S1', 'major', 'perimeter')], 'HOLD'],
    ['S2 → C08', [D('S2', 'minor')], 'C08'], ['H1 경미 → C08', [D('H1', 'minor')], 'C08'], ['H1 중대 → HOLD (재해밍 금지)', [D('H1', 'major')], 'HOLD'],
    ['H2 → 격리', [D('H2', 'critical')], 'SCRAP'], ['M1 → C08', [D('M1', 'minor')], 'C08'], ['M2 → C06 원공정 복귀', [D('M2', 'major')], 'RETURN'],
    ['D1 완성품 → 격리', [D('D1', 'minor')], 'SCRAP'], ['K1 완성품 → 격리', [D('K1', 'minor')], 'SCRAP'],
    ['V1 경미 → C08', [D('V1', 'minor')], 'C08'], ['V1 중대 → HOLD', [D('V1', 'major')], 'HOLD'], ['U1 판정 불가 → HOLD', [D('U1', 'minor')], 'HOLD'],
    ['M1 + S1 경미 → C08 한 번에', [D('M1', 'minor'), D('S1', 'minor', 'inner')], 'C08'], ['M2 + S1 경미 → 한 곳에서 처리 불가 → HOLD', [D('M2', 'major'), D('S1', 'minor', 'inner')], 'HOLD'],
  ];
  const bad = cases.filter(([, ds, want]) => decideFinal(m, P(ds), ds).kind !== want).map(([n, ds]) => `${n}: ${decideFinal(m, P(ds), ds).kind}`);
  t.check(`판단표 ${cases.length}건 — 결함 유형·심각도·위치별 기대 처분`, !bad.length, bad.join(' | '));
  t.check('판단표 결함 코드 12종 모두 정의 · Capability 셀 9개', Object.keys(DEFECT_RULES).length === 12 && Object.keys(CAPABILITY).length === 9);
  // 조립 상태 의존: 같은 W1 중대도 헴 전(셀 안·실링 단계)이면 C03 복귀 가능
  const w1 = [D('W1', 'major', 'overlap')];
  t.check('조립 상태 의존: W1 중대 — 헴 전이면 C03 복귀, 헴 뒤면 HOLD', decideFinal(m, P(w1, { stage: 'SEALED' }), w1).to === 'C03' && decideFinal(m, P(w1), w1).kind === 'HOLD');
  // 판단 근거 기록 7항목 + 문장
  const r = decideFinal(m, P(w1), w1);
  t.check('판단 기록: 결함·위치·조립 상태·접근·레시피·Capability·한도·결과 + 근거 문장 + 수동 판정 선택지', ['defects', 'stage', 'accessible', 'recipe', 'capability', 'limits', 'result'].every((k) => k in r.criteria) && /R3/.test(r.reason) && r.options.some((o) => o.recommended), r.reason);
  // 원공정 복귀 조건 R5·R6
  const m2 = [D('M2', 'major')];
  m.cells.C06.stopped = true; const r5 = canReturn(m, P(m2), 'C06', m2); m.cells.C06.stopped = false;
  const r6 = canReturn(m, P(m2, { returns: { C06: 1 } }), 'C06', m2);
  t.check('복귀 조건 R5(셀 정지)·R6(복귀 한도) 위반이면 거절', !r5.ok && /R5/.test(r5.fails.join()) && !r6.ok && /R6/.test(r6.fails.join()), `${r5.fails.join()} / ${r6.fails.join()}`);
  // 한도
  const lim = decideFinal(m, P([D('M1', 'minor')], { reworkCount: 2 }), [D('M1', 'minor')]), again = decideFinal(m, P([{ ...D('S1', 'minor', 'inner'), tries: 1 }]), [{ ...D('S1', 'minor', 'inner'), tries: 1 }]);
  t.check('재작업 한도 2회 · 같은 결함 재발 → HOLD (무한 반복 방지)', lim.kind === 'HOLD' && again.kind === 'HOLD', `${lim.reason} / ${again.reason}`);
  t.check('같은 입력 → 같은 처분 (결정적)', JSON.stringify(decideFinal(m, P(w1), w1)) === JSON.stringify(decideFinal(m, P(w1), w1)));
}

// 2) 셀 안 상태 6종 (C01~C08): 작업 수행 · 결과 확인 · 정상 · 현장 보정 · 보정 불가 · HOLD
{
  const inj = [['WO-0001', 'K1', { detect: true }], ['WO-0002', 'D1', { detect: true }], ['WO-0003', 'H1', { detect: true, measure: 0.3 }], ['WO-0004', 'H1', { detect: true, measure: 0.9 }], ['WO-0005', 'M2', { detect: true }], ['WO-0006', 'S1', { detect: true, measure: 300, zone: 'inner' }]]
    .map(([wo, code, o]) => ({ at: 0, type: 'FORCE_DEFECT', wo, code, ...o }));
  const sim = createSim({ seed: 2, overrides: { faults: { random: false }, defects: NO, quality: { fixSuccess: 1 }, lots: [{ type: 'HOOD', qty: 8 }] }, scenario: { inject: inj } }), m = sim.model;
  const seen = new Set();
  for (let x = 0; x <= 1.2 * H; x += 500) { sim.advanceTo(x); for (const c of Object.values(m.cells)) if (c.check) seen.add(c.check.state); }
  runWithOperator(sim, 3 * H);
  const st = (wo, cell) => m.log.filter((e) => e.type === 'CELL_CHECK' && e.wo === wo && e.cell === cell).map((e) => e.state).join('→');
  t.check('상태 6종 모두 발생 (WORK·CHECK·OK·FIX·NOFIX·HOLD)', ['WORK', 'CHECK', 'OK', 'FIX', 'NOFIX', 'HOLD'].every((s) => seen.has(s)) || ['WORK', 'CHECK'].every((s) => seen.has(s)) && ['OK', 'FIX', 'NOFIX', 'HOLD'].every((s) => m.log.some((e) => e.type === 'CELL_CHECK' && e.state === s)), [...seen].join(' '));
  t.check('C01 부품 누락 → 현장 보정(재적재) → OK', st('WO-0001', 'C01') === 'FIX→OK', st('WO-0001', 'C01'));
  t.check('C02 치수 → 해밍 전이라 현장 재보정 → OK', st('WO-0002', 'C02') === 'FIX→OK', st('WO-0002', 'C02'));
  t.check('C05 헴 틈새 경미 → 보정 불가(NOFIX) → C07 → C08 터치업', st('WO-0003', 'C05') === 'NOFIX' && m.products[Object.keys(m.products).find((k) => m.products[k].woId === 'WO-0003')].history.includes('C08'), st('WO-0003', 'C05'));
  t.check('C05 헴 틈새 중대 → HOLD(상위 판단) → QH', st('WO-0004', 'C05') === 'HOLD' && m.log.some((e) => e.type === 'QH_IN' && e.wo === 'WO-0004'));
  t.check('C06 힌지 위치 → 현장 재장착 · C04 비드 중대(내부) → 현장 재도포', st('WO-0005', 'C06') === 'FIX→OK' && st('WO-0006', 'C04') === 'FIX→OK', `${st('WO-0005', 'C06')} / ${st('WO-0006', 'C04')}`);
  t.check('셀 안 확인 대상은 C01~C06 · C08(재작업 재확인)', [...new Set(m.log.filter((e) => e.type === 'CELL_CHECK').map((e) => e.cell))].every((c) => ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C08'].includes(c)));
}

// 3) HOLD 무응답: 자동 운영(Agent 자동)이어도 자동 양품·자동 폐기 없음 · 30분 경보 · WIP 상한에서 차감
{
  const sim = createSim({ seed: 3, overrides: { faults: { random: false }, defects: NO, wipCap: 11, lots: [{ type: 'HOOD', qty: 20 }] }, scenario: { inject: [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0002', code: 'H1', detect: true, measure: 1.0 }] } }), m = sim.model;
  sim.setMode('auto');
  let capWithHold = null;
  for (let x = 0; x <= 2 * H; x += 5000) { sim.advanceTo(x); if (sim.holdAmrs() === 1 && capWithHold == null) capWithHold = sim.wipCap(); }
  const p = Object.values(m.products).find((x) => x.woId === 'WO-0002');
  t.check('2시간 무응답 → HOLD 유지 (QH 칸) · 자동 처분 없음', p.qc === 'hold' && /^QH-/.test(p.at) && !m.log.some((e) => e.type === 'QDE_DISPOSITION' && e.wo === 'WO-0002' && e.kind !== 'HOLD'), `${p.qc} @ ${p.at}`);
  t.check('30분(설정) 뒤 관리자 경보 1회', m.alarms.filter((a) => a.wo === 'WO-0002').length === 1 && Math.abs(m.alarms[0].t - m.alarms[0].since - 30 * 60000) < 1000, m.alarms[0]?.text);
  t.check('WIP 상한 = min(wipCap, 가용 AMR − 예비 − HOLD AMR) — wipCap 11에서 HOLD 1대면 10', capWithHold === 10 && capWithHold === Math.min(m.cfg.wipCap, 12 - m.cfg.amr.reserve - 1), `HOLD 중 상한 ${capWithHold}`);
  // 수동 판정 (게이트): 보류 아닌 제품은 거절 · C08 레시피 없는 처분 거절 · 조건부 합격 → 출하
  const [bad1] = sim.ocs.submit({ code: 'QDE_DISPOSITION', target: 'WO-0001', arg: 'SCRAP' }, 'manual');
  const [ok] = sim.ocs.submit({ code: 'QDE_DISPOSITION', target: 'WO-0002', arg: 'ACCEPT' }, 'manual');
  runWithOperator(sim, 3 * H, { holdDelayS: null });
  t.check('수동 판정 게이트: 보류 아닌 WO 거절 · 조건부 합격 → 경보 닫힘 → 출하(특채 기록)', bad1.state === 'REJECTED' && ok.state === 'DONE' && p.stage === 'SHIPPED' && m.stats.accepted === 1 && m.alarms.every((a) => a.closed), `${bad1.why} · ${p.stage}`);
}

// 4) 이동은 OCS 승인 뒤: 모든 처분 이동(C07·셀 → C08·복귀·QZ·QH)은 QDE_ROUTE 실행 시각 이후 출발
{
  const forced = [{ at: 0, type: 'FORCE_DEFECT', wo: 'WO-0004', code: 'M2', escape: true }, { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0009', code: 'W2', detect: true }, { at: 0, type: 'FORCE_DEFECT', wo: 'WO-0015', code: 'D1', escape: true }];
  const sim = createSim({ seed: 11, overrides: { lots: [{ type: 'HOOD', qty: 120 }], defects: { S1: { p: 0.15 }, H1: { p: 0.04 } } }, scenario: { inject: forced } }); sim.setMode('auto');
  runWithOperator(sim, 4 * H);
  const m = sim.model, early = [];
  for (const c of m.ocs.cmds.filter((x) => x.cmd.code === 'QDE_ROUTE')) {
    const dep = m.log.find((e) => e.type === 'AMR_DEPART' && e.wo === c.cmd.target && e.t >= c.t && e.from !== 'C10');
    if (dep && dep.t < c.tDone) early.push(c.cmd.target);
  }
  const kinds = m.qdeLog.reduce((a, r) => { a[r.kind] = (a[r.kind] ?? 0) + 1; return a; }, {});
  t.check('처분 이동은 OCS 승인(QDE_ROUTE 완료) 뒤에만 출발', !early.length && m.ocs.cmds.filter((x) => x.cmd.code === 'QDE_ROUTE').length > 5, `QDE_ROUTE ${m.ocs.cmds.filter((x) => x.cmd.code === 'QDE_ROUTE').length}건 · 처분 ${JSON.stringify(kinds)}`);
  t.check('C07 검사 후 라우팅: C08 · 원공정 복귀 · 격리 · HOLD 모두 발생', ['C08', 'RETURN', 'SCRAP', 'HOLD'].every((k) => kinds[k] > 0) && m.log.some((e) => e.type === 'QZ_UNLOAD'), JSON.stringify(kinds));
}

// 5) C07 출구 용량: 빈 출구 버퍼(포켓 + QH)가 없으면 신규품은 C07에 들어가지 않음 · 1칸만 있어도 흐름 유지
{
  const cfg = (pockets, qhSlots) => ({ faults: { random: false }, defects: NO, pockets, quality: { qhSlots }, lots: [{ type: 'HOOD', qty: 6 }] });
  const s0 = createSim({ seed: 1, overrides: cfg(0, 0) }); s0.advanceTo(0.6 * H);
  const m0 = s0.model;
  t.check('출구 버퍼 0 → 신규품 C07 진입 안 함 (C06에서 대기, 교착 아님)', !m0.log.some((e) => e.type === 'AMR_ARRIVE' && e.at === 'C07') && m0.amrs[m0.cells.C06.slot ?? '']?.waitFor === 'C07' && !m0.deadlocks.length, m0.cells.C06.state);
  const s1 = createSim({ seed: 1, overrides: cfg(0, 1) }); s1.advanceTo(2 * H);
  t.check('출구 버퍼 1칸(QH) → 진입·흐름 유지 → 모두 출하', s1.model.stats.shipped === 6, `출하 ${s1.model.stats.shipped}`);
}

// 6) QH 칸 수 외부 설정 (초기 2칸)
{
  const q = (n) => Object.keys(createSim({ seed: 1, overrides: { quality: { qhSlots: n } } }).model.qh).length;
  let err = null; try { createSim({ seed: 1, overrides: { quality: { qhSlots: 9 } } }); } catch (e) { err = e.message; }
  t.check('QH 칸: 기본 2 · 설정 1·3 반영 · 레이아웃 한계 초과는 오류', q(2) === 2 && createSim({ seed: 1 }).model.cfg.quality.qhSlots === 2 && q(1) === 1 && q(3) === 3 && !!err, err ?? '');
}

// 7) Agent R-QA3: 같은 셀 셀 안 확인 결함 반복 → 원인 셀 정비 제안 (OCS 경유)
{
  const inj = ['WO-0002', 'WO-0004', 'WO-0006'].map((wo) => ({ at: 0, type: 'FORCE_DEFECT', wo, code: 'W1', detect: true, points: 2 }));
  const sim = createSim({ seed: 1, overrides: { faults: { random: false }, defects: NO, lots: [{ type: 'HOOD', qty: 12 }] }, scenario: { inject: inj } }), m = sim.model;
  sim.setMode('auto'); sim.advanceTo(H);
  const p = m.agent.proposals.find((x) => x.rule === 'R-QA3');
  t.check('R-QA3: C03 미용착 3건 반복 → C03 정비 제안 → 실행', p?.cell === 'C03' && p.status === 'EXECUTED' && m.ocs.cmds.some((c) => c.proposalId === p.id && c.cmd.code === 'MAINT'), p?.obs);
}
t.done();
