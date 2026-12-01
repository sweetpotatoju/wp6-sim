// What-if 실험 (Phase 3 · 4) — 실험 정의(JSON) → 검증 → createSim overrides → 같은 엔진으로 시드별 실행 → 평균·표준편차 → 기준 대비 비교.
// DOM 없음 (브라우저 Worker · Node 테스트 공용). 기본 설정(POLICIES·TIMING)은 읽기만 하고, 실험마다 새 시뮬레이션을 만든다 (격리).
// 생산량은 모두 이벤트 시뮬레이션 실행값이다 — 계산식 추정은 estimate 칸에 따로 두고 결과와 섞지 않는다.
// 범위: 기준 공정시간 프로필 · 셀별 C/T · AMR 대수·예비·변형지그 · WIP 상한 · AMR 이동·도킹 시간 · 실행 조건 (Phase 3)
//   + 병렬 설비 C03·C05 1~2대 (Phase 4, config/parallel.js — 실제 인스턴스·배차·대기열로 시뮬레이션). 가상 버퍼(Phase 5)는 검증 오류로 거부한다.
import { createSim } from '../kernel/index.js';
import { POLICIES } from '../config/policies.js';
import { TIMING_PROFILES } from '../config/timing/profiles.js';
import { buildSteps } from '../cells/sequences.js';
import { runOne, aggregate, BASELINE_RUN } from './baseline.js';
import { PARALLEL_CELLS, MAX_UNITS, normParallel } from '../config/parallel.js';
export { PARALLEL_CELLS, MAX_UNITS };

export const WHATIF_VERSION = 1;
export const WHATIF_CELLS = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C09'];   // 정상 생산 C/T를 바꿀 수 있는 셀 (C08 재작업·C10 대기장 제외)
export const PROFILE_IDS = ['demo', ...Object.keys(TIMING_PROFILES)];
export const PROFILE_LABEL = { demo: '기본 DEMO 공정시간 (시연용)', ...Object.fromEntries(Object.values(TIMING_PROFILES).map((p) => [p.id, p.label])) };
const AMR_TIME = { speedLane: 'amr.speedLane', speedCell: 'amr.speedCell', align: 'amr.align', unlock: 'amr.unlock' };   // 정의 키 → timing 키
const MAX_AMR = 12;   // C10 칸 수 (kernel/model.js가 넘으면 오류) — 13대 이상은 C10 확장이 필요해 범위 밖
const LIMITS = { cycle: [5, 3600], amr: [1, MAX_AMR], wipCap: [1, MAX_AMR], hours: [0.5, 24], warmupH: [0, 4], seeds: [1, 10], speed: [0.2, 3], dock: [0, 60] };

