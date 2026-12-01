// What-if 비교 재생 (Phase 3.5) — 결과 표와 "같은 실행"을 시각으로 다시 돌려 화면에 그릴 상태를 낸다. DOM 없음.
// 같은 정의 + 같은 시드 + 같은 진행 규칙(startRun) → 재생 끝 해시 = 결과 표의 시드 해시 (테스트로 확인).
// 재생은 관측만 한다 (로그·난수 없음). 뒤로 가면 처음부터 다시 돌린다 (9시간이 1초 안팎).
import { startRun } from './baseline.js';
import { validateDef, defToOverrides, runOfDef } from './whatif.js';
import { cellPhase, inProcessCount } from '../kernel/model.js';
import { amrPose } from '../logistics/motion.js';

// 셀 단계 → 화면 범주 (ui/whatif-report.js CELL_PARTS와 같은 키)
export const PHASE_GROUP = { BUSY: 'work', EXIT: 'swap', ENTRY: 'swap', DOCKED: 'swap', DONE: 'done', WAIT_MAT: 'done', BLOCKED: 'blocked', STARVED: 'starved', FAULT: 'down', STOPPED: 'down', MAINT: 'down' };
export const groupOf = (m, c) => PHASE_GROUP[cellPhase(m, c)] ?? 'starved';

function prep(def) {
  const v = validateDef(def);
  if (!v.ok) throw new Error(`실험 정의 오류: ${v.errors.join(' / ')}`);
  const ov = defToOverrides(v.def), run = runOfDef(v.def);
  return { def: v.def, ov, run, warmMs: run.warmupH * 3600e3, endMs: (run.warmupH + run.hours) * 3600e3 };
}

// 화면 한 장면 (plain data)
export function frameOf(sim, warmMs) {
  const m = sim.model, now = m.now;
  const cells = Object.values(m.cells).filter((c) => c.role === 'process').map((c) => ({ id: c.id, group: groupOf(m, c), wo: c.slot ? m.amrs[c.slot]?.woId ?? null : null }));
  const amrs = Object.values(m.amrs).map((a) => { const p = amrPose(m, a, now); return { id: a.id, x: p.x, z: p.z, loaded: !!a.productId, state: a.state, excluded: !!a.excluded }; });
  const measH = (now - warmMs) / 3600e3;
  return {
    now, shipped: m.stats.shipped, wip: inProcessCount(m), blockedAmrs: amrs.filter((a) => a.state === 'BLOCKED').length,
    measuring: now >= warmMs, shippedSinceWarm: null, uphSinceWarm: null, measH, cells, amrs,
  };
}

// 재생기 — seek(t)로 두 화면을 같은 시각에 맞춘다
export function createReplay(def, seed) {
  const P = prep(def);
  let r = startRun(P.ov, seed, P.run), shippedAtWarm = null;
  return {
    def: P.def, seed, warmMs: P.warmMs, endMs: P.endMs,
    get sim() { return r.sim; },
    seek(t) {
      t = Math.max(0, Math.min(P.endMs, Math.round(t)));
      if (t < r.sim.now) { r = startRun(P.ov, seed, P.run); shippedAtWarm = null; }
      // 측정 시작 시각의 출하 수를 지나가며 기록 (측정 구간 UPH 표시용)
      if (shippedAtWarm == null && t >= P.warmMs) { r.advance(P.warmMs); shippedAtWarm = r.sim.model.stats.shipped; }
      r.advance(t);
    },
    frame() {
      const f = frameOf(r.sim, P.warmMs);
      if (shippedAtWarm != null && f.measuring) { f.shippedSinceWarm = f.shipped - shippedAtWarm; f.uphSinceWarm = f.measH > 0.05 ? f.shippedSinceWarm / f.measH : null; }
      return f;
    },
    hash: () => r.sim.hash(),
  };
}

// 전체 시간 기록 — 누적 출하(1분) · 셀 상태 전환(범주가 바뀐 시각). 차트·상태 띠용. 끝 해시를 함께 낸다
export function recordTimeline(def, seed, { pollMs = 1000 } = {}) {
  const P = prep(def), r = startRun(P.ov, seed, P.run), m = r.sim.model;
  const ids = Object.values(m.cells).filter((c) => c.role === 'process').map((c) => c.id);
  const phases = Object.fromEntries(ids.map((id) => [id, [[0, groupOf(m, m.cells[id])]]]));
  const shipped = [[0, 0]], wip = [[0, 0]];
  for (let t = pollMs; t <= P.endMs; t += pollMs) {
    r.advance(t);
    for (const id of ids) {
      const c = m.cells[id], g = groupOf(m, c), arr = phases[id], last = arr[arr.length - 1];
      if (g !== last[1]) arr.push([Math.max(last[0], c.ph != null && PHASE_GROUP[c.ph] === g ? c.phSince : t - pollMs), g]);
    }
    if (t % 60000 === 0) { shipped.push([t, m.stats.shipped]); wip.push([t, inProcessCount(m)]); }
  }
  return { seed, warmMs: P.warmMs, endMs: P.endMs, shipped, wip, phases, hash: r.sim.hash() };
}

// 시각 t의 누적 출하 (1분 표본 사이 선형)
export function valueAt(series, t) {
  if (!series.length) return 0;
  let lo = 0, hi = series.length - 1;
  if (t <= series[0][0]) return series[0][1];
  if (t >= series[hi][0]) return series[hi][1];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (series[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, v0] = series[lo], [t1, v1] = series[hi];
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
}
