// 운영자 행동 가정 (시뮬레이션 밖 — 테스트·비교·장시간 실행용). DOM 없음.
// v4: HOLD는 시스템이 자동으로 처분하지 않는다. 이 도우미는 "운영자가 delayS초 뒤 QDE 추천 선택지로 판정한다"는 가정을
// OCS 명령 QDE_DISPOSITION(게이트 경유)으로 흉내 낸다 — SC-6의 '운영자 3분 뒤 승인'과 같은 성격의 가정.
export function judgeHolds(sim, delayS = 600, source = 'operator(가정)') {
  const m = sim.model, sent = new Set(m.ocs.cmds.filter((c) => c.state === 'SENT' && c.cmd.code === 'QDE_DISPOSITION').map((c) => c.cmd.target));
  const out = [];
  for (const p of Object.values(m.products)) {
    if (p.qc !== 'hold' || sent.has(p.woId) || m.now - (p.holdSince ?? m.now) < delayS * 1000) continue;
    const o = p.qde?.options?.find((x) => x.recommended && x.ok) ?? { kind: 'SCRAP' };
    const [r] = sim.ocs.submit({ code: 'QDE_DISPOSITION', target: p.woId, arg: o.kind === 'RETURN' ? `RETURN:${o.to}` : o.kind }, source);
    out.push(r);
  }
  return out;
}

// until(ms)까지 stepMs 간격으로 진행하며 HOLD를 판정 (holdDelayS = null이면 판정하지 않음 — 무응답)
export function runWithOperator(sim, untilMs, { stepMs = 5000, holdDelayS = 600 } = {}) {
  for (let t = Math.ceil((sim.now + 1) / stepMs) * stepMs; t < untilMs; t += stepMs) {
    if (sim.advanceTo(t) === false) return sim;
    if (holdDelayS != null) judgeHolds(sim, holdDelayS);
  }
  sim.advanceTo(untilMs);
  return sim;
}
