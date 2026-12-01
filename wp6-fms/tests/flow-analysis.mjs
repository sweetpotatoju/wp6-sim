// 흐름 분석 · 병목 분류 (What-if Phase 2) — 상태별 시간 분해의 중복·누락 없음 · 관측이 결과를 바꾸지 않음 · 교대 손실 · 4유형 판정 · 리틀 법칙
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { runWithOperator } from '../scenarios/operator.js';
import { cellPacc, amrPacc } from '../kernel/model.js';
import { flowSnapshot, flowWindow } from '../kernel/analysis.js';
import { runOne } from '../scenarios/baseline.js';

const t = suite('흐름 분석 · 병목 분류 (Phase 2)');
const H = 3600e3, sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const IDLE_SUB = ['EXIT', 'ENTRY', 'DOCKED', 'STARVED'];

// 1) 시간 분해 항등식 — 여러 시나리오(고장·정비·AMR 정지·HOLD·격리 포함)
const scen = ['normal', 'continuous', 'equipmentFault', 'amrDelay', 'qualityDecision', 'ngRework'];
const bad = [], badLead = [];
let wos = 0, moveOther = 0;
for (const k of scen) {
  const sc = SCENARIOS[k], sim = createSim({ seed: sc.seed, scenario: sc }), m = sim.model;
  sim.setMode('auto'); runWithOperator(sim, 3 * H, { holdDelayS: 600 });
  for (const c of Object.values(m.cells)) {
    const p = cellPacc(m, c), acc = { ...c.acc }; acc[c.state] = (acc[c.state] ?? 0) + (m.now - c.since);
    if (sum(p) !== m.now) bad.push(`${k} ${c.id} 합 ${sum(p)} ≠ ${m.now}`);
    const idle = IDLE_SUB.reduce((a, s) => a + (p[s] ?? 0), 0);
    if (idle !== (acc.IDLE ?? 0)) bad.push(`${k} ${c.id} IDLE 세분 ${idle} ≠ ${acc.IDLE ?? 0}`);
    for (const [s, v] of Object.entries(acc)) if (s !== 'IDLE' && (p[s] ?? 0) !== v) bad.push(`${k} ${c.id} ${s} ${p[s]} ≠ ${v}`);
  }
  for (const a of Object.values(m.amrs)) { const p = amrPacc(m, a); if (sum(p) !== m.now) bad.push(`${k} ${a.id} 합 ${sum(p)} ≠ ${m.now}`); moveOther += p.MOVING_OTHER ?? 0; }
  for (const w of Object.values(m.wos)) {
    if (w.tDone == null) continue; wos++;
    const amr = Object.entries(w.pacc).filter(([x]) => x.startsWith('AMR_')).reduce((a, [, v]) => a + v, 0);
    if (amr !== w.tDone - w.tRelease) badLead.push(`${k} ${w.id} ${amr} ≠ ${w.tDone - w.tRelease}`);
    if ((w.pacc.WORK ?? 0) > (w.pacc.AMR_IN_CELL ?? 0)) badLead.push(`${k} ${w.id} 작업 > 셀 체류`);
  }
}
t.check(`셀·AMR 단계 시간 합 = 경과 시간 · 셀 세분 = 기존 상태 누적 (${scen.length}개 시나리오 3시간)`, !bad.length, bad.slice(0, 3).join(' | '));
t.check(`완료 작업지시 ${wos}건: 리드타임 분해 합 = 리드타임 (ms 단위 정확) · 정미 작업 ≤ 셀 체류`, wos > 50 && !badLead.length, badLead.slice(0, 3).join(' | '));
t.check('이송 시간이 해제·출발 대기·주행·도킹으로 모두 나뉨 (설명 안 되는 이송 시간 0)', moveOther === 0, `${moveOther}ms`);

// 2) 관측은 결과를 바꾸지 않음 · 측정 구간은 더할 수 있음
{
  const sc = SCENARIOS.normal, a = createSim({ seed: 1, scenario: sc }), b = createSim({ seed: 1, scenario: sc });
  a.setMode('auto'); b.setMode('auto');
  const snaps = [];
  for (let x = 600e3; x <= 2 * H; x += 600e3) { a.advanceTo(x); b.advanceTo(x); snaps.push(b.flowSnapshot()); b.flow(); b.kpi(); }
  t.check('10분마다 flow()·kpi()를 불러도 재현 해시 동일', a.hash() === b.hash(), `${a.hash()} / ${b.hash()}`);
  const w1 = flowWindow(null, snaps[5]), w01 = flowWindow(null, snaps[2]), w12 = flowWindow(snaps[2], snaps[5]);
  const add = ['C03', 'C05'].every((c) => w01.cells[c].phaseSumMs + w12.cells[c].phaseSumMs === w1.cells[c].phaseSumMs && w01.cells[c].processed + w12.cells[c].processed === w1.cells[c].processed) && w01.shipped + w12.shipped === w1.shipped;
  t.check('구간 [0,1h] + [1h,2h] = [0,2h] (셀 시간·처리 수·출하)', add);
  const shares = Object.values(w12.cells).every((c) => Math.abs(c.share.self + c.share.blocked + c.share.starved + c.share.down - 1) < 1e-9);
  t.check('셀 시간 비중: 자체 + 막힘 + 기아 + 정지 = 100%', shares);
}

