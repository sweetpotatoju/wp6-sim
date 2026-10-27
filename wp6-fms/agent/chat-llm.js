// Claude 대화 연결 (C-12) — 도구 실행 루프. DOM 없음 (화면 ui/dashboard.js · 테스트 tests/chat-llm.mjs 공용).
// 브라우저 → POST /api/chat (server.mjs가 API 키를 가진 채 Claude에 중계) → tool_use면 여기서 도구를 실행해 결과를 돌려보내고 반복.
// 도구는 모델을 읽기만 한다. propose_command는 확인 카드만 만든다 (실행은 운영자 → OCS 게이트, agent/chat.js execute).
// 실패(서버 없음·키 없음·네트워크·거절)는 예외로 올려 보내고, 화면은 규칙 기반 reply()로 대신 답한다.
import { TOOLS } from './chat.js';
import { CMD_LABEL } from '../ocs/gate.js';
import { KIND_KO } from '../quality/qde.js';

const ID = (s) => String(s ?? '').trim().toUpperCase();
const cellId = (s) => { const m = ID(s).match(/^(?:C\s?0?([1-9]|10)|(JCS))$/); return m ? (m[2] ? 'JCS' : `C${m[1].padStart(2, '0')}`) : null; };
const amrId = (s) => { const m = ID(s).match(/^AMR[-\s]?0?(\d{1,2})$/); return m ? `AMR-${m[1].padStart(2, '0')}` : null; };
const woId = (s) => { const m = ID(s).match(/^WO-?0*(\d{1,4})$/); return m ? `WO-${m[1].padStart(4, '0')}` : null; };
const text = (r) => (typeof r === 'string' ? r : r.text);

// 도구 입력의 명령 → OCS 명령 (code·target 정리, 숫자 인자 변환). 잘못되면 { error }
export function toCmds(list) {
  if (!Array.isArray(list) || !list.length) return { error: '명령이 비어 있습니다.' };
  const out = [];
  for (const c of list) {
    if (!CMD_LABEL[c?.code] || c.code === 'QDE_ROUTE') return { error: `알 수 없는 명령 코드: ${c?.code}` };
    const cmd = { code: c.code, target: c.code === 'LOT_REORDER' ? ID(c.target) : (cellId(c.target) ?? amrId(c.target) ?? woId(c.target) ?? ID(c.target)) };
    const arg = String(c.arg ?? '').trim();
    if (c.code === 'CELL_SPEED') { const v = Number(arg.replace('%', '')); const r = v > 1 ? v / 100 : v; if (!(r > 0 && r <= 1)) return { error: `속도 비율이 올바르지 않습니다: ${arg}` }; cmd.arg = r; }
    else if (arg) cmd.arg = c.code === 'QDE_DISPOSITION' ? ID(arg) : arg;
    out.push(cmd);
  }
  return { cmds: out };
}
export const describeCmds = (cmds) => cmds.map((c) => `${CMD_LABEL[c.code] ?? c.code} ${c.target ?? ''}${c.code === 'CELL_SPEED' ? ` ${Math.round(c.arg * 100)}%` : c.code === 'QDE_DISPOSITION' ? ` → ${KIND_KO[String(c.arg).split(':')[0]] ?? c.arg}${String(c.arg).includes(':') ? ` ${String(c.arg).split(':')[1]}` : ''}` : ''}`.trim()).join(' → ');

