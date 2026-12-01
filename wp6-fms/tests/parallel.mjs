// 병렬 설비 (What-if Phase 4) — 배치 · 경로망 · 독립 점유 · 배차·대기열 · 품질·고장 호환 · 시간 분해 · 병목 묶음 · 결과표 = 재생 · 기본 실행 격리
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { runWithOperator } from '../scenarios/operator.js';
import { layoutFor, useLayout, overlaps, CELLS as ACTIVE_CELLS } from '../config/layout.js';
import { network, shortestPath } from '../logistics/network.js';
import { baseOf, groupsOf, parallelKey, normParallel } from '../config/parallel.js';
import { cellPacc, amrPacc } from '../kernel/model.js';
import { runOne } from '../scenarios/baseline.js';
import { runExperiment, compareResults, validateDef, defToOverrides, estimate } from '../scenarios/whatif.js';
import { WHATIF_PRESETS } from '../scenarios/whatif-presets.js';
import { recordTimeline, createReplay } from '../scenarios/whatif-replay.js';
import { groupCells } from '../kernel/bottleneck.js';
import { planCell } from '../operations/motion-plan.js';

const t = suite('병렬 설비 (Phase 4)');
const H = 3600e3, sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const BOTH = { C03: 2, C05: 2 };
const defaultHash = () => { const s = createSim({ seed: 1 }); s.advanceTo(1.5 * H); return s.hash(); };
const hash0 = defaultHash();

// 1) 배치 · 경로망
{
  const D = layoutFor({}), V = layoutFor(BOTH);
  t.check('기본 배치 = 화면 기본 배치(같은 객체) · 병렬 없음 키 ""', D.CELLS === ACTIVE_CELLS && parallelKey({}) === '' && parallelKey({ C03: 1 }) === '' && parallelKey(BOTH) === 'C03x2,C05x2');
  const ids = V.CELLS.map((c) => c.id);
  t.check('병렬 배치: C03B·C05B 추가 · 기본 ID 조회(C03B → C03) · 병렬 대상 밖 무시', ids.includes('C03B') && ids.includes('C05B') && baseOf('C03B') === 'C03' && baseOf('C03') === 'C03' && baseOf('C10:S01') === 'C10:S01' && !normParallel({ C04: 2, C03: 3 }).C04 && !normParallel({ C03: 3 }).C03);
  // 가장 하류 쪽 증설 공정의 1호기와 그 하류(동쪽 연결로·아래 줄)는 제자리 — C03만: C03~C05 · C05만/둘 다: C05
  const moved = [[{ C03: 2 }, ['C03', 'C04', 'C05']], [{ C05: 2 }, ['C05']], [BOTH, ['C05']]].flatMap(([p, top]) => [...top, 'C06', 'C07', 'C08', 'C09', 'C10', 'QHZ'].filter((id) => layoutFor(p).frameOf(id).x !== D.frameOf(id).x || layoutFor(p).frameOf(id).z !== D.frameOf(id).z).map((id) => `${parallelKey(p)}:${id}`));
  t.check('증설 공정 1호기·그 하류·아래 줄·동쪽 연결로는 제자리 (늘어난 길이는 서쪽 투입 구간으로) · 2호기는 1호기 상류 쪽', !moved.length && V.AISLE.eastLink.x === D.AISLE.eastLink.x && V.frameOf('C03B').x < V.frameOf('C03').x && V.frameOf('C05B').x < V.frameOf('C05').x, moved.join(' '));
  const all = [...V.CELLS, ...V.AUX], ov = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (overlaps(all[i], all[j], 0.5)) ov.push(`${all[i].id}·${all[j].id}`);
  t.check('병렬 배치 셀·보조 설비 겹침 없음 (간격 ≥ 0.5 m) · 건물 밖은 가상 증설 구역 표시', !ov.length && !!V.BUILDING.virtual && !D.BUILDING.virtual, ov.join(' ') || `가상 구역 x ${V.BUILDING.virtual.x0.toFixed(1)} ~ ${V.BUILDING.virtual.x1}`);
  const net = network(BOTH), legs = [['C02', 'C03'], ['C02', 'C03B'], ['C03B', 'C04'], ['C04', 'C05B'], ['C05B', 'C06'], ['C09', 'C10:S03'], ['C10:S03', 'C01'], ['JCS', 'C01'], ['C07', 'C08'], ['C07', 'C03B']];
  const miss = legs.filter(([a, b]) => !shortestPath(net, a, b));
  t.check('병렬 경로망: 2호기 출입·전후 공정·C10·JCS·재작업 경로 모두 연결 · 기본 경로망과 따로', !miss.length && network({}) !== net && !network({}).nodes.C03B && network() === network({}), miss.map((x) => x.join('→')).join(' '));
}

