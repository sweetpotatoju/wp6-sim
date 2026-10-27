// 8시간 장시간 실행 (P9, 지시서 15절 통합) — 연속 생산(후드 200 → 도어 200, 8시간 안에 다 못 끝냄) + 랜덤 설비 고장 + AMR 정지·배터리 저하 주입 + 자동 운영.
// 1분 간격 샘플로 보존·일관성을 확인한다: AMR·메인지그·변형지그 수, 제품 = 투입 수, 제품 상태 단조 증가, C10 공정 미포함, 교착 미해결 0.
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { judgeHolds } from '../scenarios/operator.js';

const t = suite('8시간 장시간 실행');
const H = 3600 * 1000;
const sc = {
  ...SCENARIOS.continuous, id: 'P9-8h',
  overrides: { ...SCENARIOS.continuous.overrides, lots: [{ type: 'HOOD', qty: 200 }, { type: 'DOOR', qty: 200 }] },   // 8시간 내내 생산 (약 40 UPH)
  inject: [
    { at: 2 * 3600, type: 'AMR_HALT', amr: 'AMR-03', sec: 120, code: 'DRIVE', nextTrip: true },
    { at: 3 * 3600, type: 'AMR_SOC', amr: 'AMR-07', soc: 22 },
    { at: 4 * 3600, type: 'EQUIP_WARN', cell: 'C03', code: 'WELD_CURRENT' },
    { at: 5 * 3600, type: 'AMR_HALT', amr: 'AMR-10', sec: 90, code: 'OBSTACLE', nextTrip: true },
    { at: 6 * 3600, type: 'EQUIP_WARN', cell: 'C04', code: 'NOZZLE_CLOG' },
  ],
};
const ORDER = ['RELEASED', 'KITTED', 'LOCATED', 'WELDED', 'SEALED', 'HEMMED_ON_HEMJIG', 'HEMMED', 'MOUNTED', 'INSPECTED', 'SHIPPED', 'SCRAPPED'];
const t0 = Date.now();
const sim = createSim({ seed: sc.seed, scenario: sc }), m = sim.model;
sim.setMode('auto');
const nAmr = Object.keys(m.amrs).length, nMj = Object.keys(m.mainJigs).length, nFx = Object.keys(m.fixtures).length;
let err = null, broken = [], stageBack = 0, maxWip = 0;
const lastStage = {};
try {
  for (let x = 0; x <= 8 * H; x += 60000) {
    sim.advanceTo(x); judgeHolds(sim, 600);   // 품질 HOLD: 운영자 10분 뒤 판정 (가정, v4)
    if (Object.keys(m.amrs).length !== nAmr || Object.keys(m.mainJigs).length !== nMj || Object.keys(m.fixtures).length !== nFx) broken.push(`${x / 60000}분 개수`);
    // 변형지그: 보관 랙 또는 메인지그 하나에만 · 메인지그마다 변형지그 하나
    const mounted = Object.values(m.fixtures).filter((f) => !f.rack);
    if (mounted.length !== nMj || new Set(mounted.map((f) => f.mainJigId)).size !== nMj) broken.push(`${x / 60000}분 지그`);
    if (Object.keys(m.products).length !== m.stats.released) broken.push(`${x / 60000}분 제품 수`);
    for (const p of Object.values(m.products)) {
      const k = ORDER.indexOf(p.stage);
      if (lastStage[p.id] != null && k < lastStage[p.id]) stageBack++;
      lastStage[p.id] = k;
    }
    maxWip = Math.max(maxWip, Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').length);
  }
} catch (e) { err = e; }
const sec = (Date.now() - t0) / 1000, k = sim.kpi();
t.check('8시간 끝까지 실행 (예외 없음 · 교착 미해결 없음)', !err && !m.halted && m.now >= 8 * H, err ? err.message : `실제 ${sec.toFixed(1)}초 · 교착 ${m.deadlocks.length}건(복구) · 장기 대기 ${m.stalls}`);
t.check('AMR·메인지그·변형지그 수 보존 · 변형지그는 랙 또는 메인지그 하나에만', !broken.length, broken.slice(0, 5).join(', '));
t.check('제품 상태 단조 증가 (재작업으로 되돌아가지 않음)', stageBack === 0, `역행 ${stageBack}`);
t.check('제품 경로에 C10 없음', Object.values(m.products).every((p) => !p.history.includes('C10')));
t.check(`WIP ≤ 상한 ${m.cfg.wipCap}`, maxWip <= m.cfg.wipCap, `최대 ${maxWip}`);
t.check('모든 생산 셀 처리 > 0 · 로트 진행', Object.values(m.cells).filter((c) => c.role === 'process').every((c) => c.processed > 0) && m.stats.shipped > 250 && m.stats.shippedBy.DOOR > 0,
  `출하 ${m.stats.shipped} (후드 ${m.stats.shippedBy.HOOD ?? 0} · 도어 ${m.stats.shippedBy.DOOR ?? 0}) · UPH ${k.uph.toFixed(1)} · NG ${m.stats.ng} · 격리 ${m.stats.scrapped} · 고장 ${m.stats.faults} · AMR 정지 ${m.stats.amrHalts} · 교체 ${m.stats.swaps}`);
const ps = m.agent.proposals;
t.check('Agent: 주입한 이상 모두 대응 (설비 경고 · NG 추세 · AMR 정지 · 배터리) · 오래 대기한 제안 없음', ['R-EQ1', 'R-QA1', 'R-LG1'].every((r) => ps.some((p) => p.rule === r && p.status === 'EXECUTED')) && !ps.some((p) => p.status === 'PENDING' && m.now - p.t > 60000),
  Object.entries(ps.reduce((a, p) => { a[`${p.rule}:${p.status}`] = (a[`${p.rule}:${p.status}`] ?? 0) + 1; return a; }, {})).map(([k2, v]) => `${k2} ${v}`).join(' · '));
t.check('남은 정지·보류 없음 (운영 회복)', !Object.values(m.cells).some((c) => c.holdOut || (c.stopped && !c.fault && !c.maint)) && !m.feedHold,
  Object.values(m.cells).filter((c) => c.holdOut || c.stopped).map((c) => `${c.id}:${c.state}`).join(' '));
t.check('품질 처분: 셀 안 보정 · HOLD는 운영자 판정 전까지 유지(자동 처분 0)', m.stats.inCell.fixed > 0 && m.log.filter((e) => e.type === 'QDE_DISPOSITION').every((e) => e.by === 'qde' ? e.kind !== 'ACCEPT' : true) && !m.log.some((e) => e.type === 'QDE_DISPOSITION' && e.by === 'qde' && e.kind === 'SCRAP' && m.qdeLog.find((r) => r.wo === e.wo && r.kind === 'HOLD' && r.t < e.t)),
  `셀 안 보정 ${m.stats.inCell.fixed} · 처분 ${JSON.stringify(m.stats.qde)} · HOLD 경보 ${m.stats.holdAlarms} · 버퍼 사용 ${m.stats.bufferUses}`);
const rep = createSim({ seed: sc.seed, scenario: sc }); rep.setMode('auto'); rep.advanceTo(2 * H);
const rep2 = createSim({ seed: sc.seed, scenario: sc }); rep2.setMode('auto'); rep2.advanceTo(2 * H);
t.check('장시간 시나리오 시드 재현 (2시간 지점)', rep.hash() === rep2.hash());
t.done();
