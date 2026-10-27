// SC-6 수동 vs 자동 비교 (docs/08 3절) — 같은 시드·같은 주입(SC-4 + SC-5)을 운영 방식만 바꿔 돌린다. DOM 없음.
//   자동: Agent 추천안을 바로 OCS에 제출 · 수동(지연): 운영자가 delayS초 뒤 추천안 승인 · 수동(무응답): 아무도 승인하지 않음
// 운영자 행동은 시뮬레이션 밖의 가정이라 결정적으로 흉내 낸다 (1초마다 확인, 대기 delayS초 이상인 제안을 승인).
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from './index.js';
import { judgeHolds } from './operator.js';

export const COMPARE_MODES = [
  { key: 'auto', label: '자동 운영 (즉시 실행)' },
  { key: 'delay', label: '수동 운영 (운영자 3분 뒤 승인)', delayS: 180 },
  { key: 'none', label: '수동 운영 (무응답)' },
];

export function runCompare({ scenario = SCENARIOS.compareModes, hours = 3, modes = COMPARE_MODES } = {}) {
  return modes.map((md) => {
    const sim = createSim({ seed: scenario.seed, scenario }), m = sim.model;
    sim.setMode(md.key === 'auto' ? 'auto' : 'manual');
    const end = hours * 3600 * 1000;
    for (let x = 1000; x <= end; x += 1000) {
      sim.advanceTo(x);
      if (md.delayS) for (const p of m.agent.proposals) if (p.status === 'PENDING' && m.now - p.t >= md.delayS * 1000) sim.agent.decide(p.id, 'approve', null, 'operator(가정)');
      if (md.key !== 'none' && x % 5000 === 0) judgeHolds(sim, 600);   // 품질 HOLD 수동 판정: 운영 방식과 무관하게 10분 뒤 추천안 (무응답 모드는 판정도 없음, P12)
    }
    const down = Object.values(m.cells).filter((c) => c.role === 'process')
      .reduce((s, c) => s + ['FAULT', 'MAINT', 'STOPPED'].reduce((a, st) => a + (c.acc[st] ?? 0) + (c.state === st ? m.now - c.since : 0), 0), 0);
    const props = m.agent.proposals, decided = props.filter((p) => p.tDecided != null && !['REJECTED', 'EXPIRED'].includes(p.status));
    return {
      mode: md.key, label: md.label,
      shipped: m.stats.shipped, ng: m.stats.ng, scrapped: m.stats.scrapped,
      faults: m.stats.faults,
      downMin: down / 60000,
      proposals: props.length, executed: props.filter((p) => p.status === 'EXECUTED').length, pending: props.filter((p) => p.status === 'PENDING').length, expired: props.filter((p) => p.status === 'EXPIRED').length,
      reactS: decided.length ? decided.reduce((s, p) => s + (p.tDecided - p.t), 0) / decided.length / 1000 : null,
      hash: sim.hash(),
    };
  });
}

// 비교 표 (README·테스트 출력용 Markdown)
export function compareTable(rows) {
  const f = (v, d = 0) => (v == null ? '—' : v.toFixed(d));
  return ['| 운영 방식 | 출하 | 검사 NG | 격리 | 설비 고장 | 셀 비가동(분) | 제안 / 실행 / 미응답 / 만료 | 평균 대응(초) |', '|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.label} | ${r.shipped} | ${r.ng} | ${r.scrapped} | ${r.faults} | ${f(r.downMin, 1)} | ${r.proposals} / ${r.executed} / ${r.pending} / ${r.expired} | ${f(r.reactS, 1)} |`)].join('\n');
}
