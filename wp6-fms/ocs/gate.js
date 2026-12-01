// OCS 실행 조건 게이트 (docs/06 4.3) — 해석 → 대상 확인 → 안전 규칙 → 실행 가능성 → 영향 평가. DOM 없음.
// 수동 명령·Agent 제안·시나리오 주입이 모두 이 게이트를 통과해야 커널에 전달된다.
import { currentLot } from '../kernel/lots.js';
import { baseOf } from '../config/parallel.js';

export const CMD_LABEL = {
  CELL_STOP: '셀 일시 정지', CELL_RESUME: '셀 재개', CELL_SPEED: '셀 속도 변경', FEED_HOLD: '배출·투입 보류', FEED_RESUME: '배출·투입 재개',
  MAINT: '정비 지시', WARN_CLEAR: '경고 해제', LOT_REORDER: '로트 우선 투입 (다음 투입 제품 변경)',
  AMR_EXCLUDE: 'AMR 운행 제외', AMR_INCLUDE: 'AMR 운행 복귀',
  QDE_ROUTE: '품질 처분 승인 (QDE 판단 → 이동)', QDE_DISPOSITION: '수동 판정 (HOLD 처분)',
};
export const GATE_STEPS = [['parse', '해석'], ['target', '대상 확인'], ['safety', '안전 규칙'], ['feasible', '실행 가능성'], ['impact', '영향 평가']];

const UP = { C02: 'C01', C03: 'C02', C04: 'C03', C05: 'C04', C06: 'C05', C07: 'C06', C08: 'C07', C09: 'C07' };
export const upstreamOf = (cell) => UP[baseOf(cell)] ?? null;   // 병렬 2호기(C03B)도 공정 기준

const PNAME = { HOOD: '후드', DOOR: '도어' };
// 로트 우선 투입: 대상 로트 확인 → (안전: 라인 정지 없음) → 남은 수량·이미 다음 로트인지 → 분할·변형지그 교체 영향
function lotGate(m, cmd, add, fail, steps) {
  const lot = m.lots.find((l) => l.id === cmd.target), cur = currentLot(m);
  if (!lot) return fail('target', `로트 ${cmd.target ?? '(없음)'} 없음`, '생산지시 탭의 로트 지정');
  add('target', 'pass', `${lot.id} ${PNAME[lot.type] ?? lot.type} ${lot.qty}대 · ${lot.state}`);
  add('safety', 'pass', '라인 정지 없음 (투입 순서만 변경)');
  if (lot.released >= lot.qty) return fail('feasible', '이미 모두 투입된 로트');
  if (lot === cur) return fail('feasible', '이미 다음 투입 로트 — 변경 없음');
  add('feasible', 'pass', '투입 순서 변경 가능');
  const swap = cur && cur.type !== lot.type;
  add('impact', 'warn', `${cur && cur.released > 0 ? `${cur.id}을 ${cur.released}대에서 분할(남은 ${cur.qty - cur.released}대는 뒤로) · ` : ''}다음 투입부터 ${PNAME[lot.type]}${swap ? ' · JCS 변형지그 교체 발생' : ''} · 라인 안 제품은 그대로 진행 (혼재 흐름)`);
  return { ok: true, steps, warn: true };
}

