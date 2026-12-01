// Operation Agent (규칙 기반 — AI 추론 아님) · docs/06 5절. DOM 없음, 상태는 모델(m.agent)에 plain data.
// 1초마다 관찰 → 규칙 감지 → 원인 분석 → 대안 생성(트윈으로 15분 앞 비교) → 제안
//   수동 모드: 운영자가 실행 승인/거부 · 자동 모드: 추천안을 바로 OCS에 제출 — 어느 쪽이든 OCS 게이트를 거친다
// 실행 뒤 10분 동안의 KPI를 실행 전 같은 길이 구간과 비교해 제안 카드에 붙인다.
import { upstreamOf } from '../ocs/gate.js';
import { createSim } from '../kernel/index.js';
import { baseOf } from '../config/parallel.js';

const NAME = { C01: '공급·키팅', C02: '안착·보정', C03: '가접·본용접', C04: '실링', C05: '해밍', C06: '정밀 장착', C07: '검사', C08: '재작업', C09: '양품·출하' };
// 병렬 2호기(What-if C03B)는 공정 이름 + 호기
const nameOf = (id) => NAME[id] ?? (NAME[baseOf(id)] ? `${NAME[baseOf(id)]} ${String(id).slice(3)}호기` : '');

export function createAgent(K) {
  const m = K.m, O = m.cfg.ops, A = m.agent;
  const S = (sec) => Math.round(sec * 1000);
  const cool = (key, sec) => { const last = A.cool[key] ?? -1e15; if (m.now - last < S(sec)) return false; A.cool[key] = m.now; return true; };
  const open = (key) => A.proposals.some((p) => p.key === key && (p.status === 'PENDING' || p.status === 'APPROVED'));

  // KPI 구간 기록 (1분마다) — 결과 비교용
  function sample() {
    const last = A.hist[A.hist.length - 1];
    if (last && m.now - last.t < 60000) return;
    A.hist.push({ t: m.now, shipped: m.stats.shipped, ng: m.stats.ng, scrapped: m.stats.scrapped, released: m.stats.released });
    if (A.hist.length > 600) A.hist.shift();
  }
  const at = (t) => { let h = A.hist[0]; for (const x of A.hist) { if (x.t > t) break; h = x; } return h; };

  // 트윈: 지금 상태를 복제해 대안별로 N분 앞을 돌려 본다 (Agent 끈 상태)
  function twin(actions) {
    const snap = structuredClone(m);
    snap.agent.disabled = true;
    const s = createSim({ snapshot: snap });
    for (const c of actions) s.command({ ...c, source: 'twin' });
    const b = { shipped: snap.stats.shipped, ng: snap.stats.ng, faults: snap.stats.faults, halts: snap.stats.amrHalts };
    s.advanceTo(m.now + S(O.twinMin * 60));
    const S2 = s.model.stats;   // 로그는 최근 일부만 보관 → 누적 카운터로 셈
    return { shipped: S2.shipped - b.shipped, ng: S2.ng - b.ng, faults: S2.faults - b.faults, halts: S2.amrHalts - b.halts };
  }

  function propose(p) {
    const prop = { id: `AG-${String(++A.seq).padStart(3, '0')}`, t: m.now, status: 'PENDING', decidedBy: null, tDecided: null, cmdIds: [], review: null, ...p };
    for (const o of prop.options) if (o.twin !== false) o.twin = twin(o.actions);
    A.proposals.push(prop); if (A.proposals.length > 200) A.proposals.shift();
    K.log('AGENT_PROPOSAL', { id: prop.id, rule: prop.rule, cell: prop.cell ?? null, rec: prop.recommended });
    if (A.mode === 'auto') decide(prop.id, 'approve', prop.recommended, 'agent(자동)');
    return prop;
  }

  // 제안의 전제가 아직 맞는지 — 늦게 승인해 상황과 맞지 않는 조치가 나가지 않게 (P9 SC-6에서 발견)
  function stillValid(p) {
    const c = p.cell ? m.cells[p.cell] : null, a = p.amr ? m.amrs[p.amr] : null;
    switch (p.rule) {
      case 'R-EQ1': return !!c.warn && !c.fault && !c.stopped && !c.maint;
      case 'R-EQ2': return c.stopped && c.awaitResume && !c.maint && !c.fault;
      case 'R-EQ3': return c.holdOut;
      case 'R-QA1': case 'R-QA3': return !c.stopped && !c.maint;
      case 'R-LG1': return p.key.startsWith('LG1') ? !!a.halt && !a.excluded : !a.excluded && !a.halt && !a.charging;
      default: return true;
    }
  }
  function expire(p) {
    p.status = 'EXPIRED'; p.tDecided = m.now; p.why = '상황 변경 — 제안 전제가 사라짐';
    K.log('AGENT_EXPIRED', { id: p.id, rule: p.rule });
  }

  function decide(id, decision, optionKey = null, by = 'operator') {
    const p = A.proposals.find((x) => x.id === id);
    if (!p || p.status !== 'PENDING') return { ok: false, why: '대기 중인 제안 아님' };
    if (decision === 'approve' && !stillValid(p)) { expire(p); return { ok: false, why: p.why }; }
    p.decidedBy = by; p.tDecided = m.now;
    if (decision !== 'approve') { p.status = 'REJECTED'; K.log('AGENT_REJECTED', { id, by }); A.cool[p.key] = m.now; return { ok: true }; }
    const opt = p.options.find((o) => o.key === (optionKey ?? p.recommended));
    p.chosen = opt.key; p.status = 'APPROVED';
    K.log('AGENT_APPROVED', { id, option: opt.key, by });
    if (!opt.actions.length) { p.status = 'EXECUTED'; startReview(p); return { ok: true }; }
    const recs = K.ocs.submit(opt.actions, 'agent', p.id);
    p.cmdIds = recs.map((r) => r.id);
    if (recs.some((r) => r.state === 'REJECTED')) { p.status = 'FAILED'; p.why = recs.find((r) => r.state === 'REJECTED').why; }
    return { ok: p.status !== 'FAILED', why: p.why };
  }

  function onCommandDone(rec) {
    const p = rec.proposalId && A.proposals.find((x) => x.id === rec.proposalId);
    if (!p || p.status !== 'APPROVED') return;
    const recs = p.cmdIds.map((id) => m.ocs.cmds.find((c) => c.id === id)).filter(Boolean);
    if (recs.some((r) => r.state === 'REJECTED')) { p.status = 'FAILED'; p.why = recs.find((r) => r.state === 'REJECTED').why; return; }
    if (recs.every((r) => r.state === 'DONE')) { p.status = 'EXECUTED'; startReview(p); K.log('AGENT_EXECUTED', { id: p.id }); }
  }

  function startReview(p) {
    const w = S(O.reviewMin * 60), b0 = at(m.now - w), b1 = at(m.now);
    p.review = { window: O.reviewMin, before: { shipped: b1.shipped - b0.shipped, ng: b1.ng - b0.ng, span: (b1.t - b0.t) / 60000 }, after: null };
    K.after(w, 'AGENT_REVIEW', { id: p.id }, 7);
  }
  function onReview(_K, { id }) {
    const p = A.proposals.find((x) => x.id === id);
    if (!p?.review) return;
    const b0 = at(p.tDecided ?? p.t);
    p.review.after = { shipped: m.stats.shipped - b0.shipped, ng: m.stats.ng - b0.ng, span: (m.now - b0.t) / 60000 };
    K.log('AGENT_REVIEW', { id });
  }

  // ── 규칙 ─────────────────────────────
  function tick() {
    if (A.disabled) return;
    K.after(S(O.agentTickS), 'AGENT_TICK', {}, 7);
    sample();
    for (const p of A.proposals) if (p.status === 'PENDING' && !stillValid(p)) expire(p);
    const W = m.cfg.faults.warnTypes;
    for (const c of Object.values(m.cells)) {
      if (c.role !== 'process') continue;
      const id = c.id, up = upstreamOf(id), wt = c.warn && W[c.warn.code];
      // R-EQ1 설비 이상(경고) — IMG-5: "용접 셀 일시 정지 · 미처리 물량은 C02에서 대기 후 재개"
      if (c.warn && !wt?.silent && !c.stopped && !c.maint && !open(`EQ1:${id}`) && cool(`EQ1:${id}:${c.warn.since}`, 1e9)) {
        propose({
          key: `EQ1:${id}`, rule: 'R-EQ1', cell: id, severity: 'alarm',
          title: `설비 이상 발생 (${id} ${nameOf(id)})`, obs: `${wt?.label ?? c.warn.code} 감지 · 방치 시 ${Math.round(m.cfg.faults.warnEscalateS)}초 뒤 고장 전이 · 결함률 ×${wt?.defectMul ?? 1}`,
          analysis: `${id} 작업 중단 시 ${up ?? '상류'} 이후 흐름 정지. 계속 운전하면 불량·고장 위험`,
          options: [
            { key: 'A', label: `${id} 일시 정지 · 미처리 물량은 ${up}에서 대기 · 정비 후 재개`, actions: [{ code: 'CELL_STOP', target: id }, ...(up && up !== 'C01' ? [{ code: 'FEED_HOLD', target: up }] : []), { code: 'MAINT', target: id }] },
            { key: 'B', label: `${id} 감속 운전 75% (정비 없이 계속)`, actions: [{ code: 'CELL_SPEED', target: id, arg: 0.75 }] },
            { key: 'C', label: '조치 없이 계속 운전', actions: [] },
          ],
          recommended: 'A',
        });
      }
      // R-EQ2 재개 — 정비 완료·고장 수리 후 재개를 기다리는 셀만 (운영자가 일부러 세운 셀은 건드리지 않음)
      if (c.stopped && c.awaitResume && !c.maint && !c.fault && !c.warn && m.now - c.since > 3000 && !open(`EQ2:${id}`) && cool(`EQ2:${id}`, 60)) {
        const actions = [{ code: 'CELL_RESUME', target: id }];
        if (up && m.cells[up]?.holdOut) actions.push({ code: 'FEED_RESUME', target: up });
        propose({
          key: `EQ2:${id}`, rule: 'R-EQ2', cell: id, severity: 'info',
          title: `${id} ${nameOf(id)} 재개 가능`, obs: `${id} 정지 상태 · 설비 이상·경고·정비 없음`,
          analysis: `재개하면 ${up ?? '상류'} 대기 물량부터 흐름 회복`,
          options: [{ key: 'A', label: `${id} 재개${actions.length > 1 ? ` · ${up} 배출 재개` : ''}`, actions, twin: false }],
          recommended: 'A',
        });
      }
    }
    // R-LG1 AMR 이송 지연·배터리 부족 (SC-3) — 탑재형이라 실은 제품은 다른 AMR로 옮길 수 없음 → 재배차 = 다음 투입부터 다른 AMR 사용
    const HC = m.cfg.amrOps.haltCodes, avail = Object.values(m.amrs).filter((a) => !a.excluded && !a.halt).length;
    const capOf = (n) => Math.min(m.cfg.wipCap, n - m.cfg.amr.reserve);
    for (const a of Object.values(m.amrs)) {
      if (a.halt && !a.excluded && !open(`LG1:${a.id}`) && cool(`LG1:${a.id}:${a.halt.since}`, 1e9)) {
        const at = a.halt.at, waiting = Object.values(m.amrs).filter((x) => x.state === 'BLOCKED' || (x.state === 'MOVING' && x.to === at)).length;
        propose({
          key: `LG1:${a.id}`, rule: 'R-LG1', cell: m.cells[at] ? at : null, amr: a.id, severity: 'alarm',
          title: `AMR 이송 지연 (${a.id} 정지 · ${at})`,
          obs: `${HC[a.halt.code]?.label ?? a.halt.code} · ${a.woId ? `${a.woId} 운반 중` : '빈 AMR'} · 자동 복구까지 ${Math.round((a.halt.until - m.now) / 1000)}초 · 대기 AMR ${waiting}대`,
          analysis: `${at} 도착 지연 → 셀 비어 있음, 뒤 AMR 대기 증가. ${HC[a.halt.code]?.recurS ? `점검 없이 복구하면 ${Math.round(HC[a.halt.code].recurS / 60)}분 뒤 재발 위험` : '일시 장애'} · 가용 AMR ${avail}대(WIP 상한 ${capOf(avail)})`,
          options: [
            { key: 'A', label: `${a.id} 복구 후 운행 제외 → C10 점검 ${Math.round(m.cfg.amrOps.inspectS / 60)}분 · 다음 투입은 다른 AMR로 재배차`, actions: [{ code: 'AMR_EXCLUDE', target: a.id, arg: 'inspect' }] },
            { key: 'B', label: '자동 복구만 기다림 (조치 없음)', actions: [] },
          ],
          recommended: 'A',
        });
      }
      const soc = K.fleet.socNow(a);
      if (!a.halt && !a.excluded && !a.charging && soc < m.cfg.battery.mustCharge && !open(`LG2:${a.id}`) && cool(`LG2:${a.id}`, 600)) {
        propose({
          key: `LG2:${a.id}`, rule: 'R-LG1', amr: a.id, severity: 'warn',
          title: `AMR 배터리 부족 (${a.id} SOC ${Math.round(soc)}%)`,
          obs: `SOC ${Math.round(soc)}% < 필수 충전 ${m.cfg.battery.mustCharge}% · ${a.woId ? `${a.woId} 운반 중` : a.state}`,
          analysis: `지금 기준으로는 SOC ${m.cfg.battery.releaseNeed}%만 넘으면 다시 투입됨 → 짧은 충전·재방전 반복. 운행 제외하면 완충 뒤 복귀`,
          options: [
            { key: 'A', label: `${a.id} 운반 마치면 운행 제외 → 충전 우선 (완충 뒤 자동 복귀)`, actions: [{ code: 'AMR_EXCLUDE', target: a.id, arg: 'charge' }] },
            { key: 'B', label: '기존 충전 규칙대로 (조치 없음)', actions: [] },
          ],
          recommended: 'A',
        });
      }
    }
    // R-EQ3 배출 보류만 남은 셀 — 하류 셀이 모두 정상인데 보류가 풀리지 않음 (예: 재개 제안이 보류 전에 만들어짐)
    for (const c of Object.values(m.cells)) {
      if (c.role !== 'process' || !c.holdOut || open(`EQ3:${c.id}`)) continue;
      const dn = Object.values(m.cells).filter((x) => upstreamOf(x.id) === c.id);
      if (!dn.every((x) => !x.stopped && !x.maint && !x.fault) || !cool(`EQ3:${c.id}`, 60)) continue;
      propose({
        key: `EQ3:${c.id}`, rule: 'R-EQ3', cell: c.id, severity: 'info',
        title: `${c.id} ${nameOf(c.id)} 배출 보류 해제 가능`, obs: `${c.id} 배출 보류 중 · 하류 ${dn.map((x) => x.id).join('·')} 정상 운전`,
        analysis: '보류 원인이 해소됨 — 해제하면 대기 물량이 다시 흐름',
        options: [{ key: 'A', label: `${c.id} 배출 재개`, actions: [{ code: 'FEED_RESUME', target: c.id }], twin: false }],
        recommended: 'A',
      });
    }
    // R-QA1 검사 NG 증가 → 결함 코드로 원인 셀 추정 → 정비(노즐 클리닝·재보정) 제안
    const fresh = Math.min(m.logN - A.logN, m.log.length);
    A.logN = m.logN;
    for (const e of m.log.slice(m.log.length - fresh)) {
      if (e.type === 'INSPECT_RESULT' && !e.rework) { A.ngWin.push(e.qc === 'ok' ? null : e.defects[0] ?? '?'); if (A.ngWin.length > O.ngWindow) A.ngWin.shift(); }
      // R-QA3 재료: 셀 안 확인에서 결함 발견(현장 보정·보정 불가·HOLD) — 원인 셀별로 기록 (P11 이후)
      if (e.type === 'CELL_CHECK' && ['FIX', 'NOFIX', 'HOLD'].includes(e.state)) for (const code of e.defects) (A.qa3 ??= []).push({ t: e.t, cell: e.cell, code });
    }
    A.qa3 = (A.qa3 ?? []).filter((x) => m.now - x.t <= O.qa3WindowMin * 60000);
    const ngs = A.ngWin.filter(Boolean);
    if (A.ngWin.length >= O.ngWindow && ngs.length / A.ngWin.length >= O.ngRate) {
      const cnt = {}; for (const c of ngs) cnt[c] = (cnt[c] ?? 0) + 1;
      const [code, n] = Object.entries(cnt).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
      // 원인 추정은 근거가 충분할 때만: 주 결함이 2건 이상이고 NG의 60% 이상 (동률·산발 NG로 단정하지 않음)
      const sure = n >= 2 && n / ngs.length >= 0.6;
      const cell = m.cfg.defects[code]?.cell, c = sure && cell && m.cells[cell];
      if (c && !c.stopped && !c.maint && !open(`QA1:${cell}`) && cool(`QA1:${cell}`, O.qaCoolMin * 60)) {
        const fix = { C04: '노즐 클리닝', C03: '팁 드레싱·전류 점검', C05: '롤러·앤빌 점검', C06: '너트러너 재보정', C02: '로케이터 재보정' }[cell] ?? '정비';
        propose({
          key: `QA1:${cell}`, rule: 'R-QA1', cell, severity: 'warn',
          title: `검사 NG 증가 — 원인 추정 ${cell} ${nameOf(cell)}`, obs: `최근 ${A.ngWin.length}대 중 NG ${ngs.length}대 (${Math.round((100 * ngs.length) / A.ngWin.length)}%) · 주 결함 ${code} ${m.cfg.defects[code].label} ${n}건`,
          analysis: `결함 ${code}의 원인 공정은 ${cell} — 설비 경고는 없지만 품질 저하 (센서로 안 잡히는 이상 추정)`,
          options: [
            { key: 'A', label: `${cell} 일시 정지 · ${fix} · 정비 후 재개`, actions: [{ code: 'CELL_STOP', target: cell }, { code: 'MAINT', target: cell }] },
            { key: 'B', label: '조치 없이 계속 (C08 재작업으로 흡수)', actions: [] },
          ],
          recommended: 'A',
        });
        A.ngWin = [];
      }
    }
    // R-QA3 같은 셀에서 셀 안 확인 결함이 반복 (현장 보정으로 계속 메우는 중) → 공정 이상 추정 → 원인 셀 정비 제안
    const byCell = {}; for (const x of A.qa3) (byCell[x.cell] ??= []).push(x);
    for (const [cell, xs] of Object.entries(byCell)) {
      const c = m.cells[cell];
      if (xs.length < O.qa3Count || !c || c.stopped || c.maint || open(`QA3:${cell}`) || !cool(`QA3:${cell}`, O.qaCoolMin * 60)) continue;
      const cnt = {}; for (const x of xs) cnt[x.code] = (cnt[x.code] ?? 0) + 1;
      const [code, n] = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
      const fix = { C04: '노즐 클리닝', C03: '팁 드레싱·전류 점검', C05: '롤러·앤빌 점검', C06: '너트러너 재보정', C02: '로케이터 재보정', C01: '카트 위치·그리퍼 점검' }[cell] ?? '정비';
      propose({
        key: `QA3:${cell}`, rule: 'R-QA3', cell, severity: 'warn',
        title: `셀 안 확인 결함 반복 — ${cell} ${nameOf(cell)}`, obs: `최근 ${O.qa3WindowMin}분 셀 안 확인 결함 ${xs.length}건 · 주 결함 ${code} ${m.cfg.defects[code]?.label ?? ''} ${n}건 (현장 보정으로 메우는 중)`,
        analysis: `같은 셀에서 결함이 반복 → 사이클 증가·유출 위험. 설비 상태(${fix} 대상) 이상 추정`,
        options: [
          { key: 'A', label: `${cell} 일시 정지 · ${fix} · 정비 후 재개`, actions: [{ code: 'CELL_STOP', target: cell }, { code: 'MAINT', target: cell }] },
          { key: 'B', label: '조치 없이 계속 (현장 보정으로 흡수)', actions: [] },
        ],
        recommended: 'A',
      });
      A.qa3 = A.qa3.filter((x) => x.cell !== cell);
    }
  }

  return { decide, onCommandDone, handlers: { AGENT_TICK: () => tick(), AGENT_REVIEW: onReview } };
}
