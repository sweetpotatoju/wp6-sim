// 결과 리포트 (C-11) — KPI · 생산지시 · 품질 판단 기록 · OCS 명령 · Agent 제안 · 추이를 CSV / 독립 HTML로. DOM 없음 (화면 버튼·테스트 공용).
// 모든 수치는 공정시간 출처(basis)와 함께 내보낸다 — 실측이 없으면 "시연용 추정".
import { trendPoints, trendSvg, trendTable, TREND_SERIES, hhmm } from './trend.js';
import { KIND_KO } from '../quality/qde.js';

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (head, rows) => '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';   // BOM: 엑셀 한글
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function reportData(sim, meta = {}) {
  const m = sim.model, k = sim.kpi();
  return {
    title: meta.title ?? 'WP6 시뮬레이션 결과', scenario: meta.scenario ?? '', mode: m.agent.mode, simTime: m.now, basis: k.basis,
    kpi: [
      ['출하', k.shipped], ['후드', k.shippedBy.HOOD ?? 0], ['도어', k.shippedBy.DOOR ?? 0], ['UPH', k.simH > 0.05 ? +k.uph.toFixed(1) : '-'],
      ['평균 WIP', +k.avgWip.toFixed(2)], ['평균 리드타임(초)', +k.avgLeadS.toFixed(0)], ['검사 NG', k.ng], ['재작업', k.reworks], ['격리', k.scrapped],
      ['특채', m.stats.accepted], ['보류 중', Object.values(m.products).filter((p) => p.qc === 'hold').length], ['셀 안 현장 보정', m.stats.inCell.fixed],
      ['설비 고장', m.stats.faults], ['AMR 정지', m.stats.amrHalts], ['JCS 교체', k.swaps], ['교착(복구)', k.deadlocks],
      ['부품 보충(지게차)', m.stats.supplyTrips ?? 0], ['출하 랙 반출(지게차)', m.stats.rackSwaps ?? 0],
    ],
    cells: Object.entries(k.cells).map(([id, c]) => [id, c.processed, Math.round(c.util * 100), Math.round(c.blocked * 100), Math.round(c.down * 100)]),
    lots: k.lots.map((l) => [l.id, l.type, l.qty, l.done, l.scrapped, l.state]),
    qde: m.qdeLog.map((r) => [hhmm(r.t), r.wo, r.at, KIND_KO[r.kind] ?? r.kind, r.to ?? '', r.reason]),
    ocs: m.ocs.cmds.map((c) => [hhmm(c.t), c.id, c.label, c.cmd.target ?? '', typeof c.cmd.arg === 'number' ? c.cmd.arg : c.cmd.arg ?? '', c.source, c.state, c.why ?? '']),
    agent: m.agent.proposals.map((p) => [hhmm(p.t), p.id, p.rule, p.title, p.status, p.chosen ?? '', p.decidedBy ?? '']),
    alarms: m.alarms.map((a) => [hhmm(a.t), a.wo, a.text, a.closed ? '닫힘' : '열림']),
    trend: trendPoints(m),
  };
}

export function reportCsv(sim, meta) {
  const d = reportData(sim, meta), basis = [`# ${d.title} · ${d.scenario} · 시뮬레이션 ${hhmm(d.simTime)} · 공정시간 ${d.basis.label}`];
  return {
    'kpi.csv': csv(['항목', '값'], [[basis[0], ''], ...d.kpi, ...d.cells.map((c) => [`${c[0]} 처리/가동률%/막힘%/고장%`, c.slice(1).join(' / ')])]),
    'quality.csv': csv(['시각', 'WO', '위치', '처분', '목적지', '근거'], d.qde),
    'ocs.csv': csv(['시각', 'ID', '명령', '대상', '인자', '출처', '상태', '사유'], d.ocs),
    'agent.csv': csv(['시각', 'ID', '규칙', '제목', '상태', '선택', '결정'], d.agent),
    'trend.csv': csv(['시각', ...TREND_SERIES.map((s) => s.label), '누적 출하', '누적 NG'], d.trend.map((p) => [hhmm(p.t), ...TREND_SERIES.map((s) => +p[s.key].toFixed(2)), p.shipped, p.ng])),
  };
}

export function reportHtml(sim, meta) {
  const d = reportData(sim, meta), tbl = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${head.length}">없음</td></tr>`}</tbody></table>`;
  const charts = TREND_SERIES.map((s) => trendSvg(d.trend, s, { w: 640, h: 120, ink: '#52514e', grid: '#e4e2dc', color: '#2a78d6' })).join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(d.title)}</title>
<style>body{font:13px/1.5 'Malgun Gothic','Segoe UI',sans-serif;color:#1c1f24;background:#fcfcfb;margin:24px auto;max-width:960px;padding:0 16px}h1{font-size:20px}h2{font-size:15px;margin-top:24px;border-bottom:1px solid #e4e2dc;padding-bottom:4px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #e4e2dc;padding:3px 6px;text-align:left;vertical-align:top}th{color:#52514e;font-weight:600}.est{display:inline-block;border:1px solid #c98500;color:#8a5a00;border-radius:8px;padding:0 8px;font-size:11px}.kpi{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.kpi div{border:1px solid #e4e2dc;border-radius:6px;padding:6px 8px}.kpi b{display:block;font-size:18px}</style></head><body>
<h1>${esc(d.title)}</h1><p>${esc(d.scenario)} · 운영 방식 ${d.mode === 'auto' ? '자동' : '수동'} · 시뮬레이션 시각 ${hhmm(d.simTime)} (08:00 시작) · <span class="est">${esc(d.basis.label)}</span></p>
<p>모든 시간·치수·판단 기준은 시연용 가정(DEMO_PLACEHOLDER)이며 실제 제조 사양이 아닙니다. Agent는 규칙 기반(AI 추론 아님), 모든 명령은 OCS 게이트 경유.</p>
<h2>KPI</h2><div class="kpi">${d.kpi.map(([k, v]) => `<div>${esc(k)}<b>${esc(v)}</b></div>`).join('')}</div>
<h2>추이 (1분 샘플)</h2>${charts}<details><summary>표로 보기</summary>${trendTable(d.trend, 60)}</details>
<h2>셀</h2>${tbl(['셀', '처리', '가동률%', '막힘%', '고장%'], d.cells)}
<h2>생산지시</h2>${tbl(['로트', '제품', '수량', '완료', '격리', '상태'], d.lots)}
<h2>품질 판단 (QDE)</h2>${tbl(['시각', 'WO', '위치', '처분', '목적지', '근거'], d.qde)}
<h2>HOLD 경보</h2>${tbl(['시각', 'WO', '내용', '상태'], d.alarms)}
<h2>Agent 제안</h2>${tbl(['시각', 'ID', '규칙', '제목', '상태', '선택', '결정'], d.agent)}
<h2>OCS 명령</h2>${tbl(['시각', 'ID', '명령', '대상', '인자', '출처', '상태', '사유'], d.ocs)}
</body></html>`;
}