// 3) 기준 시나리오 — HOOD C안 (예열 1h · 측정 4h · 시드 1)
const C = runOne({ timingProfile: 'hood-c' }, 1, { hours: 4 });
const c3 = C.cells.C03, bn = C.bottleneck;
t.check('C03 정미 작업과 AMR 교대 손실을 따로 집계 (정미 ≈ 202초 · 교대 25~36초 = 출차 + 진입·도킹)', c3.netS > 200 && c3.netS < 208 && c3.swapS > 25 && c3.swapS < 36 && Math.abs(c3.exitS + c3.entryS - c3.swapS) < 1e-6, `정미 ${c3.netS.toFixed(1)} · 교대 ${c3.swapS.toFixed(1)} (출차 ${c3.exitS.toFixed(1)} + 진입 ${c3.entryS.toFixed(1)})`);
t.check('주 병목: C03 Cell 작업시간 병목', bn.primary.type === 'CELL_WORK' && bn.primary.cell === 'C03' && !bn.primary.weak, bn.primary.text);
t.check('보조 판정: C03 AMR 교대 손실 · C02→C03 공정 간 적체', bn.findings.some((f) => f.type === 'AMR_TRANSPORT' && f.sub === 'SWAP' && f.cell === 'C03') && bn.findings.some((f) => f.type === 'CONGESTION' && f.cell === 'C02' && f.causes[0]?.to === 'C03'), bn.findings.map((f) => f.label).join(' · '));
{
  const L = runOne({ timingProfile: 'hood-c' }, 1, { hours: 8 }), little = (L.avgWip / L.leadAllS) * 3600;
  t.check('리틀 법칙: 완료품 산출률 ≈ 평균 WIP ÷ 평균 체류시간 (8시간 · 오차 5% 이내)', Math.abs(L.exitPerH - little) / L.exitPerH < 0.05, `산출 ${L.exitPerH.toFixed(2)}/h · WIP/체류 ${little.toFixed(2)}/h · 출하 UPH ${L.uph.toFixed(2)}`);
}
t.check('리드타임 분해 합 = 평균 리드타임', Math.abs(C.lead.partsSumS - C.leadS) < 1e-6 && Math.abs(C.lead.work + C.lead.inCellWait + C.lead.move + C.lead.blocked + C.lead.buffer + C.lead.other - C.leadS) < 1e-6, `${C.lead.partsSumS.toFixed(1)}초`);
t.check('AMR 대수 평균 합 = AMR 대수', Math.abs(sum(C.fleet) - C.amrCount) < 1e-9, sum(C.fleet).toFixed(3));
t.check('같은 조건 다시 실행 → 같은 해시·같은 지표', (() => { const D = runOne({ timingProfile: 'hood-c' }, 1, { hours: 4 }); return D.hash === C.hash && D.uph === C.uph && D.cells.C03.swapS === c3.swapS; })());

// 4) 투입 쪽 제약 — WIP 부족 · AMR 부족
const W = runOne({ timingProfile: 'hood-c', wipCap: 1 }, 1, { hours: 2 });
t.check('WIP 상한 1 → 주 병목 WIP 부족 (투입 대기 사유 WIP_CAP)', W.bottleneck.primary.type === 'WIP_LIMIT' && W.relWait.WIP_CAP > 0.9, W.bottleneck.primary.text);
const A = runOne({ timingProfile: 'hood-c', amr: { count: 3 }, fixtures: { mounted: { HOOD: 3, DOOR: 0 } } }, 1, { hours: 2 });
t.check('AMR 3대 → 주 병목 AMR 운송 병목 (가용 AMR로 정해진 상한)', A.bottleneck.primary.type === 'AMR_TRANSPORT' && A.bottleneck.primary.sub === 'FLEET', A.bottleneck.primary.text);
t.check('포화 아닌 셀은 "가장 바쁜 셀 (참고)"로만 표시', W.bottleneck.findings.some((f) => f.weak && /참고/.test(f.label)));
t.done();
