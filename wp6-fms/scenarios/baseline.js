// 기준 시나리오 측정 (Phase 2) — 같은 엔진으로 같은 조건(예열·측정 시간·시드·고장·품질·운영 가정)을 돌려 흐름 지표·병목을 낸다. DOM 없음.
// 기본 조건 (사전 분석과 동일): HOOD 단일 로트 · 예열 1시간 제외 · 정상 구간 8시간 · 시드 1~3 · 설비 고장 끔 · 자동 운영 · HOLD는 운영자가 10분 뒤 추천안으로 판정(가정)
import { createSim } from '../kernel/index.js';
import { classifyBottleneck } from '../kernel/bottleneck.js';
import { judgeHolds } from './operator.js';

export const BASELINE_RUN = { warmupH: 1, hours: 8, seeds: [1, 2, 3], faults: false, lots: [{ type: 'HOOD', qty: 100000 }], holdDelayS: 600, mode: 'auto', stepMs: 5000 };

// 실행기: 같은 시드·같은 진행 규칙(5초 격자마다 HOLD 판정)으로 시뮬레이션을 앞으로 진행 — runOne과 What-if 비교 재생이 함께 쓴다.
// advance(t)를 몇 번에 나눠 부르든 결과(해시)는 같다 (판정은 격자 시각에만).
export function startRun(overrides = {}, seed = 1, run = BASELINE_RUN) {
  const R = { ...BASELINE_RUN, ...run };
  const sim = createSim({ seed, overrides: { lots: R.lots, ...overrides, faults: { random: R.faults, ...(overrides.faults ?? {}) } } });
  sim.setMode(R.mode);
  let next = R.stepMs;
  return {
    sim, R,
    advance(until) {
      for (; next <= until; next += R.stepMs) { sim.advanceTo(next); if (R.holdDelayS != null) judgeHolds(sim, R.holdDelayS); }
      if (until > sim.now) sim.advanceTo(until);
    },
  };
}

export function runOne(overrides = {}, seed = 1, run = BASELINE_RUN) {
  const r = startRun(overrides, seed, run), R = r.R, sim = r.sim;
  r.advance(R.warmupH * 3600e3);
  const s0 = sim.flowSnapshot();
  r.advance((R.warmupH + R.hours) * 3600e3);
  const w = sim.flow(s0);
  return { seed, hash: sim.hash(), deadlocks: sim.model.deadlocks.length, basis: sim.kpi().basis, ...w };
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs) => { if (xs.length < 2) return 0; const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)); };
export const stat = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)); return v.length ? { mean: mean(v), sd: sd(v), n: v.length, values: xs } : { mean: null, sd: null, n: 0, values: xs }; };

// 여러 시드 → 시드별 결과 + 평균·표준편차 + 시드 평균 지표로 다시 분류한 병목
export function measure(overrides = {}, run = BASELINE_RUN) {
  const R = { ...BASELINE_RUN, ...run };
  return aggregate(R.seeds.map((s) => runOne(overrides, s, R)), overrides, R);
}

// 시드별 runOne 결과 → 평균·표준편차 (What-if 실행기가 시드 사이에 진행률을 보내려고 따로 부른다)
export function aggregate(runs, overrides = {}, R = BASELINE_RUN) {
  const cellIds = Object.keys(runs[0].cells);
  const avgCell = (id, f) => stat(runs.map((r) => f(r.cells[id])));
  const cells = Object.fromEntries(cellIds.map((id) => [id, {
    netS: avgCell(id, (c) => c.netS), swapS: avgCell(id, (c) => c.swapS), selfS: avgCell(id, (c) => c.selfS), capacityUph: avgCell(id, (c) => c.capacityUph),
    work: avgCell(id, (c) => c.share.work), swap: avgCell(id, (c) => c.share.swap), self: avgCell(id, (c) => c.share.self), blocked: avgCell(id, (c) => c.share.blocked), starved: avgCell(id, (c) => c.share.starved), down: avgCell(id, (c) => c.share.down),
    processed: avgCell(id, (c) => c.processed),
  }]));
  const lead = runs[0].lead ? Object.fromEntries(Object.keys(runs[0].lead).map((k) => [k, stat(runs.map((r) => r.lead?.[k]))])) : null;
  const fleet = Object.fromEntries([...new Set(runs.flatMap((r) => Object.keys(r.fleet)))].map((k) => [k, stat(runs.map((r) => r.fleet[k] ?? 0))]));
  const relWait = Object.fromEntries([...new Set(runs.flatMap((r) => Object.keys(r.relWait)))].map((k) => [k, stat(runs.map((r) => r.relWait[k] ?? 0))]));
  return {
    run: R, overrides, runs,
    uph: stat(runs.map((r) => r.uph)), shipped: stat(runs.map((r) => r.shipped)), leadS: stat(runs.map((r) => r.leadS)), avgWip: stat(runs.map((r) => r.avgWip)),
    exitPerH: stat(runs.map((r) => r.exitPerH)), leadAllS: stat(runs.map((r) => r.leadAllS)), amrCount: runs[0].amrCount,
    cells, lead, fleet, relWait, deadlocks: stat(runs.map((r) => r.deadlocks)),
    bottlenecks: runs.map((r) => r.bottleneck.primary.type + (r.bottleneck.primary.cell ? `:${r.bottleneck.primary.cell}` : '')),
    bottleneck: consensus(runs),
    basis: runs[0].basis,
  };
}
// 시드별 주 병목 중 가장 많이 나온 것 (동률이면 앞 시드) — 시드마다 다르면 agree < n 으로 드러낸다
function consensus(runs) {
  const keys = runs.map((r) => r.bottleneck.primary.type + (r.bottleneck.primary.cell ? `:${r.bottleneck.primary.cell}` : ''));
  const count = {}; for (const k of keys) count[k] = (count[k] ?? 0) + 1;
  const key = keys.reduce((a, k) => (count[k] > count[a] ? k : a), keys[0]);
  const r = runs[keys.indexOf(key)].bottleneck;
  return { key, type: r.primary.type, cell: r.primary.cell ?? null, units: r.primary.units ?? 1, label: r.primary.label, text: r.primary.text, agree: count[key], n: runs.length, findings: r.findings.map((f) => ({ type: f.type, cell: f.cell ?? null, label: f.label, text: f.text })) };
}
export { classifyBottleneck };
