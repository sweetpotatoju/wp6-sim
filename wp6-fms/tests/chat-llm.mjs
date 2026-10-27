// Claude 대화 연결 (agent/chat-llm.js, C-12) — 실제 API 대신 가짜 전송으로 도구 루프를 검사한다 (키·네트워크 불필요).
// 도구 실행 · 기록은 고치지 않고 덧붙임 · propose_command는 카드만 (실행 없음) · 잘못된 입력은 is_error · 거절·실패 처리
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { askClaude, runTool, toCmds } from '../agent/chat-llm.js';
import { LLM_TOOLS, LLM_MODEL, LLM_SYSTEM } from '../agent/llm-tools.js';
import { execute } from '../agent/chat.js';

const t = suite('Claude 대화 연결 (가짜 전송)');
const sc = SCENARIOS.equipmentFault, sim = createSim({ seed: sc.seed, scenario: sc }), m = sim.model;
sim.setMode('manual'); sim.advanceTo(300000);

// 1) 도구 정의: strict 스키마 규칙 (모든 속성 required · additionalProperties false) · 모델 기본값
const loose = [];
const walk = (s, at) => { if (s.type === 'object') { if (s.additionalProperties !== false || Object.keys(s.properties).some((k) => !s.required.includes(k))) loose.push(at); for (const [k, v] of Object.entries(s.properties)) walk(v, `${at}.${k}`); } if (s.type === 'array') walk(s.items, `${at}[]`); };
for (const tl of LLM_TOOLS) walk(tl.input_schema, tl.name);
t.check(`도구 ${LLM_TOOLS.length}개 strict 스키마`, LLM_TOOLS.every((x) => x.strict) && !loose.length, loose.join(', '));
t.check('모델 claude-opus-5-5 · 시스템 지시에 "실행은 운영자 → OCS 게이트"', LLM_MODEL === 'claude-opus-5-5' && /OCS 게이트/.test(LLM_SYSTEM) && /자동으로 처분되지 않습니다/.test(LLM_SYSTEM));

// 2) 읽기 도구: 상태를 바꾸지 않음
const h0 = sim.hash(), n0 = m.ocs.cmds.length;
const reads = [['get_overview', {}], ['get_bottleneck', {}], ['get_cell', { cell: 'c3' }], ['explain_cell', { cell: 'C02' }], ['get_amr', { amr: 'amr-5' }], ['get_fleet', {}], ['get_quality', {}], ['get_holds', {}], ['get_wo', { wo: 'WO-1' }], ['get_proposals', {}], ['get_lots', {}], ['focus_view', { target: 'C05' }]];
const rbad = reads.filter(([n, i]) => { const o = runTool(sim, n, i); return o.isError || !o.content; }).map(([n]) => n);
t.check(`읽기 도구 ${reads.length}종 응답`, !rbad.length, rbad.join(', '));
t.check('읽기 도구는 상태를 바꾸지 않음 (해시·명령 수 그대로)', sim.hash() === h0 && m.ocs.cmds.length === n0);
t.check('셀·AMR 도구는 카메라 대상 (C03 · AMR-05)', runTool(sim, 'get_cell', { cell: 'C3' }).focus === 'C03' && runTool(sim, 'get_amr', { amr: 'AMR 5' }).focus === 'AMR-05');
t.check('잘못된 입력 → is_error (예외 없음)', runTool(sim, 'get_cell', { cell: 'X9' }).isError && runTool(sim, 'nope', {}).isError && runTool(sim, 'propose_command', { commands: [{ code: 'QDE_ROUTE', target: 'C07', arg: '' }], reason: '' }).isError);
const sp = toCmds([{ code: 'CELL_SPEED', target: 'c3', arg: '75%' }, { code: 'MAINT', target: 'C04', arg: '' }]);
t.check('명령 변환: 속도 "75%" → 0.75 · 대상 정리 · 빈 인자 생략', sp.cmds?.[0].arg === 0.75 && sp.cmds[0].target === 'C03' && !('arg' in sp.cmds[1]));

