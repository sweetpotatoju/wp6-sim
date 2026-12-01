// 셀 상세 패널 — 모델을 읽기만 한다. 전체 화면과 같은 시뮬레이션 상태(docs/08 2절).
import { equipOf } from '../config/cells.js';
import { frameOf } from '../config/layout.js';
import { baseOf } from '../config/parallel.js';

const STATE_KO = { IDLE: '대기', BUSY: '작업 중', DONE: '배출 대기', BLOCKED: '막힘 (다음 셀 대기)', FAULT: '설비 이상', STOPPED: '정지 중', MAINT: '정비 중', WAIT_MAT: '자재·랙 대기 (지게차)' };
const STAGE_KO = { RELEASED: '투입', KITTED: '키팅 완료', LOCATED: '안착·보정 완료', WELDED: '용접 후', SEALED: '실링 후', HEMMED_ON_HEMJIG: '해밍 중(해밍 지그)', HEMMED: '해밍 후', MOUNTED: '장착 완료', INSPECTED: '검사 완료' };
const TOOL_KO = { vacuum: '진공 패널 그리퍼', finger: '핑거 그리퍼', pusher: '푸셔·클램프 툴', measure: '측정 헤드', spotgun: '서보 스폿 용접건', nozzle: '실링 노즐', camera: '비드 검사 카메라', nutrunner: '너트러너', hemroller: '해밍 롤러 (C05 롤러 해밍 · C08 터치업)' };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const sec = (ms) => `${(ms / 1000).toFixed(1)}s`;

