// 셀 상태기계 + 작업 인스턴스 (P2: 단계 시간·효과만, 동작 계획은 P4) — DOM 없음.
// 셀 상태: IDLE · BUSY · DONE(작업 끝, 배출 대기) · BLOCKED(다음 목적지 예약 실패) · FAULT · STOPPED
// 작업 단계는 STEP_END 이벤트로 진행하고, 중단·재개·속도 변경 시 남은 시간으로 다시 예약한다 (docs/03 6절, docs/04 7절).
import { buildSteps, recipeKind } from './sequences.js';
import { setCellState } from '../kernel/model.js';
import { applyEffect } from './effects.js';

export function accepting(cell) {
  return cell.role === 'process' && !cell.fault && !cell.stopped && !cell.maint;
}

// AMR 도킹 완료 → 작업 시작 (셀이 멈춰 있으면 재개 때 시작)
export function onDocked(K, cell) {
  if (!accepting(cell)) { cell.pendingStart = true; return; }
  startOp(K, cell);
}

export function startOp(K, cell) {
  // 자재(C01 부품)·출하 랙(C09)이 없으면 시작하지 않고 기다림 (C-9) — 지게차가 채우면 restore로 다시 시작
  if (K.material && !K.material.canStart(cell)) { cell.pendingStart = true; setCellState(K.m, cell, 'WAIT_MAT'); return; }
  K.material?.consume(cell);
  const m = K.m, amr = m.amrs[cell.slot], p = m.products[amr.productId];
  const recipe = m.cfg.products[p.type].recipe;
  const ctx = {
    recipe, product: p, hemEquip: m.cfg.hemEquip, rollerSpeed: m.cfg.rollerSpeed, T: m.cfg.time,
    defectLabel: (code) => m.cfg.defects[code]?.label ?? code,
    reworkSec: (code) => m.cfg.defects[code]?.reworkS ?? 10,
  };
  // 시간 편차 = 제품 한 대 공통(부품 맞춤·위치 편차 → 모든 단계가 같이 늦어짐, 셀별 cv) × 단계별 작은 흔들림. 교시 속도보다 빨라지지 않음
  const T = m.cfg.timing, B = cell.base ?? cell.id, fOp = lognormal(K, T.cv[B] ?? 0.05);   // B: 셀 설정 키 (병렬 2호기 C03B → C03)
  const built = buildSteps(B, ctx), kind = recipeKind(B, p);
  const steps = (kind === 'normal' ? cycleScaled(K, B, p.type, built) : built).map((s) => ({ ...s, ms: Math.max(1, Math.round(s.sec * 1000 * Math.max(0.95, fOp * lognormal(K, T.stepCv)))) }));
  const ms = minorStop(K, B, steps.length);
  if (ms) steps.splice(ms.at, 0, ms.step);
  cell.pendingStart = false;
  cell.check = { state: 'WORK', wo: p.woId, defects: [], t: m.now };   // 셀 안 품질 상태 (docs/15 2절): 작업 수행 → 결과 확인 → OK·FIX·NOFIX·HOLD
  cell.op = { id: `OP-${++m.seq}`, cellId: cell.id, woId: p.woId, productId: p.id, type: p.type, steps, idx: -1, t0: m.now, stepT0: 0, stepT1: 0, ev: null, remaining: null };
  setCellState(m, cell, 'BUSY');
  K.log('OP_START', { cell: cell.id, wo: p.woId, op: cell.op.id, steps: steps.length });
  nextStep(K, cell);
}

// 셀 총 사이클 합산 규칙 (docs/15 5절): 정상 생산 레시피에만 적용 — 재검사·원공정 복귀·C08 재작업은 각자 timing 키 그대로 (recipeKind).
// 총 사이클만 입력(실측·사양)이고 그 셀 단계 키가 모두 DEMO면 단계를 비율대로 축척(DERIVED),
// 단계 키에 실측·사양이 있으면 단계를 쓰고 총 사이클은 검증값 (차이 > 10%면 경고 로그 1회). 둘을 더하지 않는다.
function cycleScaled(K, cellId, type, steps) {
  const m = K.m, cyc = m.cfg.time[`${cellId}.cycle.${type}`];
  if (cyc == null) return steps;
  const sum = steps.reduce((a, s) => a + s.sec, 0);
  const stepKeys = Object.keys(m.cfg.time).filter((k) => k.startsWith(`${cellId}.`) && !/\.(cycle\.|cv$|minorStop)/.test(k));
  if (stepKeys.every((k) => m.cfg.timeSrc[k] === 'DEMO_PLACEHOLDER')) return steps.map((s) => ({ ...s, sec: (s.sec * cyc) / sum, derived: true }));
  const key = `${cellId}.${type}`;
  if (Math.abs(sum - cyc) / cyc > 0.1 && !(m.cycleWarned ??= {})[key]) { m.cycleWarned[key] = true; K.log('CYCLE_MISMATCH', { cell: cellId, type, steps: +sum.toFixed(1), cycle: cyc }); }
  return steps;
}

