// 운영 시스템 대시보드 (OCS · Agent) — 구성도 IMG-5: 생산지시 · 실행상태 · 설비상태 · AMR관제 · 품질현황 · Agent 제안
// 모델을 읽기만 하고, 버튼은 sim.ocs.submit / sim.agent.decide / sim.setMode 로만 상태를 바꾼다 (모두 OCS 게이트 경유).
// '대화' 탭: Claude 연결 시 agent/chat-llm.js (서버 /api/chat 중계), 아니면 규칙 기반 운영 대화 (agent/chat.js) — 입력창은 다시 그리는 영역 밖에 두어 입력 중인 글자·포커스가 유지된다.
import { CMD_LABEL } from '../ocs/gate.js';
import { currentLot } from '../kernel/lots.js';
import { runCompare } from '../scenarios/compare.js';
import { reply, execute, EXAMPLES } from '../agent/chat.js';
import { askClaude } from '../agent/chat-llm.js';
import { KIND_KO, defectText } from '../quality/qde.js';
import { trendPoints, trendSvg, trendTable, TREND_SERIES, hhmm } from './trend.js';
import { reportHtml, reportCsv } from './report.js';

const TABS = [['orders', '생산지시'], ['exec', '실행상태'], ['equip', '설비상태'], ['amr', 'AMR관제'], ['quality', '품질현황'], ['agent', 'Agent 제안'], ['trend', '추이·리포트'], ['chat', '대화']];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 화면 시각: 시뮬레이션 0초 = 08:00 (IMG-5의 10:21 같은 표기)
export const clock = (ms) => { const m = Math.floor(ms / 60000) + 8 * 60; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const PNAME = { HOOD: '후드', DOOR: '도어' };
const STATE_KO = { IDLE: '대기', BUSY: '작업 중', DONE: '배출 대기', BLOCKED: '막힘', FAULT: '설비 이상', STOPPED: '정지 중', MAINT: '정비 중', WAIT_MAT: '자재·랙 대기' };
const CMD_ST = { SENT: '전송', EXEC: '실행 중', DONE: '완료', REJECTED: '거부' };
const P_ST = { PENDING: '승인 대기', APPROVED: '실행 중', EXECUTED: '실행 완료', REJECTED: '거부됨', FAILED: '실행 실패', EXPIRED: '만료 (상황 변경)' };

export class Dashboard {
  constructor(el, getSim, { onFocus, meta } = {}) {
    this.el = el; this.getSim = getSim; this.tab = 'orders'; this.html = ''; this.onFocus = onFocus; this.meta = meta ?? (() => ({}));
    // 추이 차트 공통 십자선 (C-10): 한 차트 위에서 움직이면 모든 차트에 같은 시각 세로선 + 값 툴팁
    el.addEventListener('mousemove', (e) => {
      const hit = e.target.closest?.('rect.hit'); const tip = this.box.querySelector('.tr-tip');
      if (!hit || !tip) { if (tip && !e.target.closest?.('svg.trend')) { tip.hidden = true; this.box.querySelectorAll('svg.trend .xh').forEach((l) => l.setAttribute('visibility', 'hidden')); } return; }
      const svg = hit.ownerSVGElement, r = svg.getBoundingClientRect(), L = +hit.dataset.l, iw = +hit.dataset.iw, W = +hit.dataset.w;
      const pts = this.trendPts ?? []; if (pts.length < 2) return;
      const fx = Math.min(1, Math.max(0, (((e.clientX - r.left) / r.width) * W - L) / iw)), t = pts[0].t + fx * (pts.at(-1).t - pts[0].t);
      let i = 0; while (i + 1 < pts.length && Math.abs(pts[i + 1].t - t) < Math.abs(pts[i].t - t)) i++;
      const x = L + ((pts[i].t - pts[0].t) / Math.max(1, pts.at(-1).t - pts[0].t)) * iw;
      this.box.querySelectorAll('svg.trend .xh').forEach((l) => { l.setAttribute('x1', x); l.setAttribute('x2', x); l.setAttribute('visibility', 'visible'); });
      tip.hidden = false; tip.innerHTML = `<b>${hhmm(pts[i].t)}</b> ${TREND_SERIES.map((s) => `${s.label.split(' (')[0]} <b>${s.fmt(pts[i][s.key])}${s.unit}</b>`).join(' · ')} · 누적 출하 <b>${pts[i].shipped}</b>`;
    });
    this.box = document.createElement('div'); this.box.className = 'db-box'; el.append(this.box);
    this.bar = document.createElement('form'); this.bar.className = 'ch-bar'; this.bar.hidden = true;
    this.bar.innerHTML = '<input type="text" placeholder="예: C03 상태 · 병목 어디야? · C04 정비해 · 도움말" autocomplete="off"><button type="submit" class="ok">보내기</button>';
    el.append(this.bar);
    this.bar.addEventListener('submit', (e) => { e.preventDefault(); const inp = this.bar.querySelector('input'); this.ask(inp.value); inp.value = ''; });
    this.chat = { sim: null, msgs: [], seen: new Set(), unread: 0 };
    // Claude 연결 (C-12): 서버(/api/chat)에 키가 있으면 Claude, 없거나 실패하면 규칙 기반. ?chat=rule 이면 항상 규칙
    this.llm = { on: false, model: '', history: [], busy: false, note: '' };
    if (typeof fetch !== 'undefined' && new URLSearchParams(location.search).get('chat') !== 'rule')
      fetch('/api/chat/status').then((r) => r.json()).then((j) => { this.llm.on = !!j.enabled; this.llm.model = j.model ?? ''; if (this.tab === 'chat') this.render(true); }).catch(() => {});
    el.addEventListener('click', (e) => {
      const sim = this.getSim(), b = e.target.closest('button'); if (!b) return;
      if (b.dataset.tab) { this.tab = b.dataset.tab; if (b.dataset.tab === 'chat') { this.chat.unread = 0; setTimeout(() => this.bar.querySelector('input').focus()); } this.render(true); }
      else if (b.dataset.ask) this.ask(b.dataset.ask);
      else if (b.dataset.report) this.download(b.dataset.report);
      else if (b.dataset.trtable) { this.trTable = !this.trTable; this.render(true); }
      else if (b.dataset.qd) {   // 품질현황: HOLD 수동 판정 (OCS QDE_DISPOSITION — 게이트 경유, P13)
        const [wo, arg] = b.dataset.qd.split('|');
        const [rec] = sim.ocs.submit({ code: 'QDE_DISPOSITION', target: wo, arg }, 'manual');
        this.flash = rec.state === 'REJECTED' ? `거부: ${rec.why}${rec.alt ? ` → ${rec.alt}` : ''}` : `${rec.id} ${wo} ${arg} 판정 전송`;
        this.render(true);
      }
      else if (b.dataset.chatrun || b.dataset.chatno) {   // 대화 확인 카드: 실행 → OCS 게이트 · 취소
        const msg = this.chat.msgs[+(b.dataset.chatrun ?? b.dataset.chatno)];
        if (msg?.confirm && !msg.done) {
          msg.done = b.dataset.chatrun ? 'run' : 'cancel';
          const r = msg.done === 'run' ? execute(sim, msg.confirm.cmds) : { text: '취소했습니다.' };
          this.say('bot', r.text);
        }
        this.render(true);
      }
      else if (b.dataset.approve) { sim.agent.decide(b.dataset.approve, 'approve', b.dataset.opt || null); this.render(true); }
      else if (b.dataset.reject) { sim.agent.decide(b.dataset.reject, 'reject'); this.render(true); }
      else if (b.dataset.mode) { sim.setMode(b.dataset.mode); this.render(true); }
      else if (b.dataset.compare) this.runCompare();
      else if (b.dataset.amrx || b.dataset.amri) {   // AMR관제: 운행 제외(운영자 지정) · 복귀 (OCS 게이트 경유)
        const cmd = b.dataset.amrx ? { code: 'AMR_EXCLUDE', target: b.dataset.amrx, arg: 'manual' } : { code: 'AMR_INCLUDE', target: b.dataset.amri };
        const [rec] = sim.ocs.submit(cmd, 'manual');
        this.flash = rec.state === 'REJECTED' ? `거부: ${rec.why}${rec.alt ? ` → ${rec.alt}` : ''}` : `${rec.id} ${rec.label} ${cmd.target} 전송`;
        this.render(true);
      }
      else if (b.dataset.lot) {   // 생산지시: 로트 우선 투입 (OCS LOT_REORDER)
        const [rec] = sim.ocs.submit({ code: 'LOT_REORDER', target: b.dataset.lot }, 'manual');
        this.flash = rec.state === 'REJECTED' ? `거부: ${rec.why}` : `${rec.id} ${b.dataset.lot} 우선 투입 전송`;
        this.render(true);
      }
      else if (b.dataset.cmd) {
        const target = this.el.querySelector('#cmdCell')?.value;
        const cmd = { code: b.dataset.cmd, target: b.dataset.cmd.startsWith('FEED') && target === 'C01' ? 'C01' : target };
        if (cmd.code === 'CELL_SPEED') cmd.arg = 0.75;
        const [rec] = sim.ocs.submit(cmd, 'manual');
        this.flash = rec.state === 'REJECTED' ? `거부: ${rec.why}${rec.alt ? ` → ${rec.alt}` : ''}` : `${rec.id} ${rec.label} ${rec.cmd.target ?? ''} 전송`;
        this.render(true);
      }
    });
  }

  // 결과 리포트 저장 (C-11): 'html' 독립 HTML 한 장 · 'csv:<파일>' 표별 CSV (엑셀용 BOM)
  download(kind) {
    const sim = this.getSim(), meta = this.meta(), stamp = `${meta.key ?? 'wp6'}_${hhmm(sim.now).replace(':', '')}`;
    const save = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
    if (kind === 'html') save(`${stamp}_report.html`, reportHtml(sim, meta), 'text/html;charset=utf-8');
    else { const f = kind.split(':')[1], c = reportCsv(sim, meta); save(`${stamp}_${f}`, c[f], 'text/csv;charset=utf-8'); }
    this.flash = `${kind === 'html' ? '리포트 HTML' : kind.split(':')[1]} 저장`; this.render(true);
  }
  trend(m) {
    const pts = (this.trendPts = trendPoints(m));
    const files = ['kpi.csv', 'quality.csv', 'ocs.csv', 'agent.csv', 'trend.csv'];
    return `<div class="tr-bar"><button data-report="html" class="ok">리포트 HTML 저장</button>${files.map((f) => `<button data-report="csv:${f}">${f}</button>`).join('')}</div>
      ${this.flash ? `<div class="muted">${esc(this.flash)}</div>` : ''}
      <p class="muted">1분 샘플 · 측정값마다 따로 그림(단위가 달라 한 축에 섞지 않음) · 차트 위에 마우스를 올리면 같은 시각 값 · 공정시간 ${esc(this.getSim().kpi().basis.label)}</p>
      <div class="tr-tip" hidden></div>${TREND_SERIES.map((s) => trendSvg(pts, s)).join('')}
      <button data-trtable="1">${this.trTable ? '표 닫기' : '표로 보기'}</button>${this.trTable ? trendTable(pts) : ''}`;
  }

  // SC-6: 별도 시뮬레이션 3개 (지금 화면의 시뮬레이션과 무관) — 버튼·시연 모드 공용
  runCompare() { const t0 = performance.now(); this.cmp = { rows: runCompare(), ms: performance.now() - t0 }; this.render(true); }

  render(force = false) {
    const sim = this.getSim(), m = sim.model, t = m.now;
    const pend = m.agent.proposals.filter((p) => p.status === 'PENDING');
    const alarm = pend.find((p) => p.severity === 'alarm') ?? pend.find((p) => p.severity === 'warn');
    const mode = m.agent.mode;
    this.syncChat(sim);
    let h = `<div class="db-top"><b>운영 시스템 대시보드</b> <span class="muted">(OCS · Agent)</span>
      <span class="seg db-mode"><button data-mode="manual" class="${mode === 'manual' ? 'on' : ''}">수동 운영</button><button data-mode="auto" class="${mode === 'auto' ? 'on' : ''}">자동 운영</button></span></div>`;
    if (alarm) h += this.alarmBox(alarm, t);
    const holdAlarm = m.alarms?.find((a) => !a.closed);   // HOLD 수동 판정 무응답 경보 (P13) — 자동 처분 없음
    if (holdAlarm) h += `<div class="db-alarm"><div class="al-title">⚠ 품질 보류 수동 판정 필요 (${m.alarms.filter((a) => !a.closed).length}건)</div><div>· ${esc(holdAlarm.text)}</div><div class="al-btns"><button data-tab="quality" class="ok">품질현황에서 판정</button><span class="muted">${clock(holdAlarm.t)} · HOLD ${Math.round(m.cfg.quality.holdAlarmMin)}분 경보</span></div></div>`;
    h += `<div class="db-tabs">${TABS.map(([k, l]) => `<button data-tab="${k}" class="${this.tab === k ? 'on' : ''}">${l}${k === 'agent' && pend.length ? ` <i class="badge">${pend.length}</i>` : ''}${k === 'chat' && this.chat.unread ? ` <i class="badge">${this.chat.unread}</i>` : ''}</button>`).join('')}</div><div class="db-body">${this.tab === 'chat' ? this.chatTab(m) : this[this.tab](m, t)}</div>`;
    h += `<p class="db-note">Agent: 규칙 기반 판단 (AI 추론 아님) · 모든 명령은 OCS 실행 조건 게이트 경유 · 대안 효과는 현재 상태를 복제한 15분 트윈 예측</p>`;
    if (force || h !== this.html) {
      const body = this.box.querySelector('.db-body'), top = body?.scrollTop ?? 0;
      this.box.innerHTML = h; this.html = h;
      const nb = this.box.querySelector('.db-body');
      if (nb) nb.scrollTop = this.tab === 'chat' && this.chat.scroll ? nb.scrollHeight : top;
      this.chat.scroll = false;
    }
    this.bar.hidden = this.tab !== 'chat';
  }

  // ── 대화 ─────────────────────────────
  say(who, text, extra = {}) { this.chat.msgs.push({ who, text, t: this.getSim().now, ...extra }); this.chat.scroll = true; if (this.tab !== 'chat') this.chat.unread++; }
  ask(text) {
    const sim = this.getSim(); text = String(text ?? '').trim(); if (!text) return;
    this.syncChat(sim);
    if (this.llm.busy) { this.flash = 'Claude가 답하는 중입니다 — 잠시 뒤 다시'; return; }
    this.say('me', text);
    // "승인"/"거부"(Agent 제안)는 화면 버튼과 같은 결정이므로 규칙으로 바로 처리, 나머지는 Claude 우선
    if (this.llm.on && !/^(승인|실행 승인|ok|오케이|좋아|거부|거절|반려)|AG-\d+/i.test(text)) return this.askLlm(sim, text);
    this.askRule(sim, text);
  }
  async askLlm(sim, text) {
    const L = this.llm; L.busy = true;
    const wait = { who: 'bot', text: 'Claude가 공장 상태를 확인하는 중…', t: sim.now, src: 'claude', wait: true }; this.chat.msgs.push(wait); this.chat.scroll = true; this.render(true);
    if (L.history.length > 60) L.history = [];   // 너무 길어지면 새 대화 (도구 결과가 쌓임)
    try {
      const r = await askClaude({ sim, history: L.history, input: text });
      if (this.chat.sim !== sim) return;   // 그사이 시나리오가 바뀜
      Object.assign(wait, { text: r.text + (r.truncated ? '\n(답이 길어 잘렸습니다)' : ''), wait: false, t: sim.now, tools: r.tools });
      for (const c of r.confirms) this.say('bot', `확인 요청${c.reason ? ` — ${c.reason}` : ''}\n${c.label}`, { confirm: { cmds: c.cmds, label: c.label }, src: 'claude' });
      if (r.focus) this.onFocus?.(r.focus);
    } catch (e) {
      if (this.chat.sim !== sim) return;
      this.chat.msgs.splice(this.chat.msgs.indexOf(wait), 1);
      if (e.status === 503) L.on = false;   // 키 없음·인증 실패 → 이번 화면에서는 규칙 기반으로
      L.note = `Claude 연결 실패 (${e.message}) — 규칙 기반으로 답합니다`;
      this.askRule(sim, text, L.note);
    } finally { L.busy = false; this.chat.scroll = true; this.render(true); }
  }
  askRule(sim, text, note) {
    const r = reply(sim, text);
    if (note) r.text = `${r.text}\n(${note})`;
    if (r.proposal && r.decide) {   // "승인" / "거부" — 화면 버튼과 같은 경로 (sim.agent.decide → OCS 게이트)
      const d = sim.agent.decide(r.proposal, r.decide);
      this.say('bot', `${r.text}\n→ ${r.decide === 'approve' ? (d.ok ? '승인했습니다. OCS로 실행합니다.' : `승인 실패: ${d.why}`) : '거부했습니다.'}`);
    } else this.say('bot', r.text, r.confirm ? { confirm: r.confirm } : {});
    if (r.focus) this.onFocus?.(r.focus);
    this.render(true);
  }
  // 시나리오가 바뀌면 대화를 새로 시작하고, 새 Agent 제안은 대화에도 올린다
  syncChat(sim) {   // 대화를 새로 시작할 때 이미 대기 중인 제안도 대화에 올림
    const c = this.chat;
    if (c.sim !== sim) { c.sim = sim; c.msgs = []; this.llm.history = []; c.seen = new Set(sim.model.agent.proposals.filter((p) => p.status !== 'PENDING').map((p) => p.id)); c.unread = 0; this.say('bot', '운영 대화입니다. 공장 상태를 묻거나 명령을 내려 보세요. ("도움말" — 예시 보기)'); c.unread = 0; }
    for (const p of sim.model.agent.proposals) if (!c.seen.has(p.id)) { c.seen.add(p.id); this.say('agent', `${p.title}\n${p.obs}`, { proposal: p.id }); }
    for (const a of sim.model.alarms ?? []) if (!c.seen.has(`AL:${a.wo}:${a.since}`)) { c.seen.add(`AL:${a.wo}:${a.since}`); this.say('agent', `품질 보류 경보 — ${a.text}\n"${a.wo} 왜 보류야?" 또는 "${a.wo} 격리해"처럼 판정할 수 있습니다.`); }
  }
  chatTab(m) {
    const P = Object.fromEntries(m.agent.proposals.map((p) => [p.id, p])), WHO = { me: '나', bot: '공장', agent: 'Agent' };
    const msgs = this.chat.msgs.map((x, i) => {
      let extra = '';
      if (x.confirm) extra = x.done ? `<div class="muted">${x.done === 'run' ? '✓ 실행' : '취소됨'}</div>` : `<div class="ch-card"><b>${esc(x.confirm.label)}</b><div><button data-chatrun="${i}" class="ok">실행 (OCS)</button><button data-chatno="${i}">취소</button></div></div>`;
      const p = x.proposal && P[x.proposal];
      if (p) { const o = p.options.find((y) => y.key === p.recommended); extra = `<div class="ch-card"><b>${p.id} 추천: ${esc(o.label)}</b>${p.status === 'PENDING' ? `<div><button data-approve="${p.id}" class="ok">승인</button><button data-reject="${p.id}">거부</button></div>` : `<div class="muted">${P_ST[p.status]}</div>`}</div>`; }
      return `<div class="ch-msg ch-${x.who}${x.wait ? ' muted' : ''}"><div class="ch-who">${WHO[x.who]}${x.src === 'claude' ? ' (Claude)' : ''} · ${clock(x.t)}${x.tools?.length ? ` · 조회 ${esc([...new Set(x.tools)].join(', '))}` : ''}</div><div class="ch-text">${esc(x.text).replace(/\n/g, '<br>')}</div>${extra}</div>`;
    }).join('');
    const chips = EXAMPLES.slice(0, 7).map((e) => `<button data-ask="${esc(e)}">${esc(e)}</button>`).join('');
    return `<div class="ch-log">${msgs}</div><div class="ch-chips">${chips}</div><p class="muted">${this.llm.on ? `AI 응답 (Claude ${esc(this.llm.model)}) — 틀릴 수 있음 · 공장 상태는 도구로 조회 · 명령은 확인 카드 → OCS 게이트` : `규칙 기반 대화 (AI 추론 아님)${this.llm.note ? ` · ${esc(this.llm.note)}` : ''}`} · 명령은 확인 뒤 OCS 게이트 경유 · 예측은 지금 상태 복제 15분</p>`;
  }

  alarmBox(p, t) {
    const o = p.options.find((x) => x.key === p.recommended);
    return `<div class="db-alarm ${p.severity}"><div class="al-title">⚠ ${esc(p.title)}</div>
      <div>· ${esc(p.obs)}</div>
      <div><b>Agent 제안:</b> ${esc(o.label)}</div>
      ${o.twin ? `<div class="muted">트윈 15분 예측: 출하 ${o.twin.shipped} · NG ${o.twin.ng} · 고장 ${o.twin.faults}${o.twin.halts ? ` · AMR 정지 ${o.twin.halts}` : ''}</div>` : ''}
      <div class="al-btns"><button data-approve="${p.id}" class="ok">실행 승인</button><button data-reject="${p.id}">거부</button><span class="muted">${clock(p.t)} · ${p.rule}</span></div></div>`;
  }

  orders(m) {
    const cur = currentLot(m);
    const rows = m.lots.map((l) => {
      const pct = Math.round((100 * (l.done + l.scrapped)) / Math.max(1, l.qty)), st = l.state === 'DONE' ? '완료' : l.state === 'RUN' ? '생산중' : '대기';
      const pri = l.released < l.qty && l !== cur ? `<button data-lot="${l.id}" title="OCS LOT_REORDER — 다음 투입부터 이 로트">우선</button>` : l === cur ? '<span class="muted">다음 투입</span>' : '';
      return `<tr><td>${l.id} ${PNAME[l.type] ?? l.type}${l.replacement ? ' (보충)' : ''}${l.splitFrom ? ` <span class="muted">(${l.splitFrom} 분할)</span>` : ''}</td><td>${l.qty}</td><td><span class="bar"><i style="width:${pct}%"></i></span> ${l.done}</td><td class="st-${l.state}">${st}</td><td>${l.tStart != null ? clock(l.tStart) : '-----'}</td><td>${l.tDone != null ? clock(l.tDone) : '-----'}</td><td>${pri}</td></tr>`;
    }).join('');
    const wos = Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').map((w) => { const p = m.products[w.productId]; return `<tr><td>${w.id}</td><td>${PNAME[w.type]}</td><td>${esc(p.at)}</td><td>${esc(p.stage)}${p.reworkCount ? ` · 재작업 ${p.reworkCount}` : ''}</td><td>${w.amrId}</td></tr>`; }).join('');
    return `<table><tr><th>로트·제품</th><th>수량</th><th>진행</th><th>상태</th><th>시작</th><th>완료</th><th></th></tr>${rows}</table>${this.flash ? `<div class="muted">${esc(this.flash)}</div>` : ''}
      <p class="muted">C05 해밍 설비: ${m.cfg.hemEquip === 'roller' ? '롤러 해밍 (전용 로봇 2패스)' : '테이블형 프레스 (2단)'}</p>
      <h4>진행 중 작업지시 (${Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').length})</h4><table><tr><th>WO</th><th>제품</th><th>위치</th><th>단계</th><th>AMR</th></tr>${wos}</table>`;
  }

  exec(m) {
    const cells = Object.values(m.cells).filter((c) => c.role === 'process').map((c) => `<option value="${c.id}">${c.id}</option>`).join('');
    const cmds = [...m.ocs.cmds].reverse().slice(0, 25).map((c) => {
      const fail = c.gate.find((g) => g.status === 'fail'), warn = c.gate.find((g) => g.status === 'warn');
      return `<tr class="cmd-${c.state}"><td>${clock(c.t)}</td><td>${c.id}</td><td>${esc(c.label)}${typeof c.cmd.arg === 'number' ? ` ${Math.round(c.cmd.arg * 100)}%` : c.cmd.arg != null ? ` ${esc(c.cmd.arg)}` : ''}</td><td>${c.cmd.target ?? 'C01'}</td><td>${c.source === 'agent' ? `Agent ${c.proposalId ?? ''}` : c.source === 'manual' ? '운영자' : c.source === 'chat' ? '대화' : c.source === 'qde' ? '품질 판단(QDE)' : c.source}</td><td>${CMD_ST[c.state]}</td><td class="muted">${fail ? `✕ ${esc(fail.label)}: ${esc(fail.text)}` : warn ? `⚠ ${esc(warn.text)}` : '✓'}</td></tr>`;
    }).join('');
    return `<div class="db-console"><b>수동 명령</b> <select id="cmdCell">${cells}</select>
        ${['CELL_STOP', 'CELL_RESUME', 'MAINT', 'CELL_SPEED', 'FEED_HOLD', 'FEED_RESUME'].map((c) => `<button data-cmd="${c}">${CMD_LABEL[c]}${c === 'CELL_SPEED' ? ' 75%' : ''}</button>`).join('')}
        ${this.flash ? `<div class="muted">${esc(this.flash)}</div>` : ''}</div>
      <h4>OCS 명령 (전송 → 실행 → 완료 / 게이트 거부)</h4><table><tr><th>시각</th><th>ID</th><th>명령</th><th>대상</th><th>출처</th><th>상태</th><th>게이트</th></tr>${cmds || '<tr><td colspan="7" class="muted">없음</td></tr>'}</table>`;
  }

  equip(m, t) {
    const W = m.cfg.faults.warnTypes;
    return `<table><tr><th>셀</th><th>상태</th><th>경고·이상</th><th>가동률</th><th>처리</th><th>현재 단계</th></tr>${Object.values(m.cells).filter((c) => c.role === 'process').map((c) => {
      const util = ((c.acc.BUSY ?? 0) + (c.state === 'BUSY' ? t - c.since : 0)) / Math.max(1, t), step = c.op && c.op.idx >= 0 ? c.op.steps[c.op.idx].name : '';
      const issue = c.fault ? `⛔ 고장 ${esc(c.fault.code)}` : c.warn ? `${W[c.warn.code]?.silent ? '(경보 없음) ' : '⚠ '}${esc(W[c.warn.code]?.label ?? c.warn.code)}` : c.maint ? `정비 ~${clock(c.maint.until)}` : '';
      return `<tr class="st-${c.state}"><td>${c.id}</td><td>${STATE_KO[c.state] ?? c.state}</td><td>${issue}</td><td>${Math.round(util * 100)}%</td><td>${c.processed}</td><td class="muted">${esc(step)}</td></tr>`;
    }).join('')}</table>`;
  }

  amr(m) {
    const HC = m.cfg.amrOps.haltCodes, WHY = { inspect: '점검', charge: '충전', manual: '운영자' };
    const sim = this.getSim(), soc = (a) => sim.socNow?.(a) ?? a.soc;
    const list = Object.values(m.amrs).map((a) => {
      const st = a.halt ? `⛔ 정지 (${esc(HC[a.halt.code]?.label ?? a.halt.code)} · ${Math.max(0, Math.round((a.halt.until - m.now) / 1000))}s)` : a.state;
      const ex = a.excluded ? `운행 제외 (${WHY[a.excluded.reason] ?? a.excluded.reason}${a.excluded.inspecting ? ' · 점검 중' : ''}) <button data-amri="${a.id}">복귀</button>` : `<button data-amrx="${a.id}">제외</button>`;
      return `<tr class="${a.halt ? 'st-FAULT' : a.excluded ? 'st-STOPPED' : ''}"><td>${a.id}</td><td>${st}</td><td>${esc(a.halt?.at ?? a.at)}${a.to && !a.halt ? ` → ${esc(a.to)}` : ''}</td><td>${a.woId ?? ''}</td><td>${m.fixtures[m.mainJigs[a.mainJigId].fixtureId].type === 'HOOD' ? '후드' : '도어'}</td><td>${Math.round(soc(a))}%${a.charging ? ' ⚡' : ''}</td><td>${ex}</td></tr>`;
    }).join('');
    const avail = Object.values(m.amrs).filter((a) => !a.excluded && !a.halt).length, blocked = Object.values(m.amrs).filter((a) => a.state === 'BLOCKED').length;
    return `<p class="muted">가용 AMR ${avail}/${Object.keys(m.amrs).length} · WIP 상한 ${Math.min(m.cfg.wipCap, avail - m.cfg.amr.reserve)} (진행 중 ${Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').length}) · 대기(막힘) ${blocked} · 교착 ${m.deadlocks.length} · 장기 대기 ${m.stalls} · JCS ${m.jcs.swap ? `${m.jcs.swap.amr} ${m.jcs.swap.from}→${m.jcs.swap.to} 교체 중` : '대기'}</p>
      ${this.flash ? `<div class="muted">${esc(this.flash)}</div>` : ''}
      <table><tr><th>AMR</th><th>상태</th><th>위치</th><th>WO</th><th>변형지그</th><th>SOC</th><th>운행</th></tr>${list}</table>`;
  }

  // 품질현황 (P13): HOLD 수동 판정 · QDE 판단 기록(근거) · 셀 안 확인 · 결함별 · 최근 검사
  quality(m) {
    const D = m.cfg.defects, cnt = {}, S = m.stats, P = Object.values(m.products);
    for (const p of P) for (const d of p.defects) if (d.detected || d.fixed) cnt[d.code] = (cnt[d.code] ?? 0) + 1;
    const insp = m.log.filter((e) => e.type === 'INSPECT_RESULT').slice(-10).reverse();
    const holds = P.filter((p) => p.qc === 'hold'), qh = Object.values(m.qh), dec = [...m.qdeLog].reverse().slice(0, 14);
    const holdRows = holds.map((p) => {
      const opts = (p.qde?.options ?? [{ kind: 'SCRAP', label: '격리', ok: true }]).map((o) => `<button data-qd="${p.woId}|${o.kind === 'RETURN' ? `RETURN:${o.to}` : o.kind}" class="${o.recommended ? 'ok' : ''}" ${o.ok ? '' : 'disabled'} title="${esc(o.why ?? '')}">${esc(o.label)}${o.recommended ? ' ★' : ''}</button>`).join('');
      const wait = Math.round((m.now - (p.holdSince ?? m.now)) / 60000);
      return `<div class="db-card ${wait >= m.cfg.quality.holdAlarmMin ? 'alarm' : 'warn'}"><div class="al-title">${p.woId} ${p.type === 'HOOD' ? '후드' : '도어'} · ${esc(p.at)} · 보류 ${wait}분${wait >= m.cfg.quality.holdAlarmMin ? ' ⚠ 경보' : ''}</div>
        <div>${esc(p.qde?.reason ?? '')}</div><div class="muted">${(p.defects.filter((d) => d.detected && !d.fixed)).map((d) => esc(defectText(d))).join(' · ')}</div><div class="qd-btns">${opts}</div></div>`;
    }).join('');
    const decRows = dec.map((r) => `<tr><td>${clock(r.t)}</td><td>${r.wo}</td><td>${r.at}</td><td class="qk-${r.kind}">${KIND_KO[r.kind] ?? r.kind}${r.to && r.kind !== 'C08' ? ` ${r.to}` : ''}</td><td class="muted">${esc(r.reason)}</td></tr>`).join('');
    return `<p>검사 NG ${S.ng} · 재작업 ${S.reworks} · 격리(QZ) ${S.scrapped} · 특채 ${S.accepted} · 유출 ${S.escaped} · <b>보류 ${holds.length}</b> · QH ${qh.filter((s) => s.amr).length}/${qh.length}칸 · QZ ${m.qz.unload ? '하역 중' : '대기'}</p>
      <p class="muted">셀 안 확인 ${S.inCell.checks}회 · 발견 ${S.inCell.found} · 현장 보정 ${S.inCell.fixed} · 상위 판단 ${S.inCell.hold} — QDE는 판단만, 이동은 OCS 승인 뒤 물류 (자동 양품·자동 폐기 없음)</p>${this.flash ? `<div class="muted">${esc(this.flash)}</div>` : ''}
      <h4>HOLD 수동 판정 (${holds.length})</h4>${holdRows || '<p class="muted">보류 제품 없음</p>'}
      <h4>QDE 판단 기록</h4><table><tr><th>시각</th><th>WO</th><th>위치</th><th>처분</th><th>근거</th></tr>${decRows || '<tr><td colspan="5" class="muted">없음</td></tr>'}</table>
      <h4>결함별</h4><table><tr><th>결함</th><th>내용</th><th>원인 셀</th><th>건수</th></tr>${Object.entries(D).map(([k, d]) => `<tr><td>${k}</td><td>${esc(d.label)}</td><td>${d.cell}</td><td>${cnt[k] ?? 0}</td></tr>`).join('')}</table>
      <h4>최근 검사</h4><table><tr><th>시각</th><th>WO</th><th>판정</th><th>결함</th></tr>${insp.map((e) => `<tr><td>${clock(e.t)}</td><td>${e.wo}${e.rework ? ` (재검 ${e.rework})` : ''}</td><td class="qc-${e.qc === 'ok' ? 'ok' : 'scrap'}">${e.qc === 'ok' ? 'OK' : `NG → ${KIND_KO[e.kind] ?? '판단'}`}</td><td>${(e.defects ?? []).join(', ')}</td></tr>`).join('')}</table>`;
  }

  // SC-6 수동 vs 자동 비교 (같은 시드·같은 주입 SC-4 + SC-5, 3시간) — 버튼을 누르면 별도 시뮬레이션 3개를 돌려 표로
  compareBox() {
    const f = (v, d = 0) => (v == null ? '—' : v.toFixed(d));
    const rows = this.cmp?.rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${r.shipped}</td><td>${r.ng}</td><td>${r.faults}</td><td>${f(r.downMin, 1)}</td><td>${r.executed}/${r.proposals}${r.expired ? ` (만료 ${r.expired})` : ''}${r.pending ? ` (미응답 ${r.pending})` : ''}</td><td>${f(r.reactS)}</td></tr>`).join('');
    return `<div class="db-card info"><div class="al-title">SC-6 수동 vs 자동 비교 <button data-compare="1">${this.cmp ? '다시 실행' : '비교 실행'}</button></div>
      <div class="muted">같은 시드·같은 이상(C03 용접 전류 10분 · C04 노즐 막힘 25분)을 운영 방식만 바꿔 3시간씩 · 운영자 응답은 가정</div>
      ${rows ? `<table><tr><th>운영 방식</th><th>출하</th><th>NG</th><th>고장</th><th>비가동(분)</th><th>실행/제안</th><th>대응(초)</th></tr>${rows}</table><div class="muted">계산 ${this.cmp.ms.toFixed(0)} ms</div>` : ''}</div>`;
  }

  agent(m) {
    const ps = [...m.agent.proposals].reverse().slice(0, 15);
    if (!ps.length) return this.compareBox() + '<p class="muted">아직 제안 없음 — Agent가 1초마다 설비 이상·NG 추세·정지 셀·AMR을 관찰합니다.</p>';
    return this.compareBox() + ps.map((p) => {
      const opts = p.options.map((o) => `<tr class="${o.key === p.recommended ? 'rec' : ''}"><td>${o.key}${o.key === p.recommended ? ' ★' : ''}</td><td>${esc(o.label)}</td><td>${o.twin ? `출하 ${o.twin.shipped} · NG ${o.twin.ng} · 고장 ${o.twin.faults}${o.twin.halts ? ` · AMR 정지 ${o.twin.halts}` : ''}` : '-'}</td><td>${p.status === 'PENDING' ? `<button data-approve="${p.id}" data-opt="${o.key}" class="ok">승인</button>` : p.chosen === o.key ? '선택' : ''}</td></tr>`).join('');
      const rv = p.review?.after ? `<div class="muted">결과 비교 (${p.review.window}분): 출하 ${p.review.before.shipped} → <b>${p.review.after.shipped}</b> · NG ${p.review.before.ng} → <b>${p.review.after.ng}</b></div>` : p.review ? '<div class="muted">결과 비교 측정 중…</div>' : '';
      return `<div class="db-card ${p.severity} ps-${p.status}"><div class="al-title">${p.id} · ${esc(p.title)} <span class="pst">${P_ST[p.status]}</span></div>
        <div>관찰: ${esc(p.obs)}</div><div>분석: ${esc(p.analysis)}</div>
        <table><tr><th></th><th>대안</th><th>트윈 15분 예측</th><th></th></tr>${opts}</table>
        ${p.status === 'PENDING' ? `<button data-reject="${p.id}">거부</button>` : `<div class="muted">${clock(p.t)} 제안 · ${p.decidedBy ?? ''}${p.tDecided != null ? ` ${clock(p.tDecided)}` : ''}${p.cmdIds.length ? ` · ${p.cmdIds.join(', ')}` : ''}${p.why ? ` · ${esc(p.why)}` : ''}</div>`}
        ${rv}</div>`;
    }).join('');
  }
}
