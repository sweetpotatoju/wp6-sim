// Quality Decision Engine (P11, docs/11 · docs/15 2·3절) — 규칙 기반, DOM 없음. **판단과 처리 대상 결정만** 한다.
// 이동은 하지 않는다: 판단 → OCS 명령 QDE_ROUTE(출처 qde, 게이트) → 승인되면 처분 확정 → 물류가 목적지·경로를 예약해 이동.
//   셀 안 확인(C01~C06·C08): 그 셀이 만든 결함을 우선 판단 — OK / FIX(현장 보정) / NOFIX(보정 불가, C07로) / HOLD(상위 판단 → 격리·보류)
//   C07 최종 검사: 완성품 상태에서 접근 가능한 작업만 재작업 대상 — C08 / RETURN(원공정, 조건 R1~R6) / SCRAP(QZ) / HOLD(QH, 수동 판정)
// HOLD는 운영자 QDE_DISPOSITION 전까지 유지 — 30분(설정) 무응답이면 관리자 경보. 자동 양품·자동 폐기 없음.
import { DEFECT_RULES, CHECK_CODES } from '../config/quality.js';
import { STAGE_ORDER, recipesOf } from '../config/capability.js';
import { equipOf } from '../config/cells.js';
import { network, shortestPath } from '../logistics/network.js';

export const KIND_QC = { OK: 'ok', C08: 'c08', RETURN: 'return', SCRAP: 'scrap', HOLD: 'hold', ACCEPT: 'accept', RECHECK: 'recheck' };
export const KIND_KO = { OK: '양품', C08: 'C08 재작업', RETURN: '원공정 복귀', SCRAP: '격리 (QZ)', HOLD: '보류 (QH) · 수동 판정', ACCEPT: '조건부 합격 (특채)', RECHECK: 'C07 재검사' };
export const SEV_KO = { minor: '경미', major: '중대', critical: '치명' };
const NG_QC = new Set(['pending', 'c08', 'return', 'scrap', 'hold', 'recheck']);
export const isNgQc = (qc) => NG_QC.has(qc);

// 결함 측정값 → 심각도 (판단표 DEFECT_RULES)
export function severityOf(code, measure) {
  const r = DEFECT_RULES[code];
  if (!r) return 'minor';
  if (r.critical) return 'critical';
  if (r.major) return 'major';
  if (r.minorMax != null && measure != null) return measure <= r.minorMax ? 'minor' : 'major';
  return 'minor';
}
// 결함이 생길 때 위치·측정값·심각도 (시연용 분포 — 같은 시드면 같음)
export function describeDefect(K, code, extra = {}) {
  const r = DEFECT_RULES[code] ?? {};
  const zone = extra.zone ?? (r.zones ? r.zones[Math.floor(K.rand('defect') * r.zones.length)] : r.zone ?? null);
  let measure = extra.measure ?? null;
  if (measure == null && r.measure) measure = r.measure.from === 'points' ? extra.points ?? 1 : +(r.measure.min + (r.measure.max - r.measure.min) * K.rand('defect')).toFixed(2);
  return { zone, measure, unit: r.measure?.unit ?? null, sev: extra.sev ?? severityOf(code, measure) };
}
export const defectText = (d) => `${d.code} ${DEFECT_RULES[d.code]?.label ?? ''}${d.zone ? ` · ${d.zone}` : ''}${d.measure != null ? ` · ${d.measure}${d.unit ?? ''}` : ''} · ${SEV_KO[d.sev] ?? d.sev}`;

const stageIdx = (s) => { const i = STAGE_ORDER.indexOf(s); return i < 0 ? STAGE_ORDER.length : i; };
const accessible = (p, rec) => !rec.accessibleBefore || stageIdx(p.stage) < stageIdx(rec.accessibleBefore);
const zoneOk = (d, rec) => !rec.zones || rec.zones.includes(d.zone);
const toolsOf = (cellId) => new Set(equipOf(cellId).robots.flatMap((r) => r.tools ?? [r.tool]));
const hasTools = (cellId, rec) => { const T = toolsOf(cellId); return rec.tools.every((t) => T.has(t)); };
const findRecipe = (p, cellId, d, mode) => recipesOf(cellId, d.code, mode).find((r) => r.sev.includes(d.sev) && zoneOk(d, r) && accessible(p, r) && hasTools(cellId, r)) ?? null;