// 평균 1, 변동계수 cv인 로그정규 배수 (오른쪽 꼬리 — 가끔 꽤 늦음)
function lognormal(K, cv) {
  const sg = Math.sqrt(Math.log(1 + cv * cv));
  const z = Math.sqrt(-2 * Math.log(1 - K.rand('duration'))) * Math.cos(2 * Math.PI * K.rand('duration'));   // 표준 정규 (Box-Muller)
  return Math.exp(sg * z - (sg * sg) / 2);
}
// 순간 정지: 첫 단계(도착 확인) 뒤 아무 단계 사이에 한 번 — 로봇은 홈 자세로 대기 (motion-plan은 모르는 단계에서 홈)
function minorStop(K, cellId, n) {
  const T = K.m.cfg.timing.minorStop, p = T.p[cellId] ?? 0;
  if (n < 2 || K.rand('minorStop') >= p) return null;
  const why = T.why[cellId] ?? ['일시 대기'], r = K.rand('minorStop');
  return {
    at: 1 + Math.floor(K.rand('minorStop') * (n - 1)),
    step: { id: `${cellId}-MS`, name: `순간 정지 — ${why[Math.floor(r * why.length)]}`, minor: true, effect: null, ms: Math.round((T.s[0] + (T.s[1] - T.s[0]) * K.rand('minorStop')) * 1000) },
  };
}

function nextStep(K, cell) {
  const m = K.m, op = cell.op;
  op.idx++;
  if (op.idx >= op.steps.length) return endOp(K, cell);
  const s = op.steps[op.idx], dur = Math.max(1, Math.round(s.ms / cell.speed));
  if (s.effect === 'check' && cell.check) cell.check = { ...cell.check, state: 'CHECK', t: m.now };
  op.stepT0 = m.now; op.stepT1 = m.now + dur;
  op.ev = K.after(dur, 'STEP_END', { cell: cell.id, op: op.id, idx: op.idx });
}

export function onStepEnd(K, { cell: id, op: opId, idx }) {
  const cell = K.m.cells[id], op = cell.op;
  if (!op || op.id !== opId || op.idx !== idx) return;   // 취소된 단계
  op.ev = null;
  const s = op.steps[idx];
  K.log('STEP_END', { cell: id, step: s.id });
  if (s.effect) applyEffect(K, cell, s.effect);
  nextStep(K, cell);
}

function endOp(K, cell) {
  const m = K.m, op = cell.op;
  cell.lastOp = { id: op.id, woId: op.woId, t0: op.t0, t1: m.now };
  cell.op = null; cell.processed++;
  setCellState(m, cell, 'DONE');
  K.log('OP_END', { cell: cell.id, wo: op.woId, product: op.type, op: op.id, ms: m.now - op.t0 });
  K.fleet.tryDepart(cell.slot);
}

// ── 중단·재개·속도 ─────────────────────────────
// 단계 진행률 u = (t − stepT0) / (stepT1 − stepT0)가 재개·속도 변경 전후로 이어지도록 stepT0도 다시 맞춘다
// (화면의 로봇 자세가 진행률의 함수라서, 이어지지 않으면 재개 순간 자세가 튄다)
const progressAt = (op, now) => Math.min(1, Math.max(0, (now - op.stepT0) / Math.max(1, op.stepT1 - op.stepT0)));
function retime(op, now, dur, u) {
  op.stepT1 = now + dur;
  op.stepT0 = u < 1 ? (now - u * op.stepT1) / (1 - u) : now;
}

export function suspend(K, cell) {
  const op = cell.op;
  if (!op || op.remaining != null || op.ev == null) return;
  K.cancel(op.ev); op.ev = null;
  op.uAt = progressAt(op, K.m.now);
  op.remaining = Math.max(0, op.stepT1 - K.m.now) * cell.speed;   // 기준 속도(1.0) 기준 남은 시간
}

export function resumeOp(K, cell) {
  const op = cell.op;
  if (!op || op.remaining == null) return;
  const dur = Math.max(1, Math.round(op.remaining / cell.speed));
  op.remaining = null; retime(op, K.m.now, dur, op.uAt ?? 0);
  op.ev = K.after(dur, 'STEP_END', { cell: cell.id, op: op.id, idx: op.idx });
}

export function setSpeed(K, cell, speed) {
  const op = cell.op;
  if (op && op.ev != null) {
    const left = Math.max(0, op.stepT1 - K.m.now) * cell.speed, u = progressAt(op, K.m.now);
    K.cancel(op.ev);
    cell.speed = speed;
    const dur = Math.max(1, Math.round(left / speed));
    retime(op, K.m.now, dur, u);
    op.ev = K.after(dur, 'STEP_END', { cell: cell.id, op: op.id, idx: op.idx });
  } else cell.speed = speed;
}

// 고장 복구·정지 해제 후 셀을 원래 흐름으로 되돌린다
export function restore(K, cell) {
  const m = K.m;
  if (!accepting(cell)) return;
  if (cell.op) { setCellState(m, cell, 'BUSY'); resumeOp(K, cell); return; }
  if (cell.pendingStart && cell.slot) { startOp(K, cell); return; }
  if (cell.slot) { setCellState(m, cell, 'DONE'); K.fleet.tryDepart(cell.slot); return; }
  setCellState(m, cell, 'IDLE');
  K.fleet.serveWaiters(cell.id);
}