// 2) 실행 — 독립 점유 · 동시 가동 · 배차
const sim = createSim({ seed: 2, overrides: { timingProfile: 'hood-c', lots: [{ type: 'HOOD', qty: 100000 }], faults: { random: false }, parallel: BOTH } });
sim.setMode('auto');
const m = sim.model;
let both3 = 0, both5 = 0, dupDock = 0, samples = 0, groupWait = 0, waitBoth = 0;
for (let x = 10000; x <= 4 * H; x += 10000) {
  runWithOperator(sim, x);
  samples++;
  if (m.cells.C03.state === 'BUSY' && m.cells.C03B.state === 'BUSY') both3++;
  if (m.cells.C05.state === 'BUSY' && m.cells.C05B.state === 'BUSY') both5++;
  const docked = Object.values(m.amrs).filter((a) => a.state !== 'MOVING' && m.cells[a.at]?.role === 'process').map((a) => a.at);
  if (new Set(docked).size !== docked.length) dupDock++;
  for (const a of Object.values(m.amrs)) if (a.state === 'BLOCKED' && m.groups[a.waitFor]) { groupWait++; if (m.groups[a.waitFor].every((id) => m.cells[id].waiters.some((w) => w.amr === a.id))) waitBoth++; }
}
t.check('인스턴스마다 독립 점유 — 한 도킹 위치에 AMR 1대 · 슬롯·예약 따로', dupDock === 0 && m.cells.C03.slot !== m.cells.C03B.slot || (!m.cells.C03.slot && !m.cells.C03B.slot), `표본 ${samples}`);
t.check('두 호기가 동시에 작업 (진짜 병렬) · 둘 다 처리', both3 > samples * 0.2 && m.cells.C03.processed > 20 && m.cells.C03B.processed > 20, `C03·C03B 동시 작업 ${Math.round((100 * both3) / samples)}% · 처리 ${m.cells.C03.processed}/${m.cells.C03B.processed} · C05 동시 ${Math.round((100 * both5) / samples)}%`);
t.check('두 호기가 모두 차면 공정 대기 — 두 호기 대기열에 모두 등록 (먼저 비는 쪽으로)', groupWait === 0 || waitBoth === groupWait, `공정 대기 표본 ${groupWait} · 양쪽 등록 ${waitBoth}`);
const departs = m.log.filter((e) => e.type === 'AMR_DEPART' && baseOf(e.from) === 'C02');
t.check('C02 → C03 공정 출발은 모두 C03 또는 C03B (라우팅 표는 공정 ID 그대로)', departs.length > 0 && departs.every((e) => e.to === 'C03' || e.to === 'C03B'), `최근 로그 ${departs.length}건 · C03B ${departs.filter((e) => e.to === 'C03B').length}`);
t.check('병렬 운전 4시간 교착·정체 없음', m.deadlocks.length === 0 && !m.halted, `교착 ${m.deadlocks.length} · 정체 ${m.stalls}`);
{
  const bad = [];
  for (const c of Object.values(m.cells)) if (sum(cellPacc(m, c)) !== m.now) bad.push(c.id);
  for (const a of Object.values(m.amrs)) if (sum(amrPacc(m, a)) !== m.now) bad.push(a.id);
  const leadBad = Object.values(m.wos).filter((w) => w.tDone != null && Object.entries(w.pacc).filter(([k]) => k.startsWith('AMR_')).reduce((s, [, v]) => s + v, 0) !== w.tDone - w.tRelease).length;
  t.check('시간 분해 항등식 (2호기 포함): 셀·AMR 단계 합 = 경과 시간 · 리드타임 분해 = 리드타임', !bad.length && !leadBad, bad.join(' ') || `작업지시 ${Object.values(m.wos).filter((w) => w.tDone != null).length}건`);
}

