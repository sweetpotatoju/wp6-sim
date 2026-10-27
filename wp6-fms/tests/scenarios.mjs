// 전체 시나리오 (P9) — docs/08 3절 SC-1~SC-6: 모두 끝까지 실행 · 기대 흐름 · 시드 재현 + SC-3 AMR 지연 + SC-6 수동 vs 자동 비교
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { runCompare, compareTable } from '../scenarios/compare.js';
import { runWithOperator } from '../scenarios/operator.js';

const t = suite('전체 시나리오 (SC-1~SC-6)');
const H = 3600 * 1000;
// v4: 품질 HOLD는 자동 처분하지 않음 → 운영자가 10분 뒤 QDE 추천안으로 판정한다고 가정 (scenarios/operator.js)
const run = (sc, hours, mode = 'auto') => { const s = createSim({ seed: sc.seed, scenario: sc }); s.setMode(mode); return runWithOperator(s, hours * H); };

// 1) 모든 시나리오: 자동 운영으로 끝까지 · 교착 미해결 없음 · 로트 완료 · 같은 시드 같은 결과
for (const [key, sc] of Object.entries(SCENARIOS)) {
  if (key === 'continuous') continue;   // 장시간은 endurance 테스트
  let s, err = null;
  try { s = run(sc, 4); } catch (e) { err = e; }
  const lots = s?.kpi().lots ?? [];
  t.check(`${sc.id} ${key}: 4시간 실행 · 로트 완료 · 교착 미해결 0`, !err && !s.model.halted && lots.every((l) => l.state === 'DONE'),
    err ? err.message : `출하 ${s.model.stats.shipped} · NG ${s.model.stats.ng} · 격리 ${s.model.stats.scrapped} · 교체 ${s.model.stats.swaps} · 제안 ${s.model.agent.proposals.length}`);
}
for (const key of ['normal', 'amrDelay', 'compareModes']) {
  const a = run(SCENARIOS[key], 1).hash(), b = run(SCENARIOS[key], 1).hash();
  t.check(`${SCENARIOS[key].id} 시드 재현`, a === b, a);
}

// 2) SC-1 정상 생산: 정지·고장 없이 순환 · 로트 전환 때 변형지그 교체
{
  const s = run(SCENARIOS.normal, 3), m = s.model;
  t.check('SC-1: 후드 10 → 도어 8 · 설비 고장·정지 0 · JCS 교체', m.stats.shipped === 18 && m.stats.faults === 0 && m.stats.swaps > 0 && !Object.values(m.cells).some((c) => c.acc.STOPPED), `교체 ${m.stats.swaps}`);
}

// 3) SC-3 AMR 지연: 이송 중 정지 → R-LG1 → 운행 제외(점검·충전) → 복귀, 재발 없음 / 무응답이면 재발 반복
{
  const s = createSim({ seed: SCENARIOS.amrDelay.seed, scenario: SCENARIOS.amrDelay }), m = s.model;
  s.setMode('auto');
  let minAvail = 99;   // 가용 AMR (정지·운행 제외 빼고) — WIP 상한 = min(wipCap 7, 가용 − 예비 1) → 12대 중 2대 빠져도 상한 7 유지 (차량 여유)
  for (let x = 0; x <= 3 * H; x += 5000) { s.advanceTo(x); minAvail = Math.min(minAvail, Object.values(m.amrs).filter((a) => !a.excluded && !a.halt).length); }
  const halt = m.log.find((e) => e.type === 'AMR_HALT' && e.amr === 'AMR-05');
  const halts = m.log.filter((e) => e.type === 'AMR_HALT' && e.amr === 'AMR-05').length;
  t.check('SC-3: AMR-05가 제품을 싣고 이송한 뒤 도착 직후 정지 (셀 앞 · WO 운반 중)', !!halt && !!m.cells[halt.at] && !!halt.wo, JSON.stringify(halt && { t: halt.t / 1000, at: halt.at, wo: halt.wo }));
  const p1 = m.agent.proposals.find((p) => p.rule === 'R-LG1' && p.amr === 'AMR-05'), p2 = m.agent.proposals.find((p) => p.rule === 'R-LG1' && p.amr === 'AMR-09');
  t.check('SC-3: R-LG1 정지 감지 → 운행 제외·점검 제안 (트윈: 조치 안 하면 재정지)', p1?.status === 'EXECUTED' && p1.options.find((o) => o.key === 'B').twin.halts > p1.options.find((o) => o.key === 'A').twin.halts,
    p1 && p1.options.map((o) => `${o.key}: 출하 ${o.twin.shipped} · AMR 정지 ${o.twin.halts}`).join(' / '));
  t.check('SC-3: 운행 제외 중에도 WIP 상한 유지 (가용 AMR − 예비 ≥ wipCap)', minAvail <= 10 && Math.min(m.cfg.wipCap, minAvail - m.cfg.amr.reserve) === m.cfg.wipCap, `최소 가용 ${minAvail}대`);
  t.check('SC-3: 점검 뒤 자동 복귀 · 재발 없음', m.log.some((e) => e.type === 'AMR_INCLUDE' && e.amr === 'AMR-05' && e.why === 'inspected') && halts === 1, `AMR-05 정지 ${halts}회`);
  t.check('SC-3: AMR-09 배터리 부족 → 충전 우선 제외 → 완충 뒤 복귀', p2?.status === 'EXECUTED' && m.log.some((e) => e.type === 'AMR_INCLUDE' && e.amr === 'AMR-09' && e.why === 'charged'));
  t.check('SC-3: 로트 완료 · 탑재 제품은 정지 AMR과 함께 대기 후 완료', s.kpi().lots.every((l) => l.state === 'DONE') && m.stats.shipped + m.stats.scrapped === 36);
  const n = run(SCENARIOS.amrDelay, 3, 'manual').model;
  t.check('SC-3 무응답: 점검 없이 재발 반복 (구동부 이상 지속)', n.log.filter((e) => e.type === 'AMR_HALT' && e.amr === 'AMR-05').length >= 3);
}

// 4) SC-6 수동 vs 자동 비교
{
  const rows = runCompare();
  const [A, D, N] = rows;
  t.check('SC-6: 자동 ≥ 수동(지연) ≥ 수동(무응답) 출하', A.shipped >= D.shipped && D.shipped >= N.shipped, rows.map((r) => `${r.mode} ${r.shipped}`).join(' · '));
  t.check('SC-6: 자동은 경고 단계에서 정지 → 설비 고장 0 · 지연·무응답은 고장 전이', A.faults === 0 && D.faults > 0 && N.faults > 0);
  t.check('SC-6: 셀 비가동 시간 자동 < 지연 < 무응답', A.downMin < D.downMin && D.downMin < N.downMin, rows.map((r) => `${r.mode} ${r.downMin.toFixed(1)}분`).join(' · '));
  t.check('SC-6: 늦은 승인으로 상황이 바뀐 제안은 만료 (엉뚱한 조치 없음)', D.expired > 0 && D.pending === 0);
  t.check('SC-6 비교 표', true, '\n' + compareTable(rows));
}
t.done();
