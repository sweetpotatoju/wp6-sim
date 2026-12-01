// 운영 대화 (채팅) — 규칙 기반 한국어 질의응답. DOM 없음 (화면 ui/dashboard.js · 테스트 tests/chat.mjs 공용).
// 질문은 모델을 읽기만 하고, 명령은 확인 카드 → 운영자 확인 → OCS 게이트(sim.ocs.submit, 출처 'chat')로만 실행한다.
// 도구 함수(TOOLS)로 나눠 두어, 추후 LLM(Claude)을 붙일 때 같은 함수를 도구로 쓴다 (지금은 규칙으로 고름 — AI 추론 아님).
import { createSim } from '../kernel/index.js';
import { CMD_LABEL, upstreamOf } from '../ocs/gate.js';
import { currentLot } from '../kernel/lots.js';
import { KIND_KO, defectText } from '../quality/qde.js';
import { baseOf } from '../config/parallel.js';

const NAME = { C01: '공급·키팅', C02: '안착·보정', C03: '가접·본용접', C04: '실링', C05: '해밍', C06: '정밀 장착', C07: '검사', C08: '재작업', C09: '양품·출하', C10: '대기·충전', JCS: '변형지그 교체' };
// 병렬 2호기(What-if C03B)는 공정 이름 + 호기
const nameOf = (id) => NAME[id] ?? (NAME[baseOf(id)] ? `${NAME[baseOf(id)]} ${String(id).slice(3)}호기` : '');
const ST = { IDLE: '대기', BUSY: '작업 중', DONE: '배출 대기', BLOCKED: '막힘', FAULT: '설비 이상', STOPPED: '정지 중', MAINT: '정비 중', WAIT_MAT: '자재·랙 대기' };
const PN = { HOOD: '후드', DOOR: '도어' };
const pct = (v) => `${Math.round(v * 100)}%`;
const sec = (ms) => `${Math.max(0, Math.round(ms / 1000))}초`;

export const EXAMPLES = ['지금 상황 어때?', '병목 어디야?', 'C03 상태', 'C02 왜 멈췄어?', 'AMR-05 어디 있어?', '품질은?', '보류 목록', 'C03 75%로 돌리면?', 'C04 정비해', '도어 먼저 투입해', '승인'];
const WO_RE = /WO-?0*(\d{1,4})/i;
const woOf = (t) => { const m = t.match(WO_RE); return m ? `WO-${m[1].padStart(4, '0')}` : null; };