// 3) 루프: 가짜 Claude — 1회차 get_cell + propose_command, 2회차 글로 답
const calls = [];
const thinking = { type: 'thinking', thinking: '생각', signature: 'sig-1' };
const fake = async (body) => {
  calls.push(JSON.parse(JSON.stringify(body)));
  if (calls.length === 1) return { stop_reason: 'tool_use', content: [thinking, { type: 'tool_use', id: 'tu1', name: 'get_cell', input: { cell: 'C04' } }, { type: 'tool_use', id: 'tu2', name: 'propose_command', input: { commands: [{ code: 'CELL_STOP', target: 'C04', arg: '' }, { code: 'MAINT', target: 'C04', arg: '' }], reason: '실링 노즐 점검' } }] };
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'C04 정비 확인 카드를 띄웠습니다.' }] };
};
const hist = [];
const r = await askClaude({ sim, history: hist, input: 'C04 정비해', transport: fake });
const res = calls[1].messages.at(-1).content;
t.check('도구 결과를 한 user 메시지로 돌려줌 (tool_use_id 짝)', calls.length === 2 && res.length === 2 && res.every((b) => b.type === 'tool_result') && res[0].tool_use_id === 'tu1' && res[1].tool_use_id === 'tu2');
t.check('응답 content(생각 블록 포함)를 고치지 않고 기록에 덧붙임', JSON.stringify(calls[1].messages[1].content[0]) === JSON.stringify(thinking) && hist.length === 4 && hist[0].content === 'C04 정비해' && hist[3].role === 'assistant');
t.check('propose_command → 확인 카드만 · OCS 명령 없음 · 카메라 C04', r.confirms.length === 1 && r.confirms[0].cmds.length === 2 && m.ocs.cmds.length === n0 && r.focus === 'C04' && r.source === 'claude' && /카드/.test(r.text));
const ok = execute(sim, r.confirms[0].cmds); sim.advanceTo(m.now + 1000);
t.check('카드 실행 → OCS 게이트(출처 chat) → C04 정비', ok.ok && !!m.cells.C04.maint && m.ocs.cmds.filter((c) => c.source === 'chat').length === 2, ok.text);

// 4) 다음 질문은 이전 기록 위에 이어짐 (앞부분 그대로)
calls.length = 0;
await askClaude({ sim, history: hist, input: '고마워', transport: async () => { calls.push(1); return { stop_reason: 'end_turn', content: [{ type: 'text', text: '네' }] }; } });
t.check('대화 기록 덧붙임 (4 → 6)', hist.length === 6 && hist[4].content === '고마워');

// 5) 실패: 전송 예외 → 기록 그대로 · 거절(refusal) → 안내 문구 · 도구 반복 초과 → 예외
const before = JSON.stringify(hist);
let threw = false;
try { await askClaude({ sim, history: hist, input: 'x', transport: async () => { throw Object.assign(new Error('API 키 없음'), { status: 503 }); } }); } catch (e) { threw = e.status === 503; }
t.check('전송 실패 → 예외(화면은 규칙 기반으로) · 기록 안 바뀜', threw && JSON.stringify(hist) === before);
const ref = await askClaude({ sim, history: hist, input: 'x', transport: async () => ({ stop_reason: 'refusal', content: [] }) });
t.check('거절(refusal) → 안내 문구 · 기록 안 바뀜', ref.refused && JSON.stringify(hist) === before);
let loop = false;
try { await askClaude({ sim, history: hist, input: 'x', maxRounds: 3, transport: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `t${Math.random()}`, name: 'get_fleet', input: {} }] }) }); } catch { loop = true; }
t.check('도구 호출 반복 상한 → 예외 · 기록 안 바뀜', loop && JSON.stringify(hist) === before);
t.done();