// 원공정 복귀 조건 R1~R6 (docs/11 3.4) — 모두 충족해야 허용. 이유를 문장으로 돌려준다
export function canReturn(m, p, cellId, defects, { ignoreSev = false } = {}) {
  const Q = m.cfg.quality, c = m.cells[cellId], fails = [];
  for (const d of defects) {
    const recs = recipesOf(cellId, d.code, 'return').filter((r) => (ignoreSev || r.sev.includes(d.sev)) && zoneOk(d, r));
    if (!recs.length) { fails.push(`R1 ${cellId}에 ${d.code}${d.zone ? `(${d.zone})` : ''} ${SEV_KO[d.sev]} 재작업 레시피 없음`); continue; }
    if (!recs.some((r) => hasTools(cellId, r))) fails.push(`R2 ${cellId} 로봇에 필요한 툴 없음 (${recs[0].tools.join('·')})`);
    if (!recs.some((r) => accessible(p, r))) fails.push(`R3 ${d.code} 작업 부위 접근 불가 — 제품이 ${p.stage} 단계 (${recs[0].accessibleBefore} 전까지만 가능)`);
  }
  if (!shortestPath(network(m.cfg.parallel ?? {}), 'C07', cellId)) fails.push(`R4 C07 → ${cellId} 경로 없음`);
  if (!c || c.role !== 'process' || c.fault || c.stopped || c.maint || c.warn) fails.push(`R5 ${cellId} 안전 조건 불충족 (${c?.fault ? '고장' : c?.maint ? '정비 중' : c?.stopped ? '정지' : c?.warn ? '경고' : '생산 셀 아님'})`);
  const util = c ? ((c.acc.BUSY ?? 0) + (c.state === 'BUSY' ? m.now - c.since : 0)) / Math.max(1, m.now) : 0;
  if (util > Q.returnUtilMax) fails.push(`R6 ${cellId} 가동률 ${Math.round(util * 100)}% > ${Math.round(Q.returnUtilMax * 100)}% (병목 보호)`);
  if ((p.returns?.[cellId] ?? 0) >= Q.maxReturnPerCell) fails.push(`R6 ${cellId} 복귀 한도 ${Q.maxReturnPerCell}회 도달`);
  return { ok: !fails.length, fails };
}

// 판단 기준 기록 (v4 3절 7항목) — 대시보드·채팅이 그대로 보여 준다
function criteria(m, p, defects, extra = {}) {
  return {
    defects: defects.map(defectText), stage: p.stage, accessible: extra.accessible ?? '-', recipe: extra.recipe ?? '-', capability: extra.capability ?? '-',
    limits: `재작업 ${p.reworkCount}/${m.cfg.quality.maxRework}회`, result: extra.result ?? '-',
  };
}

// C07 최종 판단 — open: 찾았고 아직 안 고친 결함
export function decideFinal(m, p, open) {
  const Q = m.cfg.quality, codes = open.map((d) => d.code).join('·');
  const hold = (reason, crit) => ({ kind: Q.onLimit === 'SCRAP' && crit?.limit ? 'SCRAP' : 'HOLD', to: null, reason, criteria: criteria(m, p, open, crit), options: holdOptions(m, p, open) });
  const crit = open.filter((d) => d.sev === 'critical' || DEFECT_RULES[d.code]?.c07Critical);
  if (crit.length) return { kind: 'SCRAP', to: 'QZ', reason: `치명 결함 ${crit.map((d) => d.code).join('·')} — 완성품 상태에서 재작업 불가 → 격리`, criteria: criteria(m, p, open, { result: '격리' }) };
  if (open.some((d) => d.code === 'U1')) return hold('판정 불가(U1) — 재스캔 뒤에도 판정되지 않음 → 수동 판정', { result: '판정 불가' });
  if (p.reworkCount >= Q.maxRework) return hold(`재작업 한도 ${Q.maxRework}회 도달 — 더 고치지 않음`, { result: '한도', limit: true });
  const again = open.filter((d) => (d.tries ?? 0) >= Q.maxSameDefect);
  if (again.length) return hold(`같은 결함(${again.map((d) => d.code).join('·')})을 재작업했지만 다시 NG — 반복 방지`, { result: '반복', limit: true });
  // 결함마다 가능한 목적지 (판단표 순서), 모든 결함을 한 번에 처리할 수 있는 곳만
  const why = [], per = open.map((d) => {
    const ok = [];
    for (const o of DEFECT_RULES[d.code]?.c07 ?? []) {
      if (!o.sev.includes(d.sev)) continue;
      const cell = o.at === 'C08' ? 'C08' : d.cell;
      if (cell === 'C08') { if (findRecipe(p, 'C08', d, 'rework')) ok.push('C08'); else why.push(`C08: ${d.code} ${SEV_KO[d.sev]} 레시피·툴 없음`); }
      else { const r = canReturn(m, p, cell, [d]); if (r.ok) ok.push(cell); else why.push(...r.fails); }
    }
    if (!(DEFECT_RULES[d.code]?.c07 ?? []).some((o) => o.sev.includes(d.sev))) why.push(`${d.code} ${SEV_KO[d.sev]}: 판단표에 처리 경로 없음`);
    return ok;
  });
  const common = per[0].filter((x) => per.every((l) => l.includes(x)));
  if (!common.length) return hold(`처리 가능한 곳 없음 (${codes}) — ${[...new Set(why)].join(' / ') || '여러 셀에 걸친 결함'}`, { accessible: '불가', result: '판단 불가' });
  const dest = common.includes('C08') ? 'C08' : common[0];
  const c = { accessible: '가능', recipe: dest === 'C08' ? 'C08 재작업 레시피' : `${dest} 복귀 레시피`, capability: dest, result: 'NG → 재작업' };
  if (dest === 'C08') return { kind: 'C08', to: 'C08', reason: `${codes} → C08에서 보수 가능 (경미·노출 부위)`, criteria: criteria(m, p, open, c) };
  return { kind: 'RETURN', to: dest, reason: `${codes} → C08 불가, ${dest} 원공정 복귀 조건 R1~R6 충족`, criteria: criteria(m, p, open, c) };
}