// ── 도구 함수: 모델 읽기 (상태 변경 없음) ─────────────────────────────
export const TOOLS = {
  overview(sim) {
    const k = sim.kpi(), m = sim.model, cs = Object.entries(k.cells);
    const W = m.cfg.faults.warnTypes, bad = cs.filter(([id, c]) => ['FAULT', 'STOPPED', 'MAINT'].includes(c.state) || (m.cells[id].warn && !W[m.cells[id].warn.code]?.silent)).map(([id, c]) => `${id} ${m.cells[id].warn && !['FAULT', 'STOPPED', 'MAINT'].includes(c.state) ? (W[m.cells[id].warn.code]?.label ?? '경고') : ST[c.state]}`);
    const lot = currentLot(m);
    return `출하 ${k.shipped}대 (후드 ${k.shippedBy.HOOD ?? 0} · 도어 ${k.shippedBy.DOOR ?? 0}) · UPH ${k.simH > 0.05 ? k.uph.toFixed(1) : '-'} · 진행 중 ${k.wip}대 · NG ${k.ng}${k.basis.estimate ? ` (${k.basis.label})` : ''}\n`
      + `셀: 작업 ${cs.filter(([, c]) => c.state === 'BUSY').length} · 막힘 ${cs.filter(([, c]) => c.state === 'BLOCKED').length}${bad.length ? ` · ⚠ ${bad.join(', ')}` : ' · 이상 없음'}\n`
      + `다음 투입: ${lot ? `${lot.id} ${PN[lot.type]} (${lot.done}/${lot.qty})` : '없음'} · 대기 중인 Agent 제안 ${m.agent.proposals.filter((p) => p.status === 'PENDING').length}건`;
  },
  // 병목 4유형 (kernel/bottleneck.js) — 시뮬레이션 0시부터 지금까지의 시간 분해로 판정. 수치는 모두 계산된 실행값
  bottleneck(sim) {
    const f = sim.flow(), b = f.bottleneck, p = b.primary, top = b.ranking[0];
    if (!top) return { text: '아직 처리한 셀이 없어 병목을 판단할 수 없어요.', focus: null };
    const id = p.cell ?? top.id;
    const head = p.cell && !p.weak ? `병목은 ${id} ${nameOf(id)} — ${p.label}.` : `병목은 ${id} ${nameOf(id)} (가장 바쁜 셀, 포화 아님 · 자체 점유 ${pct(top.self)}). 주 제약: ${p.label}.`;
    const lines = [head, p.text, ...b.findings.slice(0, 3).map((x) => `· [${x.label}] ${x.text}`)];
    lines.push(`(시뮬레이션 0시부터 ${Math.round(f.windowH * 60)}분 기준${f.windowH < 1 ? ' — 초반이라 값이 흔들릴 수 있음' : ''} · 공정시간 ${sim.kpi().basis.label})`);
    return { text: lines.join('\n'), focus: id };
  },
  cell(sim, id) {
    const m = sim.model, c = m.cells[id];
    if (id === 'JCS') return { text: `JCS 변형지그 교체: ${m.jcs.swap ? `${m.jcs.swap.amr} ${m.jcs.swap.from} → ${m.jcs.swap.to} 교체 중` : '대기'} · 교체 ${m.stats.swaps}회`, focus: id };
    if (c.role !== 'process') return { text: `${id} ${nameOf(id)}: 충전 중 AMR ${Object.values(m.amrs).filter((a) => a.charging).length}대 · 대기 ${Object.values(m.amrs).filter((a) => a.state === 'IDLE').length}대`, focus: id };
    const k = sim.kpi().cells[id], op = c.op, s = op && op.idx >= 0 ? op.steps[op.idx] : null, amr = c.slot && m.amrs[c.slot];
    let t = `${id} ${nameOf(id)}: ${ST[c.state] ?? c.state}${amr?.woId ? ` · ${PN[m.wos[amr.woId].type]} ${amr.woId}` : ''}`;
    if (s) t += `\n지금 단계: ${s.name} (남은 ${sec(op.remaining ?? op.stepT1 - m.now)}, ${op.idx + 1}/${op.steps.length})`;
    t += `\n처리 ${c.processed}대 · 가동률 ${pct(k.util)} · 막힘 ${pct(k.blocked)}`;
    if (c.warn) t += `\n⚠ 경고: ${m.cfg.faults.warnTypes[c.warn.code]?.label ?? c.warn.code}`;
    return { text: t + (['STOPPED', 'FAULT', 'MAINT', 'BLOCKED', 'IDLE', 'WAIT_MAT'].includes(c.state) || s?.minor ? `\n${TOOLS.why(sim, id).text}` : ''), focus: id };
  },
  why(sim, id) {   // 셀이 왜 그 상태인지 — 상태·명령 기록·이벤트 로그·하류 셀 상태에서
    const m = sim.model, c = m.cells[id], s = c.op && c.op.idx >= 0 ? c.op.steps[c.op.idx] : null;
    const lastCmd = [...m.ocs.cmds].reverse().find((x) => x.cmd.target === id && x.state === 'DONE');
    const by = lastCmd ? ` (${lastCmd.id} ${lastCmd.label} · ${lastCmd.source === 'agent' ? `Agent ${lastCmd.proposalId}` : lastCmd.source === 'chat' ? '대화 명령' : lastCmd.source === 'manual' ? '운영자' : lastCmd.source})` : '';
    let t;
    if (c.fault) t = `설비 고장 ${c.fault.code} — ${sec(m.now - c.fault.since)} 전 발생. 수리 뒤에도 재개 명령이 있어야 다시 돕니다.`;
    else if (c.maint) t = `정비 중 — ${sec(c.maint.until - m.now)} 뒤 끝남${by}.`;
    else if (c.stopped) t = `정지 명령으로 멈춰 있습니다${by}.${c.awaitResume ? ' 정비가 끝나 재개를 기다리는 중 — "C' + id.slice(1) + ' 재개해"라고 하시면 됩니다.' : ''}`;
    else if (c.state === 'WAIT_MAT') t = id === m.cfg.material.supply.cell ? `부품 카트가 비어(재고 ${m.material.supply.stock}세트) 지게차 보충을 기다립니다${m.material.supply.trip ? ` — ${sec(m.material.supply.trip.t0 + m.material.supply.trip.ms - m.now)} 뒤 도착` : ''}.` : `출하 랙 2개가 모두 차서 지게차 반출을 기다립니다${m.material.ship.trip ? ` — ${sec(m.material.ship.trip.t0 + m.material.ship.trip.ms - m.now)} 뒤 빈 랙 도착` : ''}.`;
    else if (s?.minor) t = `${s.name} — 순간 정지(초코정)입니다. ${sec(c.op.stepT1 - m.now)} 뒤 작업을 이어 갑니다.`;
    else if (c.state === 'BLOCKED' || c.state === 'DONE') {
      const amr = c.slot && m.amrs[c.slot], next = amr?.to ?? null, dn = Object.values(m.cells).find((x) => upstreamOf(x.id) === id);
      t = c.holdOut ? `배출 보류 명령이 걸려 있어 제품을 내보내지 않습니다${by}.` : `작업은 끝났고 다음 셀이 비기를 기다립니다${dn ? ` — ${dn.id} ${ST[dn.state] ?? dn.state}` : ''}${next ? ` (목적지 ${next})` : ''}.`;
    } else if (c.state === 'IDLE') {
      const up = upstreamOf(id), u = up && m.cells[up];
      t = `제품을 실은 AMR을 기다리는 중입니다${u ? ` — 앞 셀 ${up} ${ST[u.state] ?? u.state}` : ''}${c.reservedBy ? ` · ${c.reservedBy} 진입 중${m.amrs[c.reservedBy].halt ? ' (그런데 AMR이 정지함)' : ''}` : ''}.`;
    } else t = `정지하지 않고 작업 중입니다${s ? ` (${s.name})` : ''}.`;
    const W = c.warn && m.cfg.faults.warnTypes[c.warn.code], P = m.agent.proposals.find((p) => p.status === 'PENDING' && p.cell === id);
    if (W && !W.silent) t += `
⚠ 다만 ${W.label} 경고가 ${sec(m.now - c.warn.since)} 전부터 있습니다${W.escalate ? ` — 방치하면 ${m.cfg.faults.warnEscalateS}초 뒤 고장으로 전이` : ''}.`;
    if (P) t += `
Agent 제안 ${P.id}: ${P.options.find((o) => o.key === P.recommended).label} — "승인"이라고 하시면 실행합니다.`;
    return { text: `${id}: ${t}`, focus: id };
  },
  amr(sim, id) {
    const m = sim.model, a = m.amrs[id];
    if (!a) return { text: `${id}는 없습니다 (AMR-01 ~ AMR-${String(Object.keys(m.amrs).length).padStart(2, '0')}).` };
    const HC = m.cfg.amrOps.haltCodes;
    return {
      text: `${id}: ${a.halt ? `⛔ 정지 (${HC[a.halt.code]?.label ?? a.halt.code}, ${sec(a.halt.until - m.now)} 뒤 복구)` : a.state} · 위치 ${a.halt?.at ?? a.at}${a.to && !a.halt ? ` → ${a.to}` : ''}`
        + `\n${a.woId ? `${PN[m.wos[a.woId].type]} ${a.woId} 운반 중` : '빈 차'} · 배터리 ${Math.round(sim.socNow?.(a) ?? a.soc)}%${a.charging ? ' (충전 중)' : ''}${a.excluded ? ` · 운행 제외 (${a.excluded.reason})` : ''}`,
      focus: id,
    };
  },
  fleet(sim) {
    const m = sim.model, A = Object.values(m.amrs), k = sim.kpi().amr;
    const odd = A.filter((a) => a.halt || a.excluded).map((a) => `${a.id} ${a.halt ? '정지' : '운행 제외'}`);
    return `AMR ${A.length}대: 이동 ${k.moving} · 셀 안 ${k.inCell} · 대기 ${k.idle} · 막힘 ${k.blocked} · 충전 ${k.charging} · 평균 배터리 ${Math.round(k.avgSoc)}%${odd.length ? `\n⚠ ${odd.join(', ')}` : ''}`;
  },
  quality(sim) {
    const m = sim.model, cnt = {};
    for (const p of Object.values(m.products)) for (const d of p.defects) if (d.detected) cnt[d.code] = (cnt[d.code] ?? 0) + 1;
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    const insp = m.log.filter((e) => e.type === 'INSPECT_RESULT' && !e.rework).slice(-8), ng = insp.filter((e) => e.qc !== 'ok').length;
    return `검사 NG ${m.stats.ng} · 재작업 ${m.stats.reworks} · 격리 ${m.stats.scrapped}\n최근 첫 검사 ${insp.length}대 중 NG ${ng}대${top ? ` · 가장 많은 결함 ${top[0]} ${m.cfg.defects[top[0]].label} (${top[1]}건, 원인 셀 ${m.cfg.defects[top[0]].cell})` : ''}`;
  },
  proposals(sim) {
    const ps = sim.model.agent.proposals.filter((p) => p.status === 'PENDING');
    if (!ps.length) return '대기 중인 Agent 제안이 없습니다.';
    return ps.map((p) => `${p.id} ${p.title} — 추천: ${p.options.find((o) => o.key === p.recommended).label}`).join('\n') + '\n"승인" 또는 "거부"라고 하시면 됩니다.';
  },
  // 작업지시(제품) 상태와 품질 판단 근거 (P13)
  wo(sim, wo) {
    const m = sim.model, p = Object.values(m.products).find((x) => x.woId === wo);
    if (!p) return { text: `${wo}는 아직 투입되지 않았습니다.` };
    const amr = Object.values(m.amrs).find((a) => a.productId === p.id), open = p.defects.filter((d) => d.detected && !d.fixed);
    let t = `${wo} ${PN[p.type]} · ${p.stage} · 위치 ${p.at}${amr ? ` (${amr.id})` : ''}${p.reworkCount ? ` · 재작업 ${p.reworkCount}회` : ''}`;
    if (open.length) t += `\n결함: ${open.map(defectText).join(' · ')}`;
    if (p.qde) t += `\n품질 판단(${p.qde.at}): ${KIND_KO[p.qde.kind]}${p.qde.to && p.qde.kind === 'RETURN' ? ` ${p.qde.to}` : ''} — ${p.qde.reason}`;
    if (p.qc === 'hold') {
      t += `\n⏸ 보류 ${Math.round((m.now - (p.holdSince ?? m.now)) / 60000)}분 — 수동 판정을 기다립니다 (자동 처분 없음).`;
      const o = (p.qde?.options ?? []).filter((x) => x.ok);
      if (o.length) t += `\n선택지: ${o.map((x) => `${x.label}${x.recommended ? ' ★' : ''}`).join(' · ')} — 예: "${wo} 격리해"`;
    }
    return { text: t, focus: amr?.id ?? null };
  },
  holds(sim) {
    const m = sim.model, hs = Object.values(m.products).filter((p) => p.qc === 'hold');
    if (!hs.length) return '보류(HOLD) 중인 제품이 없습니다.';
    return `보류 ${hs.length}건 (QH ${Object.values(m.qh).filter((s) => s.amr).length}/${Object.keys(m.qh).length}칸):\n${hs.map((p) => `· ${p.woId} ${Math.round((m.now - (p.holdSince ?? m.now)) / 60000)}분 — ${p.qde?.reason ?? ''}`).join('\n')}${m.alarms.some((a) => !a.closed) ? `\n⚠ ${m.cfg.quality.holdAlarmMin}분 무응답 경보 ${m.alarms.filter((a) => !a.closed).length}건` : ''}`;
  },
  lots(sim) {
    return sim.model.lots.map((l) => `${l.id} ${PN[l.type]} ${l.done}/${l.qty} ${l.state === 'DONE' ? '완료' : l.state === 'RUN' ? '생산중' : '대기'}`).join(' · ');
  },
  // 예측: 지금 상태를 복제해 명령을 넣은 경우와 안 넣은 경우를 15분 앞까지 비교 (Agent 끔)
  whatIf(sim, cmds, min = 15) {
    const run = (withCmd) => {
      const snap = sim.snapshot(); snap.agent.disabled = true;
      const s = createSim({ snapshot: snap }), b = { ...snap.stats };
      if (withCmd) for (const c of cmds) s.command({ ...c, source: 'twin' });
      s.advanceTo(snap.now + min * 60000);
      return { shipped: s.model.stats.shipped - b.shipped, ng: s.model.stats.ng - b.ng, faults: s.model.stats.faults - b.faults };
    };
    const a = run(false), b = run(true);
    return { base: a, with: b, min };
  },
};