// 도구 하나 실행 → { content (Claude에게 돌려줄 글), focus?, confirm?, isError? }
export function runTool(sim, name, input = {}) {
  const need = (v, what) => { if (!v) throw new Error(`${what} 형식이 올바르지 않습니다: ${JSON.stringify(input)}`); return v; };
  try {
    switch (name) {
      case 'get_overview': return { content: TOOLS.overview(sim) };
      case 'get_bottleneck': { const r = TOOLS.bottleneck(sim); return { content: r.text, focus: r.focus }; }
      case 'get_cell': { const r = TOOLS.cell(sim, need(cellId(input.cell), '셀')); return { content: r.text, focus: r.focus }; }
      case 'explain_cell': { const id = need(cellId(input.cell), '셀'); if (!sim.model.cells[id] || id === 'JCS') throw new Error(`${id}는 공정 셀이 아닙니다.`); const r = TOOLS.why(sim, id); return { content: r.text, focus: r.focus }; }
      case 'get_amr': { const r = TOOLS.amr(sim, need(amrId(input.amr), 'AMR')); return { content: r.text, focus: r.focus }; }
      case 'get_fleet': return { content: TOOLS.fleet(sim) };
      case 'get_quality': return { content: TOOLS.quality(sim) };
      case 'get_holds': return { content: TOOLS.holds(sim) };
      case 'get_wo': { const r = TOOLS.wo(sim, need(woId(input.wo), '작업지시')); return { content: r.text, focus: r.focus ?? undefined }; }
      case 'get_proposals': return { content: text(TOOLS.proposals(sim)) };
      case 'get_lots': return { content: TOOLS.lots(sim) };
      case 'predict': {
        const c = toCmds(input.commands); if (c.error) throw new Error(c.error);
        const r = TOOLS.whatIf(sim, c.cmds);
        return { content: `예측 (지금 상태 복제 · ${r.min}분 앞 · Agent 끔) ${describeCmds(c.cmds)}\n그대로: 출하 ${r.base.shipped} · NG ${r.base.ng} · 고장 ${r.base.faults}\n실행하면: 출하 ${r.with.shipped} · NG ${r.with.ng} · 고장 ${r.with.faults}` };
      }
      case 'propose_command': {
        const c = toCmds(input.commands); if (c.error) throw new Error(c.error);
        const label = describeCmds(c.cmds);
        return { content: `확인 카드를 띄웠습니다: ${label}. 아직 실행되지 않았습니다 — 운영자가 '실행 (OCS)'를 누르면 OCS 게이트를 거칩니다.`, confirm: { cmds: c.cmds, label, reason: String(input.reason ?? '') } };
      }
      case 'focus_view': { const id = need(cellId(input.target) ?? amrId(input.target), '대상'); return { content: `화면을 ${id}로 옮겼습니다.`, focus: id }; }
      default: throw new Error(`없는 도구: ${name}`);
    }
  } catch (e) { return { content: `오류: ${e.message}`, isError: true }; }
}

// 서버 중계 호출 (브라우저 기본). 실패하면 예외
export async function httpTransport(body, { url = '/api/chat', signal } = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.error ?? `HTTP ${res.status}`); e.status = res.status; throw e; }
  return j;
}

// 한 번의 질문 → Claude 답. history(대화 기록, Claude 메시지 형식)는 성공했을 때만 뒤에 덧붙인다 (중간 실패로 기록이 깨지지 않게).
// 응답 content는 생각(thinking) 블록까지 고치지 않고 그대로 기록에 넣는다.
export async function askClaude({ sim, history, input, transport = httpTransport, maxRounds = 6 }) {
  const msgs = [...history, { role: 'user', content: String(input) }], confirms = [], tools = [];
  let focus = null;
  for (let round = 0; round < maxRounds; round++) {
    const r = await transport({ messages: msgs });
    if (r.stop_reason === 'refusal') return { text: '이 요청에는 답할 수 없습니다. 공장 운영에 관한 질문을 해 주세요.', source: 'claude', confirms: [], tools, refused: true };
    msgs.push({ role: 'assistant', content: r.content });
    const uses = (r.content ?? []).filter((b) => b.type === 'tool_use');
    if (r.stop_reason !== 'tool_use' || !uses.length) {
      history.push(...msgs.slice(history.length));
      const said = (r.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return { text: said || (confirms.length ? '확인 카드를 띄웠습니다.' : '(답 없음)'), source: 'claude', focus, confirms, tools, truncated: r.stop_reason === 'max_tokens' };
    }
    const results = uses.map((u) => {
      const o = runTool(sim, u.name, u.input); tools.push(u.name);
      if (o.focus) focus = o.focus;
      if (o.confirm) confirms.push(o.confirm);
      return { type: 'tool_result', tool_use_id: u.id, content: o.content, ...(o.isError ? { is_error: true } : {}) };
    });
    msgs.push({ role: 'user', content: results });
  }
  throw new Error(`도구 호출이 ${maxRounds}회를 넘었습니다.`);
}