// 3) 품질·고장 호환 — 셀 안 확인·보정·C08·원공정 복귀·HOLD·격리 / C03 고장 중에도 C03B로 생산
{
  const sc = SCENARIOS.qualityDecision, s2 = createSim({ seed: sc.seed, scenario: sc, overrides: { parallel: BOTH } });
  s2.setMode('auto'); runWithOperator(s2, 3 * H);
  const m2 = s2.model, ks = new Set(m2.qdeLog.map((r) => r.kind)), checks = m2.log.filter((e) => e.type === 'CELL_CHECK' && /B$/.test(e.cell));
  const done = Object.values(m2.wos).filter((w) => w.state === 'COMPLETED' || w.state === 'SCRAPPED').length;
  t.check('품질 시나리오(SC-7) 병렬 배치로 통과 — 처분 종류 유지 · 2호기 셀 안 확인 · 교착 없음', m2.deadlocks.length === 0 && done >= 10 && ks.has('C08') && ks.has('SCRAP') && checks.length > 0, `완료 ${done} · 처분 ${[...ks].join('·')} · 2호기 셀 안 확인 ${checks.length}`);
  const s3 = createSim({ seed: 9, overrides: { timingProfile: 'hood-c', lots: [{ type: 'HOOD', qty: 100000 }], faults: { random: false }, parallel: { C03: 2 } } });
  s3.setMode('auto'); runWithOperator(s3, 1.5 * H);
  const before = s3.model.cells.C03B.processed;
  s3.command({ code: 'CELL_STOP', target: 'C03' });
  runWithOperator(s3, 2.5 * H);
  const after = s3.model.cells.C03B.processed, c03 = s3.model.cells.C03;
  t.check('C03 정지 중에도 C03B가 계속 생산 (독립 설비)', c03.stopped && after - before >= 10 && s3.model.deadlocks.length === 0, `정지 1시간 동안 C03B ${after - before}대`);
}