// ── 문장 해석 ─────────────────────────────
const CELL_RE = /\b(C\s?0?([1-9]|10)|JCS)\b/i, AMR_RE = /AMR[-\s]?0?(\d{1,2})/i, PCT_RE = /(\d{2,3})\s*%/;
const has = (t, ...ws) => ws.some((w) => t.includes(w));
function cellOf(t) { const m = t.match(CELL_RE); if (!m) return null; return m[1].toUpperCase() === 'JCS' ? 'JCS' : `C${String(m[2]).padStart(2, '0')}`; }
function amrOf(t) { const m = t.match(AMR_RE); return m ? `AMR-${m[1].padStart(2, '0')}` : null; }

// 명령 문장 → OCS 명령 목록 (없으면 null)
export function parseCommand(sim, t) {
  const cell = cellOf(t), amr = amrOf(t), m = sim.model, wo = woOf(t);
  if (wo) {   // 품질 보류 수동 판정 (OCS QDE_DISPOSITION, P13)
    if (has(t, '격리', '폐기', '스크랩')) return [{ code: 'QDE_DISPOSITION', target: wo, arg: 'SCRAP' }];
    if (has(t, '특채', '조건부', '합격')) return [{ code: 'QDE_DISPOSITION', target: wo, arg: 'ACCEPT' }];
    if (has(t, '재검사', '다시 검사')) return [{ code: 'QDE_DISPOSITION', target: wo, arg: 'RECHECK' }];
    if (has(t, '복귀') && cell) return [{ code: 'QDE_DISPOSITION', target: wo, arg: `RETURN:${cell}` }];
    if (has(t, 'C08', '재작업')) return [{ code: 'QDE_DISPOSITION', target: wo, arg: 'C08' }];
    return null;
  }
  if (amr && has(t, '제외', '빼', '점검')) return [{ code: 'AMR_EXCLUDE', target: amr, arg: has(t, '충전') ? 'charge' : has(t, '점검') ? 'inspect' : 'manual' }];
  if (amr && has(t, '복귀', '투입', '넣어')) return [{ code: 'AMR_INCLUDE', target: amr }];
  if (has(t, '우선', '먼저') && (has(t, '도어', '후드', 'LOT'))) {
    const want = has(t, '도어') ? 'DOOR' : has(t, '후드') ? 'HOOD' : null, id = t.match(/LOT-?\d+/i)?.[0].toUpperCase();
    const lot = m.lots.find((l) => (id ? l.id === id : l.type === want && l.released < l.qty && l !== currentLot(m)));
    return lot ? [{ code: 'LOT_REORDER', target: lot.id }] : [];
  }
  if (!cell || cell === 'JCS' || cell === 'C10') return null;
  if (has(t, '배출 재개', '보류 해제', '보류 풀')) return [{ code: 'FEED_RESUME', target: cell }];
  if (has(t, '보류')) return [{ code: 'FEED_HOLD', target: cell }];
  if (has(t, '정비', '점검', '클리닝', '청소')) {   // 정비는 정지 + 정비, 상류 배출 보류 (Agent R-EQ1 A안과 같은 묶음)
    const up = upstreamOf(cell);
    return m.cells[cell].stopped ? [{ code: 'MAINT', target: cell }] : [{ code: 'CELL_STOP', target: cell }, ...(up && up !== 'C01' ? [{ code: 'FEED_HOLD', target: up }] : []), { code: 'MAINT', target: cell }];
  }
  if (has(t, '재개', '다시 돌', '다시 시작', '풀어')) { const up = upstreamOf(cell); return [{ code: 'CELL_RESUME', target: cell }, ...(up && m.cells[up]?.holdOut ? [{ code: 'FEED_RESUME', target: up }] : [])]; }
  if (has(t, '정지', '멈춰', '세워', '스톱')) return [{ code: 'CELL_STOP', target: cell }];
  const p = t.match(PCT_RE);
  if (p || has(t, '감속', '속도')) return [{ code: 'CELL_SPEED', target: cell, arg: Math.min(1, (p ? +p[1] : 75) / 100) }];
  return null;
}
const describe = (cmds) => cmds.map((c) => `${CMD_LABEL[c.code] ?? c.code} ${c.target ?? ''}${c.code === 'CELL_SPEED' ? ` ${Math.round(c.arg * 100)}%` : c.code === 'QDE_DISPOSITION' ? ` → ${KIND_KO[c.arg.split(':')[0]]}${c.arg.includes(':') ? ` ${c.arg.split(':')[1]}` : ''}` : ''}`.trim()).join(' → ');