// HOLD 제품의 수동 판정 선택지 (운영자가 고름) — 추천은 판정 불가면 재검사, 그 밖은 격리(안전 쪽)
export function holdOptions(m, p, open) {
  const opts = [];
  if (open.some((d) => d.code === 'U1')) opts.push({ kind: 'RECHECK', to: 'C07', label: 'C07 재검사', ok: true });
  const c08 = open.filter((d) => d.code !== 'U1').every((d) => recipesOf('C08', d.code, 'rework').length);
  if (open.some((d) => d.code !== 'U1')) opts.push({ kind: 'C08', to: 'C08', label: 'C08 재작업 (운영자 판단으로 심각도 무시)', ok: c08, why: c08 ? '' : 'C08 레시피 없는 결함 포함' });
  for (const cell of [...new Set(open.map((d) => d.cell).filter((c) => m.cells[c]?.role === 'process'))]) {
    const r = canReturn(m, p, cell, open.filter((d) => d.cell === cell), { ignoreSev: true });
    if (open.every((d) => d.cell === cell)) opts.push({ kind: 'RETURN', to: cell, label: `${cell} 원공정 복귀`, ok: r.ok, why: r.fails.join(' / ') });
  }
  opts.push({ kind: 'SCRAP', to: 'QZ', label: '격리 (QZ 하역)', ok: true }, { kind: 'ACCEPT', to: 'C09', label: '조건부 합격 (특채 — 출하)', ok: true });
  const rec = opts.find((o) => o.kind === 'RECHECK') ?? opts.find((o) => o.kind === 'SCRAP');
  return opts.map((o) => ({ ...o, recommended: o === rec }));
}