// 4) 병목 묶음 · What-if 실험
{
  const r1 = runOne({ timingProfile: 'hood-c', parallel: { C03: 2 } }, 1, { hours: 3 });
  const g = groupCells(r1.cells).find((c) => c.id === 'C03');
  t.check('병목 판정은 공정 단위: C03 2대 → 점유율 평균 · 능력 합 · 병목이 C05로 이동', g.units === 2 && Math.abs(g.share.self - (r1.cells.C03.share.self + r1.cells.C03B.share.self) / 2) < 1e-12 && Math.abs(g.capacityUph - r1.cells.C03.capacityUph - r1.cells.C03B.capacityUph) < 1e-9 && r1.bottleneck.primary.cell === 'C05', `${r1.bottleneck.primary.text.slice(0, 70)}`);
  const v = validateDef({ parallel: { C03: 2, C05: '1' } });
  t.check('실험 정의: parallel C03 2 · C05 1 → overrides { parallel: { C03: 2 } } · 1대는 생략', v.ok && JSON.stringify(defToOverrides(v.def).parallel) === '{"C03":2}' && !('parallel' in defToOverrides({})));
  t.check('계산 추정은 병렬을 C/T ÷ 대수로만 본다 (참고값 · 결과와 분리)', Math.abs(estimate({ parallel: { C03: 2 } }).uphCeil - 3600 / 142) < 1e-9 && estimate({ parallel: { C03: 2 } }).kind === 'ESTIMATE');
  const RUN = { hours: 2, warmupH: 0.5, seeds: [1, 2] };
  const pre = (id) => ({ ...WHATIF_PRESETS.find((p) => p.id === id).def, run: RUN });
  const base = runExperiment(pre('BASE')), e1 = runExperiment(pre('EXP-01')), e1b = runExperiment(pre('EXP-01B')), e2 = runExperiment(pre('EXP-02'));
  const c1 = compareResults(base, e1), c2 = compareResults(base, e2);
  t.check('C03만 · C05만 · 동시 증설 실험 지원 — C03만 증설 UPH↑ · C05만은 효과 없음(C03 병목 유지) · 동시 증설 최대', c1.uph.pct > 0.15 && Math.abs(compareResults(base, e1b).uph.pct) < 0.08 && e1b.bottleneck.cell === 'C03' && e2.kpi.uph.mean > e1.kpi.uph.mean, `기준 ${base.kpi.uph.mean.toFixed(2)} · C03×2 ${e1.kpi.uph.mean.toFixed(2)} · C05×2 ${e1b.kpi.uph.mean.toFixed(2)} · 둘 다 ${e2.kpi.uph.mean.toFixed(2)}`);
  t.check('병목 이동 표시 · 2호기 셀은 기준 쪽에 없음(null)으로 비교', c1.bottleneck.moved && c2.cells.C03B.self.base === null && c2.cells.C03B.self.exp > 0, `${c1.bottleneck.text} / ${c2.bottleneck.text}`);
  const tl = recordTimeline(pre('EXP-02'), 1), rp = createReplay(pre('EXP-02'), 1);
  for (let x = 0; x < rp.endMs; x += 97_531) rp.seek(x);
  rp.seek(rp.endMs);
  const h = e2.seeds.find((s) => s.seed === 1).hash;
  t.check('결과표 = 2D 재생 = 시간 기록 (같은 실행 · 재현 해시 일치)', tl.hash === h && rp.hash() === h && runExperiment(pre('EXP-02')).seeds[0].hash === h, h);
  t.check('재생 장면에 2호기 포함 · 상태 띠에 2호기 줄', rp.frame().cells.some((c) => c.id === 'C03B') && !!tl.phases.C05B);
}

// 5) 3D 화면용 — 배치 전환(useLayout)과 2호기 로봇 동작 계획
{
  const s4 = createSim({ seed: 3, overrides: { timingProfile: 'hood-c', lots: [{ type: 'HOOD', qty: 1000 }], faults: { random: false }, parallel: { C03: 2 } } });
  s4.setMode('auto');
  let planned = null;
  useLayout({ C03: 2 });
  try {
    for (let x = 60000; x <= 2 * H && !planned; x += 5000) { runWithOperator(s4, x); if (s4.model.cells.C03B.state === 'BUSY') { const p = planCell(s4.model, 'C03B', s4.now); if (Object.keys(p.robots ?? {}).length) planned = p; } }
  } finally { useLayout({}); }
  t.check('3D: 2호기(C03B) 로봇 동작 계획 = 1호기 설비 구성으로 생성 · 화면 배치는 기본으로 복귀', !!planned && ACTIVE_CELLS === layoutFor({}).CELLS, planned ? `로봇 ${Object.keys(planned.robots).join('·')}` : '계획 없음');
}

// 6) 기본 실행 격리
t.check('병렬 실행 뒤 기본 실행 재현 해시 동일 (배치·경로망 캐시가 섞이지 않음)', defaultHash() === hash0, hash0);
t.check('기본 모델: 병렬 그룹 없음 · 셀 기본 ID = 자기 ID', JSON.stringify(createSim({ seed: 1 }).model.groups) === '{}' && Object.values(createSim({ seed: 1 }).model.cells).every((c) => c.base === c.id) && JSON.stringify(groupsOf(BOTH)) === '{"C03":["C03","C03B"],"C05":["C05","C05B"]}');
t.done();
