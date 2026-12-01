// WP6 이벤트 커널 — 정수 ms 시계 + 이벤트 큐 + plain data 모델. 렌더링 없이 Node에서 실행된다 (docs/03).
//   const sim = createSim({ seed: 7, scenario: SCENARIOS.normal });
//   sim.advanceTo(8 * 3600 * 1000);  sim.kpi();
// 화면은 sim.model을 읽기만 하고, 운영 변경은 sim.command()로만 (P7에서 OCS 게이트가 이 앞에 선다).
import { POLICIES } from '../config/policies.js';
import { PRODUCTS } from '../config/products.js';
import { push, pop, peek } from './events.js';
import { next, fnv } from './rng.js';
import { createModel, setCellState } from './model.js';
import { faultHandlers, scheduleRandomFault } from './faults.js';
import { kpi } from './kpi.js';
import { flowSnapshot, flowWindow } from './analysis.js';
import { classifyBottleneck } from './bottleneck.js';
import { createFleet } from '../logistics/fleet.js';
import { onStepEnd, suspend, restore, setSpeed } from '../cells/cell-machine.js';
import { createOcs } from '../ocs/ocs.js';
import { createAgent } from '../agent/agent.js';
import { reorderLot } from './lots.js';
import { applyTiming } from '../config/timing/index.js';
import { profileOverrides } from '../config/timing/profiles.js';
import { createQde } from '../quality/qde.js';
import { createMaterial } from '../logistics/material.js';

const LOG_KEEP = 4000;
const SAME_TIME_LIMIT = 20000;   // 같은 시각에 이 수를 넘게 처리하면 무한 재예약 버그로 보고 중단

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) {
  if (!isObj(b)) return b === undefined ? structuredClone(a) : structuredClone(b);
  const out = structuredClone(a);
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : structuredClone(v);
  return out;
}

