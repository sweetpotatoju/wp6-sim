// OCS — 운영 명령의 수명주기를 관리한다 (docs/06 4절). DOM 없음, 상태는 모델(m.ocs)에 plain data.
//   SUBMITTED → (게이트) → SENT → (수신 확인 지연) → EXEC → DONE / REJECTED
// 명령은 커널 이벤트(OCS_EXEC)로 실행되므로 시드 재현성이 유지된다.
import { validate, CMD_LABEL } from './gate.js';

export function createOcs(K, exec) {
  const m = K.m;
  const pendingCmds = () => m.ocs.cmds.filter((c) => c.state === 'SENT').map((c) => c.cmd);

  // cmds: 하나 또는 묶음(같은 시각 순서대로 실행). source: manual | agent | scenario | system
  // 묶음은 원자적: 하나라도 게이트에서 거절되면 전부 거절 (예: 정지는 거절됐는데 상류 보류·정비만 실행되는 일 방지 — P9)
  function submit(cmds, source = 'manual', proposalId = null) {
    const list = Array.isArray(cmds) ? cmds : [cmds], batch = [];
    const gates = list.map((cmd) => { const g = validate(m, cmd, [...pendingCmds(), ...batch]); if (g.ok) batch.push(cmd); return g; });
    const failed = list.findIndex((_, i) => !gates[i].ok), ok = failed < 0;
    return list.map((cmd, i) => {
      const gate = gates[i], why = gate.ok ? (ok ? null : `묶음 중 ${CMD_LABEL[list[failed].code] ?? list[failed].code} 거절 → 함께 취소`) : gate.why;
      const rec = { id: `CMD-${String(++m.ocs.seq).padStart(4, '0')}`, cmd: { ...cmd }, label: CMD_LABEL[cmd.code] ?? cmd.code, source, proposalId, t: m.now, state: ok ? 'SENT' : 'REJECTED', gate: gate.steps, why, alt: gate.alt ?? null, tDone: null };
      m.ocs.cmds.push(rec); if (m.ocs.cmds.length > 300) m.ocs.cmds.shift();
      K.log(ok ? 'OCS_SENT' : 'OCS_REJECT', { cmd: rec.id, code: cmd.code, target: cmd.target ?? null, source, why });
      if (ok) K.after(Math.round(m.cfg.ops.ackS * 1000), 'OCS_EXEC', { id: rec.id }, 3);
      return rec;
    });
  }

  function onExec(_K, { id }) {
    const rec = m.ocs.cmds.find((c) => c.id === id);
    if (!rec || rec.state !== 'SENT') return;
    rec.state = 'EXEC';
    const r = exec({ ...rec.cmd, source: rec.source });
    rec.state = r.ok ? 'DONE' : 'REJECTED'; rec.tDone = m.now;
    if (!r.ok) rec.why = r.why;
    K.log('OCS_DONE', { cmd: rec.id, ok: r.ok });
    K.agent?.onCommandDone?.(rec);
  }

  return { submit, handlers: { OCS_EXEC: onExec } };
}