export function cellDetailHTML(m, id, t) {
  const f = frameOf(id), c = m.cells[id], eq = equipOf(baseOf(id), m.cfg.hemEquip);
  let body = '';
  if (id === 'QHZ') {   // 품질 보류(QH)·격리(QZ) 구역 (P12·P13)
    const rows = Object.values(m.qh).map((s) => { const a = s.amr && m.amrs[s.amr], p = a?.productId && m.products[a.productId]; return `<tr><td>${s.id}</td><td>${a ? a.id : s.reservedBy ? `(${s.reservedBy} 도착 예정)` : '-'}</td><td>${p ? p.woId : ''}</td><td>${p ? (p.qc === 'hold' ? `<b class="bad">보류 ${Math.round((t - (p.holdSince ?? t)) / 60000)}분</b>` : `대기 → ${esc(a.nextDest ?? '')}`) : ''}</td></tr>`; }).join('');
    body += `<p>QH 품질 보류 ${Object.keys(m.qh).length}칸 (외부 설정 quality.qhSlots) · HOLD는 운영자 판정 전까지 유지 · ${m.cfg.quality.holdAlarmMin}분 무응답 경보</p><table><tr><th>칸</th><th>AMR</th><th>WO</th><th>상태</th></tr>${rows}</table>`;
    body += `<p>QZ 격리 하역 리프트 (시연용 가정 설비): ${m.qz.unload ? `${m.qz.unload.wo} 하역 중 ${Math.round(Math.max(0, m.qz.unload.t0 + m.qz.unload.ms - t) / 1000)}초` : m.qz.reservedBy ? `${m.qz.reservedBy} 도착 예정` : '대기'} · 격리 누계 ${m.stats.scrapped}</p>`;
  } else if (id === 'JCS') {
    body += `<p>보조 설비 (C01~C10에 포함되지 않음) · 위치는 시연용 가정</p><p>현재: ${m.jcs.amr ? `${m.jcs.amr} ${m.amrs[m.jcs.amr].state === 'SWAP' ? '변형지그 교체 중' : '대기'}` : '비어 있음'}</p>`;
    const rack = Object.values(m.fixtures).filter((x) => x.rack).map((x) => x.id);
    body += `<p>보관 랙: ${rack.length ? rack.join(', ') : '없음'} · 교체 ${m.stats.swaps}회</p>`;
  } else if (c.role === 'amr-depot') {
    const slots = Object.values(m.depot);
    body += `<table><tr><th>칸</th><th>AMR</th><th>SOC</th><th>상태</th></tr>${slots.map((s) => { const a = s.amr && m.amrs[s.amr]; return `<tr><td>${s.id.slice(4)}${s.charger ? ' ⚡' : ''}</td><td>${a ? a.id : s.reservedBy ? `(${s.reservedBy} 도착 예정)` : '-'}</td><td>${a ? `${Math.round(a.soc)}%` : ''}</td><td>${a ? (a.charging ? '충전 중' : '대기') : ''}</td></tr>`; }).join('')}</table>`;
  } else {
    const amr = c.slot ? m.amrs[c.slot] : null, p = amr?.productId ? m.products[amr.productId] : null;
    const util = ((c.acc.BUSY ?? 0) + (c.state === 'BUSY' ? t - c.since : 0)) / Math.max(1, t);
    body += `<p class="st st-${c.state}">${STATE_KO[c.state] ?? c.state}${c.fault ? ` · ${esc(c.fault.code)}` : ''}${c.warn ? ` · ⚠ ${esc(c.warn.code)}` : ''}</p>`;
    // 셀 안 품질 확인 상태 (P11·P13, docs/15 2절)
    const CK = { WORK: '작업 수행', CHECK: '작업 결과 확인', OK: '정상 완료', FIX: '현장 보정', NOFIX: '현장 보정 불가 → C07 판단', HOLD: 'HOLD · 상위 판단 요청' };
    if (c.check) body += `<p>품질 확인 <span class="qc-state ${c.check.state}">${CK[c.check.state] ?? c.check.state}</span> <span class="muted">${c.check.wo ?? ''}${c.check.defects?.length ? ` · ${c.check.defects.join(', ')}` : ''}</span></p>`;
    body += `<p>${amr ? `AMR ${amr.id} · ${amr.woId ?? '빈 차'}` : (c.reservedBy && m.amrs[c.reservedBy]?.halt ? `<b class="bad">⛔ ${c.reservedBy} 도착 직후 정지 (${m.amrs[c.reservedBy].woId ?? '빈 차'})</b>` : c.reservedBy ? `${c.reservedBy} 진입 중` : 'AMR 없음')}${p ? ` · ${p.type === 'HOOD' ? '후드' : '도어'} · ${STAGE_KO[p.stage] ?? p.stage}${p.reworkCount ? ` · 재작업 ${p.reworkCount}회` : ''}` : ''}</p>`;
    body += `<p class="muted">처리 ${c.processed}대 · 가동률 ${(util * 100).toFixed(0)}%</p>`;
    const op = c.op;
    if (op) {
      body += `<h4>작업 시퀀스 (${op.id})</h4><ol class="steps">${op.steps.map((s, i) => {
        const cls = i < op.idx ? 'done' : i === op.idx ? 'now' : '';
        const left = i === op.idx ? ` · 남은 ${sec(op.remaining ?? Math.max(0, op.stepT1 - t))}${op.remaining != null ? ' (정지)' : ''}` : ` · ${sec(s.ms)}`;
        return `<li class="${cls}${s.minor ? ' minor' : ''}">${esc(s.name)}<span>${left}</span></li>`;
      }).join('')}</ol>`;
    } else if (c.lastOp) body += `<p class="muted">마지막 작업 ${c.lastOp.woId} · ${sec(c.lastOp.t1 - c.lastOp.t0)}</p>`;
  }
  if (eq.robots.length) body += `<h4>로봇</h4><ul>${eq.robots.map((r) => `<li>${r.id} · 6축 (배율 ${r.scale}) · ${(r.tools ?? [r.tool]).map((k) => TOOL_KO[k] ?? k).join(' ↔ ')}${r.tools ? ' (툴 체인저)' : ''}${r.assumed2nd ? ' · <i>시연용 가정</i>' : ''}</li>`).join('')}</ul><p class="muted">동작: 해석적 6축 IK로 작업 단계 시각에 맞춰 재생 (도달 범위·관절 한계 검사, 충돌·동역학 미해석).</p>`;
  if (eq.equip.length) body += `<h4>설비</h4><ul>${eq.equip.map((e) => `<li>${esc(e.label)}</li>`).join('')}</ul>`;
  // 셀 공간 (P14-A): footprint · 설비 수 · 안전·정비 · 출처
  const sp = f.space;
  if (sp) body += `<h4>셀 공간</h4><p class="muted">${f.w ?? sp.w} × ${f.d ?? sp.d} m · 로봇 ${eq.robots.length} · 설비 ${eq.equip.length} · 안전 거리 ${sp.clearance ?? '-'} m · 정비 접근 ${sp.maint ? `${sp.maint.sides.join('·')} ${sp.maint.width} m` : '-'}${sp.dock ? ` · 도킹 ${sp.dock.w} × ${sp.dock.d} m` : ''}<br>${esc(sp.note ?? '')} · <b>${sp.src}</b> (시연용 가정 치수)</p>`;
  return `<div class="cd-head"><b>${id}</b> ${esc(f.name)} <button type="button" data-close>✕</button></div>${f.sub ? `<p class="muted">${esc(f.sub)}</p>` : ''}${body}`;
}