const WHY = { inspect: '점검', charge: '충전', manual: '운영자 지정' };
// AMR 운행 제외·복귀: 대상 AMR → (안전) → 이미 그 상태인지 · 남는 AMR 수 → WIP 상한 영향
function amrGate(m, cmd, add, fail, steps) {
  const a = m.amrs[cmd.target];
  if (!a) return fail('target', `AMR ${cmd.target ?? '(없음)'} 없음`);
  add('target', 'pass', `${a.id} · ${a.state}${a.woId ? ` · ${a.woId} 운반 중` : ''}`);
  add('safety', 'pass', a.productId ? '싣고 있는 제품은 끝까지 운반 후 제외' : '즉시 적용');
  const avail = Object.values(m.amrs).filter((x) => !x.excluded && !x.halt).length;
  if (cmd.code === 'AMR_EXCLUDE') {
    if (a.excluded) return fail('feasible', '이미 운행 제외 — 변경 없음');
    if (avail - 1 - m.cfg.amr.reserve < 1) return fail('feasible', '남는 AMR이 없어 투입이 멈춤', '다른 AMR 복귀 후');
    if (cmd.arg === 'charge' && a.soc >= m.cfg.amrOps.excludeChargeSoc) return fail('feasible', `SOC ${Math.round(a.soc)}% — 충전 제외 필요 없음`);
    add('feasible', 'pass', `제외 사유: ${WHY[cmd.arg] ?? cmd.arg ?? '운영자 지정'}`);
    add('impact', 'warn', `가용 AMR ${avail} → ${avail - 1}대 · WIP 상한 ${Math.min(m.cfg.wipCap, avail - m.cfg.amr.reserve)} → ${Math.min(m.cfg.wipCap, avail - 1 - m.cfg.amr.reserve)}`);
  } else {
    if (!a.excluded) return fail('feasible', '운행 제외 상태 아님 — 변경 없음');
    if (a.halt) return fail('safety', `${a.id} 정지 중 — 복구 후 복귀`);
    add('feasible', 'pass', '복귀 가능');
    add('impact', 'pass', `가용 AMR ${avail} → ${avail + 1}대`);
  }
  return { ok: true, steps, warn: cmd.code === 'AMR_EXCLUDE' };
}

// pending: 아직 실행되지 않은(전송된) 명령 목록 — 같은 묶음 안의 앞 명령(예: 정지)을 반영해 판단한다
// 품질 처분 게이트 (P11·P12): 대상 WO · 처분 종류 · 목적지 능력(C08 레시피·원공정 복귀 조건) — 이동 가능 여부(버퍼·예약)는 물류가 판단
const KINDS = ['C08', 'RETURN', 'SCRAP', 'HOLD', 'ACCEPT', 'RECHECK'];
function qdeGate(m, cmd, add, fail, steps) {
  const p = Object.values(m.products).find((x) => x.woId === cmd.target), [kind, to] = String(cmd.arg).split(':');
  if (!p || m.wos[p.woId]?.state !== 'IN_PROCESS') return fail('target', `대상 ${cmd.target} 이 진행 중인 작업지시 아님`);
  add('target', 'pass', `${cmd.target} · ${p.stage} · 처분 상태 ${p.qc ?? '-'}`);
  if (!KINDS.includes(kind)) return fail('parse', `처분 ${kind} 알 수 없음`, KINDS.join(' · '));
  if (cmd.code === 'QDE_DISPOSITION' && kind === 'HOLD') return fail('feasible', '이미 보류 — 변경 없음');
  add('safety', 'pass', kind === 'ACCEPT' ? '조건부 합격 — 결함 기록 유지 (특채 이력)' : '인터록 이상 없음');
  if (cmd.code === 'QDE_ROUTE' && p.qc !== 'pending') return fail('feasible', '승인 대기 중인 처분 아님');
  if (cmd.code === 'QDE_DISPOSITION' && p.qc !== 'hold') return fail('feasible', '보류(HOLD) 상태 아님');
  const open = p.defects.filter((d) => d.detected && !d.fixed && d.code !== 'U1');
  if (kind === 'C08' && open.some((d) => !m.cfg.defects[d.code]?.reworkable || !['W1', 'S1', 'S2', 'H1', 'M1', 'V1'].includes(d.code))) return fail('feasible', `C08에서 처리할 수 없는 결함 포함 (${open.map((d) => d.code).join('·')})`, '격리 또는 조건부 합격');
  if (kind === 'RETURN' && !m.cells[to]) return fail('feasible', `복귀 셀 ${to} 없음`);
  add('feasible', 'pass', `${kind}${to ? ` → ${to}` : ''}`);
  add('impact', kind === 'SCRAP' ? 'warn' : 'pass', kind === 'SCRAP' ? '격리 → 보충 작업지시 추가' : kind === 'HOLD' ? 'QH 보류 — AMR 1대 묶임 (WIP 상한 감소)' : '재작업·재검사 경로');
  return { ok: true, steps, warn: kind === 'SCRAP' };
}