// 기본 정의 = 기준 시나리오 (사전 분석 BASE: HOOD C안 잠정 · HOOD 단일 로트 · 예열 1h · 측정 8h · 시드 1~3 · 고장 끔)
export function defaultDef() {
  return {
    v: WHATIF_VERSION, name: 'BASE', note: '',
    profile: 'hood-c',
    cycle: {},                                   // { C03: 180 } — HOOD 정상 생산 C/T (초). 비우면 프로필 값
    amr: { count: POLICIES.amr.count, reserve: POLICIES.amr.reserve, hoodJigs: POLICIES.fixtures.mounted.HOOD },
    wipCap: POLICIES.wipCap,
    amrTime: {},                                 // { align: 2 } — 비우면 기본 timing 값
    parallel: {},                                // { C03: 2 } — 병렬 설비 대수 (C03·C05, 1~2). 비우면 1대
    run: { warmupH: BASELINE_RUN.warmupH, hours: BASELINE_RUN.hours, seeds: [...BASELINE_RUN.seeds], faults: false },
  };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const within = (v, [a, b]) => v != null && v >= a && v <= b;

// 정의 검증 + 정규화 (빈 값 제거·기본값 채움). 오류가 있으면 실행하지 않는다.
export function validateDef(input) {
  const errors = [], d = defaultDef();
  if (!input || typeof input !== 'object') return { ok: false, errors: ['실험 정의가 객체가 아님'], def: d };
  for (const k of ['buffers', 'buffer']) if (input[k] != null && !(Array.isArray(input[k]) ? !input[k].length : !Object.keys(input[k]).length)) errors.push(`${k}: 가상 버퍼는 아직 구현되지 않음 (Phase 5)`);
  for (const [c, v] of Object.entries(input.parallel ?? {})) {
    if (v == null || v === '') continue;
    const n = num(+v);
    if (!PARALLEL_CELLS.includes(c)) errors.push(`parallel.${c}: 병렬 증설은 ${PARALLEL_CELLS.join('·')}만 (Phase 4 범위)`);
    else if (!Number.isInteger(n) || n < 1 || n > MAX_UNITS) errors.push(`parallel.${c}: ${v} — 1~${MAX_UNITS}대`);
    else if (n > 1) d.parallel[c] = n;
  }
  d.name = String(input.name ?? d.name).slice(0, 60) || 'BASE';
  d.note = String(input.note ?? '').slice(0, 300);
  if (input.profile != null) { if (PROFILE_IDS.includes(input.profile)) d.profile = input.profile; else errors.push(`profile: 알 수 없는 프로필 ${input.profile} (${PROFILE_IDS.join(' · ')})`); }
  for (const [c, v] of Object.entries(input.cycle ?? {})) {
    if (v == null || v === '') continue;
    if (!WHATIF_CELLS.includes(c)) { errors.push(`cycle.${c}: C/T를 바꿀 수 없는 셀 (${WHATIF_CELLS.join(' ')})`); continue; }
    const x = num(+v);
    if (!within(x, LIMITS.cycle)) errors.push(`cycle.${c}: ${v} — ${LIMITS.cycle[0]}~${LIMITS.cycle[1]}초`); else d.cycle[c] = x;
  }
  const a = input.amr ?? {};
  if (a.count != null) { const x = num(+a.count); if (!Number.isInteger(x) || !within(x, LIMITS.amr)) errors.push(`amr.count: ${a.count} — 1~${MAX_AMR}대 (C10 칸 ${MAX_AMR}개)`); else d.amr.count = x; }
  if (a.reserve != null) { const x = num(+a.reserve); if (!Number.isInteger(x) || x < 0 || x >= d.amr.count) errors.push(`amr.reserve: ${a.reserve} — 0~${d.amr.count - 1}대`); else d.amr.reserve = x; }
  if (a.hoodJigs != null) { const x = num(+a.hoodJigs); if (!Number.isInteger(x) || x < 1 || x > d.amr.count) errors.push(`amr.hoodJigs: ${a.hoodJigs} — 1~${d.amr.count}개 (HOOD 단일 로트라 1개 이상)`); else d.amr.hoodJigs = x; }
  else if (a.count != null) d.amr.hoodJigs = Math.min(d.amr.count, POLICIES.fixtures.mounted.HOOD);   // 대수만 바꾸면 HOOD 지그를 기본 수(8)까지 먼저 채우고 나머지는 DOOR
  if (d.amr.hoodJigs > d.amr.count) errors.push(`amr.hoodJigs: ${d.amr.hoodJigs} > AMR ${d.amr.count}대`);
  if (input.wipCap != null) { const x = num(+input.wipCap); if (!Number.isInteger(x) || !within(x, LIMITS.wipCap)) errors.push(`wipCap: ${input.wipCap} — 1~${MAX_AMR}`); else d.wipCap = x; }
  for (const [k, v] of Object.entries(input.amrTime ?? {})) {
    if (v == null || v === '') continue;
    if (!AMR_TIME[k]) { errors.push(`amrTime.${k}: 알 수 없는 항목 (${Object.keys(AMR_TIME).join(' ')})`); continue; }
    const x = num(+v), lim = k.startsWith('speed') ? LIMITS.speed : LIMITS.dock;
    if (!within(x, lim)) errors.push(`amrTime.${k}: ${v} — ${lim[0]}~${lim[1]}`); else d.amrTime[k] = x;
  }
  const r = input.run ?? {};
  if (r.hours != null) { const x = num(+r.hours); if (!within(x, LIMITS.hours)) errors.push(`run.hours: ${r.hours} — ${LIMITS.hours.join('~')}시간`); else d.run.hours = x; }
  if (r.warmupH != null) { const x = num(+r.warmupH); if (!within(x, LIMITS.warmupH)) errors.push(`run.warmupH: ${r.warmupH} — ${LIMITS.warmupH.join('~')}시간`); else d.run.warmupH = x; }
  if (r.seeds != null) {
    const s = (Array.isArray(r.seeds) ? r.seeds : String(r.seeds).split(/[,\s]+/)).filter((x) => x !== '').map(Number);
    if (!s.length || s.length > LIMITS.seeds[1] || s.some((x) => !Number.isInteger(x) || x < 1) || new Set(s).size !== s.length) errors.push(`run.seeds: ${r.seeds} — 서로 다른 양의 정수 1~${LIMITS.seeds[1]}개`); else d.run.seeds = s;
  }
  if (r.faults != null) d.run.faults = !!r.faults;
  return { ok: !errors.length, errors, def: d };
}

// 정의 → createSim overrides. 기본값과 같은 항목은 넣지 않는다 → BASE 정의 = 기준 시나리오(bottleneck-report hood-c)와 같은 overrides·같은 해시.
export function defToOverrides(def) {
  const d = validateDef(def);
  if (!d.ok) throw new Error(`실험 정의 오류: ${d.errors.join(' / ')}`);
  const x = d.def, ov = {};
  if (x.profile !== 'demo') ov.timingProfile = x.profile;
  const time = {}, timeSrc = {};
  for (const [c, v] of Object.entries(x.cycle)) { time[`${c}.cycle.HOOD`] = v; timeSrc[`${c}.cycle.HOOD`] = 'ASSUMED'; }   // What-if 가정값 — 실측·사양 아님
  for (const [k, v] of Object.entries(x.amrTime)) { time[AMR_TIME[k]] = v; timeSrc[AMR_TIME[k]] = 'ASSUMED'; }
  if (Object.keys(time).length) { ov.time = time; ov.timeSrc = timeSrc; }
  const A = POLICIES.amr, F = POLICIES.fixtures.mounted;
  if (x.amr.count !== A.count || x.amr.reserve !== A.reserve) ov.amr = { count: x.amr.count, reserve: x.amr.reserve };
  if (x.amr.count !== A.count || x.amr.hoodJigs !== F.HOOD) ov.fixtures = { mounted: { HOOD: x.amr.hoodJigs, DOOR: x.amr.count - x.amr.hoodJigs } };
  if (x.wipCap !== POLICIES.wipCap) ov.wipCap = x.wipCap;
  if (Object.keys(normParallel(x.parallel)).length) ov.parallel = normParallel(x.parallel);
  return ov;
}

export const runOfDef = (def) => ({ ...BASELINE_RUN, warmupH: def.run.warmupH, hours: def.run.hours, seeds: def.run.seeds, faults: def.run.faults });

// 프로필별 셀 기준 C/T (HOOD 정상 생산, 편차·순간 정지 전) — 화면에 "기준값"으로 보여 줄 값. 프로필 키가 없으면 DEMO 단계 합
export function nominalCycles(profile = 'hood-c', amrTime = {}) {
  const ov = profile === 'demo' ? {} : { timingProfile: profile };
  const m = createSim({ seed: 1, overrides: ov }).model, T = m.cfg.time;
  const ctx = { recipe: m.cfg.products.HOOD.recipe, product: { type: 'HOOD', qc: null, defects: [], reworkCount: 0 }, hemEquip: m.cfg.hemEquip, rollerSpeed: m.cfg.rollerSpeed, T, defectLabel: (c) => c, reworkSec: () => 10 };
  const cells = Object.fromEntries(WHATIF_CELLS.map((c) => {
    const k = `${c}.cycle.HOOD`;
    return [c, T[k] != null ? { s: T[k], src: m.cfg.timeSrc[k] } : { s: +buildSteps(c, ctx).reduce((a, s) => a + s.sec, 0).toFixed(1), src: 'DEMO_PLACEHOLDER' }];
  }));
  const amr = Object.fromEntries(Object.entries(AMR_TIME).map(([k, key]) => [k, amrTime[k] ?? T[key]]));
  return { cells, amr };
}

// 계산 추정 (시뮬레이션 아님 · 참고) — 정의 C/T만으로 본 단순 상한. 화면에서 회색 "계산 추정" 줄로만 쓴다.
//   병렬 n대는 C/T ÷ n으로 본다 (교대 손실·배차 대기 미반영 — 실제 병렬 효과는 시뮬레이션 결과로만 판단)
export function estimate(def) {
  const x = validateDef(def).def, nom = nominalCycles(x.profile).cells;
  const ct = Object.fromEntries(WHATIF_CELLS.map((c) => [c, (x.cycle[c] ?? nom[c].s) / (x.parallel[c] ?? 1)]));
  const [cell, max] = Object.entries(ct).reduce((a, e) => (e[1] > a[1] ? e : a));
  return { kind: 'ESTIMATE', note: '계산 추정 — 셀 C/T만 본 상한 (AMR 교대·막힘 미반영, 시뮬레이션 결과 아님)', maxCtCell: cell, maxCtS: max, uphCeil: 3600 / max };
}

// ── 실행 ──
export function runSeed(def, seed) {
  const x = validateDef(def).def;
  return runOne(defToOverrides(x), seed, runOfDef(x));
}

// 시드 순서대로 실행 (onProgress(i, n, seedResult)) → 저장 가능한 결과 객체
export function runExperiment(def, { onProgress } = {}) {
  const v = validateDef(def);
  if (!v.ok) throw new Error(`실험 정의 오류: ${v.errors.join(' / ')}`);
  const x = v.def, ov = defToOverrides(x), R = runOfDef(x), runs = [], t0 = Date.now();
  for (const [i, s] of x.run.seeds.entries()) { const r = runOne(ov, s, R); runs.push(r); onProgress?.(i + 1, x.run.seeds.length, r); }
  return summarize(x, ov, aggregate(runs, ov, R), Date.now() - t0);
}

const pick = (s) => ({ mean: s.mean, sd: s.sd, values: s.values });
// 측정 결과 → 저장·비교용 요약 (JSON 직렬화 가능, 시드별 해시 포함)
export function summarize(def, overrides, agg, elapsedMs = null) {
  return {
    kind: 'SIMULATION', v: WHATIF_VERSION, def, overrides, ranAt: new Date().toISOString(), elapsedMs,
    condition: { product: 'HOOD 단일 로트', warmupH: def.run.warmupH, hours: def.run.hours, seeds: def.run.seeds, faults: def.run.faults, mode: 'auto', holdDelayS: BASELINE_RUN.holdDelayS },
    basis: agg.basis,
    kpi: { uph: pick(agg.uph), shipped: pick(agg.shipped), leadS: pick(agg.leadS), avgWip: pick(agg.avgWip), exitPerH: pick(agg.exitPerH), leadAllS: pick(agg.leadAllS), deadlocks: pick(agg.deadlocks) },
    seeds: agg.runs.map((r) => ({ seed: r.seed, hash: r.hash, uph: r.uph, shipped: r.shipped, leadS: r.leadS, avgWip: r.avgWip, deadlocks: r.deadlocks, bottleneck: r.bottleneck.primary.type + (r.bottleneck.primary.cell ? `:${r.bottleneck.primary.cell}` : '') })),
    cells: Object.fromEntries(Object.entries(agg.cells).map(([id, c]) => [id, Object.fromEntries(Object.entries(c).map(([k, s]) => [k, s.mean]))])),
    lead: agg.lead ? Object.fromEntries(Object.entries(agg.lead).map(([k, s]) => [k, s.mean])) : null,
    fleet: Object.fromEntries(Object.entries(agg.fleet).map(([k, s]) => [k, s.mean])), amrCount: agg.amrCount,
    relWait: Object.fromEntries(Object.entries(agg.relWait).map(([k, s]) => [k, s.mean])),
    bottleneck: agg.bottleneck,
    estimate: estimate(def),
  };
}

// 주소 전달용 (기본 3D 화면 ?wf=) — UTF-8 JSON → base64url. 읽을 때 다시 검증한다
export function encodeDef(def) {
  const bytes = new TextEncoder().encode(JSON.stringify(validateDef(def).def));
  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeDef(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
  return validateDef(JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))));
}