export function createSim({ seed = 1, scenario = null, overrides = {}, snapshot = null } = {}) {
  let m;
  if (snapshot) m = structuredClone(snapshot);
  else {
    const ov = { ...(scenario?.overrides ?? {}), ...overrides };
    // 공정시간 프로필 (config/timing/profiles.js): 프로필 값 위에 직접 지정한 time·timeSrc를 다시 얹는다 — 기본 실행은 프로필 없음
    if (ov.timingProfile) { const pt = profileOverrides(ov.timingProfile); ov.time = { ...pt.time, ...ov.time }; ov.timeSrc = { ...pt.timeSrc, ...ov.timeSrc }; }
    let cfg = merge({ ...POLICIES, products: PRODUCTS }, ov);
    // 공정시간을 바꾸면 파생 필드를 다시 채우고, 그 밖의 직접 지정(예: faults.mtbfH)은 그 위에 다시 적용 (P10)
    if (ov.time || ov.timeSrc) { const { time, timeSrc, ...rest } = ov; cfg = merge(applyTiming(cfg), rest); }
    m = createModel(cfg, seed);
  }

  const K = {
    get m() { return m; },
    at(t, type, payload = {}, prio = 5) {
      const id = ++m.evId;
      push(m.queue, { id, t: Math.max(t, m.now), prio, seq: ++m.seq, type, payload });
      return id;
    },
    after(ms, type, payload, prio) { return K.at(m.now + Math.max(0, Math.round(ms)), type, payload, prio); },
    cancel(id) { if (id != null) m.cancelled[id] = 1; },
    rand(stream) { return next(m.rng, stream); },
    log(type, data = {}) {
      const e = { t: m.now, ...data, type };   // 이벤트 종류가 항상 우선
      m.hash = fnv(m.hash, `${m.now}|${type}|${JSON.stringify(data)}`);
      m.logN++; m.log.push(e);
      if (m.log.length > LOG_KEEP) m.log.splice(0, m.log.length - LOG_KEEP);
    },
  };
  K.fleet = createFleet(K);
  K.ocs = createOcs(K, (cmd) => command(cmd));
  K.agent = createAgent(K);
  K.qde = createQde(K);   // P11 품질 판단 (판단만 — 이동은 OCS 승인 뒤 물류)
  K.material = createMaterial(K);   // C-9 부품 보충·완성품 반출 (지게차)
  K.restoreCell = (c) => restore(K, c);

  const handlers = {
    ...faultHandlers, ...K.fleet.handlers, ...K.ocs.handlers, ...K.agent.handlers, ...K.qde.handlers, ...K.material.handlers,
    MAINT_DONE(_K, { cell: id }) {
      const c = m.cells[id];
      if (!c.maint) return;
      c.maint = null; c.warn = null;
      K.log('MAINT_DONE', { cell: id });
      if (c.stopped) { c.awaitResume = true; setCellState(m, c, 'STOPPED'); } else restore(K, c);
    },
    STEP_END: onStepEnd,
    FORCE_DEFECT(_K, { wo, code, persistent, ...rest }) { (m.forced[wo] ??= []).push({ code, persistent: !!persistent, applied: false, ...rest }); K.log('FORCE_DEFECT', { wo, code, persistent: !!persistent, ...rest }); },
    CMD(_K, { cmd }) { K.ocs.submit(cmd, 'scenario'); },
    // KPI 추이 샘플 (1분) — 로그를 남기지 않음 (재현 해시와 무관한 관측값)
    TREND_TICK() {
      K.after(60000, 'TREND_TICK', {}, 9);
      const P = Object.values(m.cells).filter((c) => c.role === 'process');
      m.trend.push({ t: m.now, shipped: m.stats.shipped, ng: m.stats.ng, wip: Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').length, busyMs: P.reduce((a, c) => a + (c.acc.BUSY ?? 0) + (c.state === 'BUSY' ? m.now - c.since : 0), 0), cells: P.length, hold: Object.values(m.products).filter((p) => p.qc === 'hold').length });
      if (m.trend.length > 1440) m.trend.shift();
    },   // 시나리오 명령도 OCS 게이트를 거친다
  };

  // ── 운영 명령 (P7에서 OCS 실행 조건 게이트를 거쳐 들어온다) ──
  function command(cmd) {
    const c = cmd.target ? m.cells[cmd.target] : null;
    const reject = (why) => { K.log('CMD_REJECT', { code: cmd.code, target: cmd.target, why }); return { ok: false, why }; };
    const done = () => { K.log('CMD_EXEC', { code: cmd.code, target: cmd.target ?? null, arg: cmd.arg ?? null, source: cmd.source ?? 'manual' }); return { ok: true }; };
    switch (cmd.code) {
      case 'CELL_STOP':
        if (!c || c.role !== 'process') return reject('대상 셀 없음');
        if (c.stopped) return reject('이미 정지');
        c.stopped = true; suspend(K, c); if (!c.fault) setCellState(m, c, 'STOPPED');
        return done();
      case 'CELL_RESUME':
        if (!c || c.role !== 'process') return reject('대상 셀 없음');
        if (c.fault) return reject('설비 이상 미복구');
        if (c.maint) return reject('정비 중');
        if (!c.stopped) return reject('정지 상태 아님');
        c.stopped = false; c.awaitResume = false; c.warn = null; restore(K, c);
        return done();
      case 'CELL_SPEED':
        if (!c || c.role !== 'process') return reject('대상 셀 없음');
        if (!(cmd.arg > 0 && cmd.arg <= 1.2)) return reject('속도 범위 밖');
        setSpeed(K, c, cmd.arg); return done();
      case 'FEED_HOLD':
        if (!cmd.target || cmd.target === 'C01') m.feedHold = true; else if (c) c.holdOut = true; else return reject('대상 없음');
        return done();
      case 'FEED_RESUME':
        if (!cmd.target || cmd.target === 'C01') { m.feedHold = false; K.fleet.queueRelease(); }
        else if (c) { c.holdOut = false; if (c.slot && !c.op) K.fleet.tryDepart(c.slot); }
        else return reject('대상 없음');
        return done();
      case 'MAINT': {   // 정비 지시: 작업 중단 → 정비(maintS) → 경고 해제. 정비 뒤에도 정지 명령이 있었으면 정지 상태로 남는다
        if (!c || c.role !== 'process') return reject('대상 셀 없음');
        if (c.maint) return reject('이미 정비 중');
        suspend(K, c);
        c.maint = { since: m.now, until: m.now + Math.round(m.cfg.ops.maintS * 1000) };
        setCellState(m, c, 'MAINT');
        K.after(Math.round(m.cfg.ops.maintS * 1000), 'MAINT_DONE', { cell: c.id });
        return done();
      }
      case 'WARN_CLEAR':
        if (!c?.warn) return reject('경고 없음');
        c.warn = null; return done();
      case 'AMR_EXCLUDE': case 'AMR_INCLUDE': {   // AMR 운행 제외·복귀 (P9 SC-3)
        const a = m.amrs[cmd.target];
        if (!a) return reject('대상 AMR 없음');
        if (cmd.code === 'AMR_EXCLUDE') { if (a.excluded) return reject('이미 운행 제외'); K.fleet.exclude(a.id, cmd.arg ?? 'manual'); }
        else { if (!a.excluded) return reject('운행 제외 상태 아님'); K.fleet.include(a.id); }
        return done();
      }
      case 'QDE_ROUTE': case 'QDE_DISPOSITION': {   // 품질 처분 확정 (P11·P12) — QDE 판단 승인 · HOLD 수동 판정
        const p = Object.values(m.products).find((x) => x.woId === cmd.target);
        if (!p) return reject('대상 WO 없음');
        if (cmd.code === 'QDE_ROUTE' && p.qc !== 'pending') return reject('승인 대기 중인 처분 아님');
        if (cmd.code === 'QDE_DISPOSITION' && p.qc !== 'hold') return reject('보류(HOLD) 상태 아님');
        const [kind, to] = String(cmd.arg).split(':');
        K.qde.applyDisposition(p, kind, to, cmd.source ?? 'manual');
        return done();
      }
      case 'LOT_REORDER': {   // 다음 투입 제품 변경: 대상 로트를 우선 투입 (진행 중 로트는 분할)
        const r = reorderLot(m, cmd.target);
        if (!r) return reject('순서 변경 불가');
        K.log('LOT_REORDER', r); K.fleet.queueRelease();
        return done();
      }
    }
    return reject('알 수 없는 명령');
  }

  // ── 시작 이벤트 ──
  if (!snapshot) {
    K.fleet.init();
    K.at(0, 'RELEASE_CHECK', {}, 9); m.releaseQueued = true;
    K.at(Math.round(m.cfg.deadlock.watchdogS * 1000), 'WATCHDOG', {}, 8);
    K.at(Math.round(m.cfg.ops.agentTickS * 1000), 'AGENT_TICK', {}, 7);
    K.at(0, 'TREND_TICK', {}, 9);
    for (const id of Object.keys(m.cells).sort()) if (m.cells[id].role === 'process') scheduleRandomFault(K, id);
    for (const e of scenario?.inject ?? []) {
      const { at, type, ...payload } = e;
      K.at(Math.round(at * 1000), type, payload, 4);
    }
  }

  function advanceTo(target) {
    target = Math.round(target);
    if (m.halted) return false;
    let sameT = -1, sameN = 0;
    while (m.queue.length && peek(m.queue).t <= target) {
      const e = pop(m.queue);
      if (m.cancelled[e.id]) { delete m.cancelled[e.id]; continue; }
      if (e.t === sameT) { if (++sameN > SAME_TIME_LIMIT) throw new Error(`같은 시각 이벤트 과다 (t=${e.t}, ${e.type})`); } else { sameT = e.t; sameN = 0; }
      m.now = e.t;
      const h = handlers[e.type];
      if (!h) throw new Error(`처리기 없음: ${e.type}`);
      h(K, e.payload);
      if (m.halted) return false;
    }
    m.now = Math.max(m.now, target);
    return true;
  }

  return {
    get model() { return m; },
    get now() { return m.now; },
    advanceTo, socNow: (a) => K.fleet.socNow(a),
    step(dtSec) { return advanceTo(m.now + Math.round(dtSec * 1000)); },
    command(cmd) { return command(cmd); },   // 커널 직접 명령 (테스트·트윈용) — 운영 경로는 ocs.submit
    ocs: { submit: (cmds, source = 'manual') => K.ocs.submit(cmds, source) },
    agent: { decide: (id, d, opt) => K.agent.decide(id, d, opt, 'operator') },
    setMode(mode) { if (['manual', 'auto'].includes(mode)) { m.agent.mode = mode; K.log('OPS_MODE', { mode }); } },
    kpi() { return kpi(m); },
    // Phase 2 흐름 분석: since = 앞서 받은 flowSnapshot (없으면 0시부터) → 측정 구간 지표 + 병목 분류
    flowSnapshot() { return flowSnapshot(m); },
    flow(since = null) { const w = flowWindow(since, flowSnapshot(m)); return { ...w, bottleneck: classifyBottleneck(w) }; },
    wipCap: () => K.fleet.wipCapNow(), holdAmrs: () => K.fleet.holdAmrs(),   // P12 WIP 상한 (HOLD AMR 차감) 확인용
    snapshot() { return structuredClone(m); },
    hash() { return m.hash.toString(16).padStart(8, '0'); },
  };
}