export function validate(m, cmd, pending = []) {
  const steps = [];
  const add = (key, status, text) => steps.push({ key, label: GATE_STEPS.find((s) => s[0] === key)[1], status, text });
  const fail = (key, text, alt = null) => { add(key, 'fail', text); return { ok: false, steps, why: text, alt }; };
  const c = cmd.target ? m.cells[cmd.target] : null;
  const willStop = pending.some((p) => p.code === 'CELL_STOP' && p.target === cmd.target);

  if (!CMD_LABEL[cmd.code]) return fail('parse', `알 수 없는 명령 ${cmd.code}`);
  if (cmd.code === 'CELL_SPEED' && !(cmd.arg > 0 && cmd.arg <= 1.2)) return fail('parse', `속도 ${cmd.arg} 범위 밖 (0~1.2)`);
  add('parse', 'pass', `${CMD_LABEL[cmd.code]}${typeof cmd.arg === 'number' ? ` ${Math.round(cmd.arg * 100)}%` : cmd.arg != null ? ` ${cmd.arg}` : ''}`);
  if (cmd.code.startsWith('QDE_')) return qdeGate(m, cmd, add, fail, steps);

  if (cmd.code === 'LOT_REORDER') return lotGate(m, cmd, add, fail, steps);
  if (cmd.code.startsWith('AMR_')) return amrGate(m, cmd, add, fail, steps);
  if (cmd.code.startsWith('FEED')) { if (cmd.target && !c) return fail('target', `대상 ${cmd.target} 없음`); }
  else if (!c || c.role !== 'process') return fail('target', `대상 셀 ${cmd.target ?? '(없음)'} 이 생산 셀이 아님`, 'C01~C09 중 하나를 지정');
  add('target', 'pass', cmd.target ? `${cmd.target} · 현재 ${c ? c.state : '투입'}` : '자재 투입 (C01)');

  if (c && cmd.code === 'CELL_RESUME' && c.fault) return fail('safety', `${cmd.target} 설비 이상 미복구`, '정비 지시 후 재개');
  if (c && cmd.code === 'CELL_RESUME' && c.maint) return fail('safety', `${cmd.target} 정비 중`, '정비 완료 후 재개');
  if (c && cmd.code === 'CELL_SPEED' && cmd.arg > 1 && (c.warn || c.health < 50)) return fail('safety', '경고 중인 셀은 가속 불가');
  add('safety', 'pass', '인터록 이상 없음');

  if (c && cmd.code === 'CELL_STOP' && c.stopped) return fail('feasible', '이미 정지 상태 — 변경 없음');
  if (c && cmd.code === 'CELL_RESUME' && !c.stopped) return fail('feasible', '정지 상태 아님 — 변경 없음');
  if (c && cmd.code === 'MAINT' && !c.stopped && !willStop && c.state !== 'IDLE') return fail('feasible', '정비는 셀 정지 후', '먼저 셀 일시 정지');
  if (c && cmd.code === 'MAINT' && c.maint) return fail('feasible', '이미 정비 중');
  if (c && cmd.code === 'WARN_CLEAR' && !c.warn) return fail('feasible', '경고 없음');
  if (cmd.code === 'FEED_HOLD' && (cmd.target && cmd.target !== 'C01' ? c.holdOut : m.feedHold)) return fail('feasible', '이미 보류 중 — 변경 없음');
  if (cmd.code === 'FEED_RESUME' && !(cmd.target && cmd.target !== 'C01' ? c.holdOut : m.feedHold)) return fail('feasible', '보류 상태 아님 — 변경 없음');
  add('feasible', 'pass', '지금 상태에서 실행 가능');

  const impact = {
    CELL_STOP: `${cmd.target} 작업 중단 · 상류 셀 막힘 예상`, MAINT: `${cmd.target} 정비 ${Math.round(m.cfg.ops.maintS)}초`,
    FEED_HOLD: cmd.target && cmd.target !== 'C01' ? `${cmd.target}에서 다음 셀로 배출 보류 (미처리 물량 대기)` : '신규 투입 정지 · 재공 감소',
    CELL_SPEED: cmd.arg < 1 ? '사이클 증가 · 처리량 감소' : '사이클 감소 · 마모 증가',
  }[cmd.code];
  add('impact', impact ? 'warn' : 'pass', impact ?? '영향 작음');
  return { ok: true, steps, warn: !!impact };
}