// ── 비교 ──
const pct = (b, e) => (b ? (e - b) / b : null);
// 기준 결과 vs 실험 결과 → 개선율 · 셀별 변화 · 병목 이동 여부. 조건(시드·시간·고장)이 다르면 comparable=false로 경고
export function compareResults(base, exp) {
  const sameCond = JSON.stringify(base.condition) === JSON.stringify(exp.condition);
  const k = (key) => ({ base: base.kpi[key].mean, exp: exp.kpi[key].mean, delta: exp.kpi[key].mean - base.kpi[key].mean, pct: pct(base.kpi[key].mean, exp.kpi[key].mean) });
  const ids = [...new Set([...Object.keys(base.cells), ...Object.keys(exp.cells)])].sort((a, b) => (a < b ? -1 : 1));   // 병렬 2호기(C03B)는 한쪽에만 있을 수 있음
  const cells = Object.fromEntries(ids.map((id) => {
    const b = base.cells[id] ?? {}, e = exp.cells[id] ?? {};
    return [id, Object.fromEntries(['self', 'work', 'swap', 'blocked', 'starved', 'selfS', 'capacityUph'].map((f) => [f, { base: b[f] ?? null, exp: e[f] ?? null, delta: b[f] != null && e[f] != null ? e[f] - b[f] : null }]))];
  }));
  const bb = base.bottleneck, eb = exp.bottleneck;
  const moved = bb.key !== eb.key;
  return {
    comparable: sameCond, warning: sameCond ? null : '실행 조건(시드·시간·예열·고장)이 달라 직접 비교가 어려움',
    uph: k('uph'), shipped: k('shipped'), leadS: k('leadS'), avgWip: k('avgWip'),
    cells,
    bottleneck: { base: bb, exp: eb, moved, text: moved ? `병목 이동: ${bb.cell ?? bb.type} → ${eb.cell ?? eb.type} (${eb.label})` : `병목 유지: ${eb.cell ?? eb.type} (${eb.label})` },
  };
}