export function createQde(K) {
  const m = K.m, Q = () => m.cfg.quality;
  const S = (k) => { m.stats.qde[k] = (m.stats.qde[k] ?? 0) + 1; };
  const T = (key) => m.cfg.time[key];
  const setCheck = (cell, p, state, defects = []) => { cell.check = { state, wo: p.woId, defects: defects.map((d) => d.code), t: m.now }; K.log('CELL_CHECK', { cell: cell.id, wo: p.woId, state, defects: defects.map((d) => d.code) }); };
  const insert = (cell, steps) => cell.op.steps.splice(cell.op.idx + 1, 0, ...steps.map((s) => ({ effect: null, hold: true, ...s, ms: Math.max(1, Math.round(s.sec * 1000)) })));

  // 판단 기록 + OCS 제출 (OK는 이동 변화가 없어 바로 확정)
  function submit(p, dec, at) {
    const rec = { t: m.now, wo: p.woId, at, kind: dec.kind, to: dec.to ?? null, reason: dec.reason, criteria: dec.criteria, options: dec.options ?? null, defects: dec.criteria?.defects ?? [] };
    p.qde = rec; (p.qdeHist ??= []).push({ t: m.now, at, kind: dec.kind, to: dec.to ?? null });
    m.qdeLog.push(rec); if (m.qdeLog.length > 300) m.qdeLog.shift();
    S(dec.kind);
    K.log('QDE_DECISION', { wo: p.woId, at, kind: dec.kind, to: dec.to ?? null, reason: dec.reason });
    if (dec.kind === 'OK') { p.qc = 'ok'; return; }
    p.qc = 'pending';
    const [r] = K.ocs.submit({ code: 'QDE_ROUTE', target: p.woId, arg: dec.to && dec.kind !== 'SCRAP' && dec.kind !== 'HOLD' ? `${dec.kind}:${dec.to}` : dec.kind }, 'qde');
    if (r.state === 'REJECTED') { K.log('QDE_ROUTE_REJECTED', { wo: p.woId, why: r.why }); applyDisposition(p, 'HOLD', null, 'qde(게이트 거절 → 보류)'); }
  }

  // ── 셀 안 확인 (효과 'check') ──
  function cellCheck(cell, p) {
    const codes = CHECK_CODES[cell.base ?? cell.id] ?? [];
    const cand = p.defects.filter((d) => !d.fixed && !d.detected && !d.escape && codes.includes(d.code));
    const found = cand.filter((d) => d.forceDetect || K.rand('inspect') < (Q().checkDetect[cell.base ?? cell.id] ?? 0));
    m.stats.inCell.checks++;
    for (const d of found) { d.detected = true; d.detectedAt = cell.id; }
    if (!found.length) return setCheck(cell, p, 'OK');
    m.stats.inCell.found += found.length;
    const acts = found.map((d) => {
      let act = DEFECT_RULES[d.code]?.inCell?.[d.sev] ?? 'NOFIX';
      const rec = act === 'FIX' ? findRecipe(p, cell.base ?? cell.id, d, 'inCell') : null;
      if (act === 'FIX' && (!rec || (d.fixes ?? 0) >= Q().maxFixInCell)) act = 'NOFIX';
      return { d, act, rec };
    });
    const crit = acts.filter((a) => a.act === 'SCRAP'), up = acts.filter((a) => a.act === 'HOLD');
    if (crit.length || up.length) {   // 상위 판단 요청 → 격리(치명) 또는 보류(판단 불가)
      setCheck(cell, p, 'HOLD', found); m.stats.inCell.hold++;
      const all = found;
      return submit(p, crit.length
        ? { kind: 'SCRAP', to: 'QZ', reason: `${cell.id} 셀 안 확인: 치명 결함 ${crit.map((a) => a.d.code).join('·')} → 격리`, criteria: criteria(m, p, all, { result: '셀 안 HOLD → 격리' }) }
        : { kind: 'HOLD', to: null, reason: `${cell.id} 셀 안 확인: ${up.map((a) => defectText(a.d)).join(', ')} — 현장 보정 불가·판단 필요`, criteria: criteria(m, p, all, { result: '셀 안 HOLD' }), options: holdOptions(m, p, all) }, cell.id);
    }
    const fix = acts.filter((a) => a.act === 'FIX');
    if (!fix.length) return setCheck(cell, p, 'NOFIX', found);   // 표시 달고 다음 셀 → C07에서 판단
    setCheck(cell, p, 'FIX', fix.map((a) => a.d));
    insert(cell, [
      ...fix.map((a) => ({ id: `${cell.id}-FIX-${a.d.code}`, name: `현장 보정 — ${a.rec.label} (${a.d.code})`, sec: T(a.rec.time), effect: `fix:${a.d.code}`, hold: false })),   // 로봇 보정 동작 (operations/motion-plan)
      { id: `${cell.id}-RCHK`, name: '보정 결과 재확인', sec: T('check.recheck'), effect: 'recheck' },
    ]);
  }
  function fix(cell, p, code) {
    for (const d of p.defects) if (d.code === code && d.detected && !d.fixed) {
      d.fixes = (d.fixes ?? 0) + 1;
      if (!d.persistent && K.rand('rework') < Q().fixSuccess) { d.fixed = true; m.stats.inCell.fixed++; }
    }
  }
  function recheck(cell, p) {
    const left = p.defects.filter((d) => d.detectedAt === cell.id && !d.fixed);
    setCheck(cell, p, left.length ? 'NOFIX' : 'OK', left);
  }

  // ── C07 최종 검사 (효과 'inspect') ──
  function inspect(cell, p) {
    const cfg = m.cfg;
    p.stage = 'INSPECTED';
    // 판정 불가(U1): 측정 실패 — 재스캔(같은 셀 안) 뒤에도 안 되면 HOLD
    let u = p.defects.find((d) => d.code === 'U1' && !d.fixed);
    if (!u && !p.reworkCount && K.rand('inspect') < (cfg.defects.U1?.p ?? 0)) { u = { code: 'U1', cell: 'C07', sev: 'minor', zone: 'unknown', detected: true, fixed: false, persistent: false }; p.defects.push(u); }
    if (u) {
      u.detected = true;
      if ((p.rescans ?? 0) < Q().rescanMax) {
        p.rescans = (p.rescans ?? 0) + 1; if (!u.persistent) u.fixed = true;
        K.log('INSPECT_RESCAN', { wo: p.woId, n: p.rescans });
        insert(cell, [{ id: 'C07-2', name: '재스캔 (판정 불가 U1)', sec: T('C07.rescan'), hold: false }, { id: 'C07-3', name: '판정 표시', sec: T('C07.judge'), effect: 'inspect', hold: false }]);
        return;
      }
    }
    for (const d of p.defects) if (!d.fixed && !d.detected && d.code !== 'U1' && K.rand('inspect') < cfg.inspection.detect) { d.detected = true; d.detectedAt = 'C07'; }
    const open = p.defects.filter((d) => d.detected && !d.fixed && !d.accepted);
    if (!open.length) { p.qc = 'ok'; K.log('INSPECT_RESULT', { wo: p.woId, qc: 'ok', defects: [], rework: p.reworkCount }); return; }
    m.stats.ng++;
    const dec = decideFinal(m, p, open);
    K.log('INSPECT_RESULT', { wo: p.woId, qc: 'ng', kind: dec.kind, defects: open.map((d) => d.code), rework: p.reworkCount });
    submit(p, dec, 'C07');
  }

  // ── 처분 확정 (OCS QDE_ROUTE · QDE_DISPOSITION 실행 시 커널이 부름) ──
  function applyDisposition(p, kind, to, by) {
    const was = p.qc;
    p.disposition = { kind, to: to ?? (kind === 'C08' ? 'C08' : kind === 'SCRAP' ? 'QZ' : kind === 'ACCEPT' ? 'C09' : kind === 'RECHECK' ? 'C07' : null), t: m.now, by };
    p.qc = KIND_QC[kind];
    if (kind === 'HOLD') { p.holdSince = m.now; K.after(Math.round(Q().holdAlarmMin * 60000), 'HOLD_ALARM', { wo: p.woId, since: m.now }, 6); }
    else if (was === 'hold') { for (const a of m.alarms) if (a.wo === p.woId && !a.closed) { a.closed = true; a.tClosed = m.now; } p.holdSince = null; }
    if (kind === 'ACCEPT') { for (const d of p.defects) if (d.detected && !d.fixed) d.accepted = true; m.stats.accepted++; }
    if (kind === 'RECHECK') { for (const d of p.defects) if (d.code === 'U1') d.fixed = true; p.rescans = 0; }
    if (kind === 'RETURN') (p.returns ??= {})[p.disposition.to] = (p.returns[p.disposition.to] ?? 0) + 1;
    K.log('QDE_DISPOSITION', { wo: p.woId, kind, to: p.disposition.to, by });
    const amr = Object.values(m.amrs).find((a) => a.productId === p.id);
    if (amr && !(m.cells[amr.at]?.op)) K.fleet.tryDepart(amr.id);
    return { ok: true };
  }
  function onHoldAlarm(_K, { wo, since }) {
    const p = Object.values(m.products).find((x) => x.woId === wo);
    if (!p || p.qc !== 'hold' || p.holdSince !== since) return;
    const a = { t: m.now, wo, since, at: p.at, kind: 'HOLD_TIMEOUT', text: `${wo} 수동 판정 ${Q().holdAlarmMin}분 무응답 — HOLD 유지 (자동 처분 없음)`, closed: false };
    m.alarms.push(a); m.stats.holdAlarms++;
    K.log('HOLD_ALARM', { wo, min: Q().holdAlarmMin, at: p.at });
  }

  return { cellCheck, fix, recheck, inspect, applyDisposition, submit, handlers: { HOLD_ALARM: onHoldAlarm } };
}