// 한 문장에 대한 답: { text, focus?, confirm?: { cmds, label }, proposal?: id }
export function reply(sim, input) {
  const t = String(input ?? '').trim(), m = sim.model;
  if (!t) return { text: '무엇이든 물어보세요.' };
  if (has(t, '도움', '도와', '뭘 할 수', '뭐 할 수', '사용법', 'help')) return { text: `이렇게 물어보세요:\n${EXAMPLES.map((e) => `· ${e}`).join('\n')}\n(규칙 기반 대화 — 정해진 표현을 알아듣습니다. 명령은 확인 뒤 OCS 게이트를 거쳐 실행)` };
  // Agent 제안 승인·거부
  if (/^(승인|실행 승인|ok|오케이|좋아|거부|거절|반려)/i.test(t) || /AG-\d+/i.test(t)) {
    const id = t.match(/AG-\d+/i)?.[0].toUpperCase(), ps = m.agent.proposals.filter((p) => p.status === 'PENDING');
    const p = id ? ps.find((x) => x.id === id) : ps[ps.length - 1];
    if (!p) return { text: '대기 중인 Agent 제안이 없습니다.' };
    return { text: `${p.id} ${p.title}\n추천: ${p.options.find((o) => o.key === p.recommended).label}`, proposal: p.id, decide: has(t, '거부', '거절', '반려') ? 'reject' : 'approve' };
  }
  const cell = cellOf(t), amr = amrOf(t), wo = woOf(t), ask = has(t, '?', '왜', '어디', '뭐', '무슨', '상태', '얼마', '몇', '어때', '알려', '보여', '하면', '목록');
  // 예측: "C03 75%로 돌리면?", "C04 정비하면?"
  if (has(t, '하면', '돌리면', '줄이면', '세우면', '바꾸면')) {
    const cmds = parseCommand(sim, t);
    if (cmds?.length) {
      const r = TOOLS.whatIf(sim, cmds);
      return { text: `예측 (지금 상태 복제 · ${r.min}분 앞 · Agent 끔)\n${describe(cmds)}\n· 그대로: 출하 ${r.base.shipped} · NG ${r.base.ng} · 고장 ${r.base.faults}\n· 실행하면: 출하 ${r.with.shipped} · NG ${r.with.ng} · 고장 ${r.with.faults}\n실행하려면 아래 버튼을 누르세요.`, focus: cell ?? amr, confirm: { cmds, label: describe(cmds) } };
    }
  }
  if (!ask) {   // 명령
    const cmds = parseCommand(sim, t);
    if (cmds && !cmds.length) return { text: '우선 투입할 로트를 찾지 못했습니다 (이미 투입 중이거나 끝난 로트).' };
    if (cmds) return { text: `이 명령을 OCS로 보낼까요?\n${describe(cmds)}${cmds.length > 1 ? '\n(묶음 명령 — 하나라도 게이트에서 거절되면 모두 취소)' : ''}`, focus: cell ?? amr, confirm: { cmds, label: describe(cmds) } };
  }
  if (wo) return TOOLS.wo(sim, wo);
  if (has(t, '보류', 'HOLD', '홀드', '판정 대기')) return { text: TOOLS.holds(sim) };
  if (cell && has(t, '왜', '이유', '원인')) return TOOLS.why(sim, cell);
  if (amr) return TOOLS.amr(sim, amr);
  if (cell) return TOOLS.cell(sim, cell);
  if (has(t, '병목', '느린', '제일 바쁜')) return TOOLS.bottleneck(sim);
  if (has(t, 'AMR', '차량', '운반', '배터리')) return { text: TOOLS.fleet(sim) };
  if (has(t, '품질', 'NG', '불량', '결함', '검사')) return { text: TOOLS.quality(sim) };
  if (has(t, '제안', 'Agent', '에이전트', '경보', '알람')) return { text: TOOLS.proposals(sim) };
  if (has(t, '로트', '생산지시', '계획', '남은')) return { text: TOOLS.lots(sim) };
  if (has(t, '상황', '현황', '요약', '어때', '출하', '생산', 'UPH', '전체')) return { text: TOOLS.overview(sim) };
  return { text: `잘 모르겠어요. 예: ${EXAMPLES.slice(0, 5).map((e) => `"${e}"`).join(', ')} — "도움말"이라고 하시면 전체 예시를 보여 드립니다.` };
}

// 확인 카드의 '실행' → OCS (출처 chat). 결과 문장
export function execute(sim, cmds) {
  const recs = sim.ocs.submit(cmds, 'chat');
  const bad = recs.find((r) => r.state === 'REJECTED');
  if (bad) return { ok: false, text: `OCS 게이트 거절: ${bad.why}${bad.alt ? `\n대안: ${bad.alt}` : ''}` };
  return { ok: true, text: `전송했습니다 — ${recs.map((r) => `${r.id} ${r.label} ${r.cmd.target ?? ''}`).join(', ')}. 실행상태 탭에서 진행을 볼 수 있습니다.` };
}