// ── 내보내기 (CSV) ──
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const r2 = (x, d = 2) => (x == null ? '' : +x.toFixed(d));
export function describeDef(d) {
  const parts = [PROFILE_LABEL[d.profile] ?? d.profile];
  const par = Object.entries(d.parallel ?? {}); if (par.length) parts.push(`병렬 ${par.map(([c, n]) => `${c} ${n}대`).join(' · ')}`);
  const cyc = Object.entries(d.cycle ?? {}); if (cyc.length) parts.push(`C/T ${cyc.map(([c, v]) => `${c} ${v}초`).join(' ')}`);
  parts.push(`AMR ${d.amr.count}대(예비 ${d.amr.reserve} · HOOD 지그 ${d.amr.hoodJigs})`, `WIP 상한 ${d.wipCap}`);
  const at = Object.entries(d.amrTime ?? {}); if (at.length) parts.push(`AMR 시간 ${at.map(([k, v]) => `${k} ${v}`).join(' ')}`);
  return parts.join(' · ');
}
// 여러 실험 결과 → CSV (첫 결과가 기준). 엑셀 한글용 BOM
export function resultsCsv(results) {
  const base = results[0];
  const head = ['실험', '조건', '구분', 'UPH 평균', 'UPH 표준편차', 'UPH 시드별', '기준 대비 UPH %', '출하(대)', '리드타임(초)', '평균 WIP', '주 병목', '병목 일치(시드)', '병목 이동', '교착', '공정시간 출처', '계산 추정 상한 UPH(참고)'];
  const rows = results.map((r) => {
    const c = base && r !== base ? compareResults(base, r) : null;
    return [r.def.name, describeDef(r.def), '시뮬레이션', r2(r.kpi.uph.mean), r2(r.kpi.uph.sd), r.kpi.uph.values.map((x) => r2(x)).join(' / '), c?.uph.pct != null ? r2(c.uph.pct * 100, 1) : '', r2(r.kpi.shipped.mean, 1), r2(r.kpi.leadS.mean, 0), r2(r.kpi.avgWip.mean),
      `${r.bottleneck.cell ?? ''} ${r.bottleneck.label}`.trim(), `${r.bottleneck.agree}/${r.bottleneck.n}`, c ? (c.bottleneck.moved ? '예' : '아니오') : '', r2(r.kpi.deadlocks.mean, 1), r.basis?.label ?? '', r2(r.estimate?.uphCeil, 1)];
  });
  const cellHead = ['실험', '셀', '자체 점유', '정미 작업', '교대', '막힘', '기아', '자체 사이클(초/대)', '셀 능력 UPH', '처리(대)'];
  const cellRows = results.flatMap((r) => Object.entries(r.cells).map(([id, c]) => [r.def.name, id, r2(c.self, 3), r2(c.work, 3), r2(c.swap, 3), r2(c.blocked, 3), r2(c.starved, 3), r2(c.selfS, 1), r2(c.capacityUph, 1), r2(c.processed, 1)]));
  const lines = [head, ...rows, [], cellHead, ...cellRows];
  return '﻿' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
