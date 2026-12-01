// What-if 결과 표시 (Phase 3) — 비교 차트(SVG 문자열)·표·독립 HTML 보고서. DOM 없음 (화면·테스트 공용).
// 모든 수치는 이벤트 시뮬레이션 실행값이다. 계산 추정은 회색 "계산 추정(참고)"으로만 따로 표시한다.
import { compareResults, describeDef, PROFILE_LABEL } from '../scenarios/whatif.js';
import { unitLabel } from '../config/parallel.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '-' : x.toFixed(d));
const pc = (x, d = 0) => (x == null ? '-' : `${(x * 100).toFixed(d)}%`);
const sp = (x, d = 1) => (x == null ? '-' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(d)}%`);

// 셀 시간 분해 범주 (kernel/analysis.js share) — 색은 범주 고정 (순위·필터와 무관)
export const CELL_PARTS = [
  { key: 'work', label: '정미 작업', color: '#4f9cf0' },
  { key: 'swap', label: 'AMR 교대 (출차·진입·도킹)', color: '#e0a03c' },
  { key: 'done', label: '배출·자재 대기', color: '#3bb39a', calc: (c) => Math.max(0, (c.self ?? 0) - (c.work ?? 0) - (c.swap ?? 0)) },
  { key: 'blocked', label: '막힘 (하류 대기)', color: '#d0628a' },
  { key: 'starved', label: '기아 (오는 AMR 없음)', color: '#5d6f89' },
  { key: 'down', label: '고장·정지·정비', color: '#8a6bd1' },
];
const partVal = (p, c) => (p.calc ? p.calc(c) : c[p.key] ?? 0);

export const TYPE_SHORT = { CELL_WORK: 'Cell 작업시간', AMR_TRANSPORT: 'AMR 운송·교대', WIP_LIMIT: 'WIP 부족', CONGESTION: '공정 간 적체', NONE: '뚜렷한 병목 없음' };
export const bnText = (b) => `${b.cell ? `${b.cell}${b.units > 1 ? `×${b.units}` : ''} ` : ''}${TYPE_SHORT[b.type] ?? b.label}${b.agree < b.n ? ` (시드 ${b.agree}/${b.n})` : ''}`;

// UPH 비교 — 가로 막대(평균) + 시드 편차 막대(±1 표준편차) + 시드별 점 + 기준선
export function uphChartSvg(results, baseIdx = 0, { width = 720 } = {}) {
  if (!results.length) return '';
  const rowH = 30, padL = 210, padR = 120, top = 26, h = top + results.length * rowH + 26;
  const max = Math.max(...results.flatMap((r) => [r.kpi.uph.mean + (r.kpi.uph.sd ?? 0), ...r.kpi.uph.values])) * 1.08 || 1;
  const x = (v) => padL + (v / max) * (width - padL - padR);
  const base = results[baseIdx];
  const ticks = niceTicks(max);
  let s = `<svg class="wf-chart" viewBox="0 0 ${width} ${h}" width="100%" role="img" aria-label="실험별 UPH 비교 (시뮬레이션 실행값)">`;
  for (const t of ticks) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${top - 6}" y2="${h - 22}" class="grid"/><text x="${x(t)}" y="${h - 8}" class="tick" text-anchor="middle">${t}</text>`;
  s += `<text x="${padL}" y="14" class="axis">UPH (대/시간) · 막대 = 시드 평균 · 선 = ±1 표준편차 · 점 = 시드별</text>`;
  results.forEach((r, i) => {
    const y = top + i * rowH, u = r.kpi.uph, isBase = i === baseIdx;
    const c = base && !isBase ? compareResults(base, r) : null;
    const tip = `${r.def.name}\nUPH ${f(u.mean, 2)} ± ${f(u.sd, 2)} (시드별 ${u.values.map((v) => f(v, 2)).join(' / ')})${c ? `\n기준 대비 ${sp(c.uph.pct)}` : '\n기준'}\n병목: ${bnText(r.bottleneck)}`;
    s += `<g class="row"><title>${esc(tip)}</title><rect x="0" y="${y}" width="${width}" height="${rowH}" class="hit"/>`;
    s += `<text x="${padL - 8}" y="${y + rowH / 2 + 4}" text-anchor="end" class="lbl${isBase ? ' base' : ''}">${esc(trunc(r.def.name, 26))}${isBase ? ' (기준)' : ''}</text>`;
    s += `<rect x="${padL}" y="${y + 7}" width="${Math.max(1, x(u.mean) - padL)}" height="${rowH - 14}" rx="3" class="${isBase ? 'bar-base' : 'bar'}"/>`;
    if (u.sd) s += `<line x1="${x(Math.max(0, u.mean - u.sd))}" x2="${x(u.mean + u.sd)}" y1="${y + rowH / 2}" y2="${y + rowH / 2}" class="err"/>`;
    for (const v of u.values) s += `<circle cx="${x(v)}" cy="${y + rowH / 2}" r="2.6" class="dot"/>`;
    s += `<text x="${x(Math.max(u.mean + (u.sd ?? 0), ...u.values)) + 8}" y="${y + rowH / 2 + 4}" class="val">${f(u.mean, 2)}${c ? ` <tspan class="${c.uph.pct > 5e-4 ? 'up' : c.uph.pct < -5e-4 ? 'down' : ''}">${sp(c.uph.pct)}</tspan>` : ''}</text></g>`;
  });
  if (base) s += `<line x1="${x(base.kpi.uph.mean)}" x2="${x(base.kpi.uph.mean)}" y1="${top - 4}" y2="${h - 22}" class="baseline"/>`;
  return s + '</svg>';
}

// 셀별 시간 분해 — 셀마다 기준·실험 두 줄 (100% 누적 가로 막대)
export function cellChartSvg(base, exp, { width = 720 } = {}) {
  const ids = [...new Set([...Object.keys(base?.cells ?? {}), ...Object.keys(exp?.cells ?? {})])].sort((a, b) => (a < b ? -1 : 1)).filter((id) => [base, exp].some((r) => r?.cells[id]?.processed > 0));
  const pair = !!(exp && base && exp !== base), rowH = 15, gap = pair ? 10 : 6, padL = 92, padR = 16, top = 8;
  const per = (pair ? 2 : 1) * rowH + gap, h = top + ids.length * per + 4;
  const x = (v) => padL + v * (width - padL - padR);
  let s = `<svg class="wf-chart" viewBox="0 0 ${width} ${h}" width="100%" role="img" aria-label="셀별 시간 분해 (측정 구간 비중)">`;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) s += `<line x1="${x(t)}" x2="${x(t)}" y1="${top - 4}" y2="${h - 2}" class="grid"/>`;
  ids.forEach((id, i) => {
    const y0 = top + i * per;
    const rows = pair ? [['기준', base.cells[id]], ['실험', exp.cells[id]]] : [['', (exp ?? base).cells[id]]];
    s += `<text x="8" y="${y0 + (pair ? rowH : rowH / 2) + 4}" class="lbl">${unitLabel(id)}</text>`;
    rows.forEach(([tag, c], j) => {
      if (!c) { if (tag) s += `<text x="${padL + 4}" y="${y0 + j * rowH + rowH - 4}" class="tag">없음 (이 실험에는 이 호기가 없음)</text>`; return; }
      const y = y0 + j * rowH; let acc = 0;
      if (tag) s += `<text x="${padL - 6}" y="${y + rowH - 4}" text-anchor="end" class="tag">${tag}</text>`;
      for (const p of CELL_PARTS) {
        const v = partVal(p, c); if (v <= 0.0005) continue;
        const w = Math.max(0, x(acc + v) - x(acc) - 1);
        s += `<rect x="${x(acc)}" y="${y + 1}" width="${w}" height="${rowH - 3}" fill="${p.color}"><title>${esc(`${id}${tag ? ` ${tag}` : ''} · ${p.label} ${pc(v, 1)}`)}</title></rect>`;
        acc += v;
      }
    });
  });
  return s + '</svg>';
}

export function legendHtml() {
  return `<div class="wf-legend">${CELL_PARTS.map((p) => `<span><i style="background:${p.color}"></i>${esc(p.label)}</span>`).join('')}</div>`;
}

// 실험 목록 요약 표 (첫 행 = 기준 아님 — baseIdx로 지정)
export function summaryTableHtml(results, baseIdx = 0) {
  const base = results[baseIdx];
  const rows = results.map((r, i) => {
    const c = base && i !== baseIdx ? compareResults(base, r) : null;
    return `<tr${i === baseIdx ? ' class="base"' : ''}><td>${esc(r.def.name)}${i === baseIdx ? ' <small>(기준)</small>' : ''}</td><td class="n">${f(r.kpi.uph.mean, 2)} <small>± ${f(r.kpi.uph.sd, 2)}</small></td><td class="n">${c ? sp(c.uph.pct) : '-'}</td><td class="n">${f(r.kpi.shipped.mean, 0)}</td><td class="n">${f(r.kpi.leadS.mean, 0)}</td><td class="n">${f(r.kpi.avgWip.mean, 2)}</td><td>${esc(bnText(r.bottleneck))}</td><td>${c ? (c.bottleneck.moved ? '<b class="warn">이동</b>' : '유지') : '-'}</td><td class="n">${f(r.kpi.deadlocks.mean, 0)}</td><td class="muted n">${f(r.estimate?.uphCeil, 1)}</td></tr>`;
  }).join('');
  return `<table class="wf-table"><thead><tr><th>실험</th><th>UPH (평균 ± 표준편차)</th><th>기준 대비</th><th>출하(대)</th><th>리드타임(초)</th><th>평균 WIP</th><th>주 병목</th><th>병목</th><th>교착</th><th class="muted" title="셀 C/T만 본 상한 — AMR 교대·막힘 미반영, 시뮬레이션 결과 아님">계산 추정 상한(참고)</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// 기준 vs 실험 상세 — 셀별 표 · 리드타임 분해 · 투입 대기 사유 · AMR 평균 대수
export function detailHtml(base, exp) {
  const c = compareResults(base, exp);
  const cellRows = Object.entries(c.cells).filter(([, x]) => x.selfS.base != null || x.selfS.exp != null).map(([id, x]) => `<tr${exp.bottleneck.cell === id || exp.bottleneck.cell === id.slice(0, 3) ? ' class="hot"' : ''}><td>${unitLabel(id)}</td><td class="n">${f(x.selfS.base, 1)} → ${f(x.selfS.exp, 1)}</td><td class="n">${f(x.capacityUph.base, 1)} → ${f(x.capacityUph.exp, 1)}</td><td class="n">${pc(x.self.base)} → ${pc(x.self.exp)}</td><td class="n">${pc(x.work.base)} → ${pc(x.work.exp)}</td><td class="n">${pc(x.swap.base)} → ${pc(x.swap.exp)}</td><td class="n">${pc(x.blocked.base)} → ${pc(x.blocked.exp)}</td><td class="n">${pc(x.starved.base)} → ${pc(x.starved.exp)}</td></tr>`).join('');
  const L = [['work', '정미 작업'], ['inCellWait', '셀 안 대기'], ['move', '이동'], ['blocked', '막힘'], ['buffer', '버퍼·보류'], ['other', '기타'], ['partsSumS', '합 (= 리드타임)']];
  const leadRows = L.map(([k, n]) => `<tr><td>${n}</td><td class="n">${f(base.lead?.[k], 1)}</td><td class="n">${f(exp.lead?.[k], 1)}</td><td class="n">${f((exp.lead?.[k] ?? 0) - (base.lead?.[k] ?? 0), 1)}</td></tr>`).join('');
  const rw = [...new Set([...Object.keys(base.relWait), ...Object.keys(exp.relWait)])].filter((k) => (base.relWait[k] ?? 0) > 0.005 || (exp.relWait[k] ?? 0) > 0.005).sort((a, b) => (exp.relWait[b] ?? 0) - (exp.relWait[a] ?? 0));
  const fl = [...new Set([...Object.keys(base.fleet), ...Object.keys(exp.fleet)])].filter((k) => (base.fleet[k] ?? 0) >= 0.01 || (exp.fleet[k] ?? 0) >= 0.01).sort((a, b) => (exp.fleet[b] ?? 0) - (exp.fleet[a] ?? 0));
  const findings = exp.bottleneck.findings.slice(0, 4).map((x) => `<li>[${esc(x.label)}] ${esc(x.text)}</li>`).join('');
  return `
  <p class="wf-bn"><b>${esc(c.bottleneck.text)}</b>${c.bottleneck.moved ? ' <span class="warn">· 신규 병목</span>' : ''}<br><small>${esc(exp.bottleneck.text)}</small></p>
  ${findings ? `<ul class="wf-findings">${findings}</ul>` : ''}
  ${c.warning ? `<p class="warn">⚠ ${esc(c.warning)}</p>` : ''}
  <h4>셀별 (기준 → 실험)</h4>
  <table class="wf-table"><thead><tr><th>셀</th><th>자체 사이클(초/대)</th><th>셀 능력 UPH</th><th>자체 점유</th><th>정미 작업</th><th>교대</th><th>막힘</th><th>기아</th></tr></thead><tbody>${cellRows}</tbody></table>
  <div class="wf-cols">
    <div><h4>출하 1대 리드타임 분해 (초)</h4><table class="wf-table"><thead><tr><th></th><th>기준</th><th>실험</th><th>차이</th></tr></thead><tbody>${leadRows}</tbody></table></div>
    <div><h4>투입 대기 사유 (시간 비중)</h4><table class="wf-table"><thead><tr><th></th><th>기준</th><th>실험</th></tr></thead><tbody>${rw.map((k) => `<tr><td>${k}</td><td class="n">${pc(base.relWait[k])}</td><td class="n">${pc(exp.relWait[k])}</td></tr>`).join('') || '<tr><td colspan="3">없음</td></tr>'}</tbody></table>
    <h4>AMR 평균 대수 (상태별)</h4><table class="wf-table"><thead><tr><th></th><th>기준 (${base.amrCount}대)</th><th>실험 (${exp.amrCount}대)</th></tr></thead><tbody>${fl.map((k) => `<tr><td>${k}</td><td class="n">${f(base.fleet[k], 2)}</td><td class="n">${f(exp.fleet[k], 2)}</td></tr>`).join('')}</tbody></table></div>
  </div>`;
}

export const conditionText = (r) => `${r.condition.product} · 예열 ${r.condition.warmupH}h 제외 · 측정 ${r.condition.hours}h · 시드 ${r.condition.seeds.join(',')} · 고장 ${r.condition.faults ? '켬' : '끔'} · 자동 운영 · HOLD ${r.condition.holdDelayS / 60}분 뒤 추천안 판정(가정)`;

// 독립 HTML 보고서 (외부 파일 없음)
export function reportHtml(results, baseIdx = 0, compareIdx = null) {
  const base = results[baseIdx];
  const exps = results.filter((_, i) => i !== baseIdx);
  const ci = compareIdx ?? results.findIndex((_, i) => i !== baseIdx);
  const exp = results[ci];
  const defs = results.map((r) => `<tr><td>${esc(r.def.name)}</td><td>${esc(describeDef(r.def))}</td><td>${esc(r.def.note ?? '')}</td><td><small>${esc(r.basis?.label ?? '')}</small></td><td><small>${r.seeds.map((s) => `${s.seed}:${s.hash}`).join(' ')}</small></td></tr>`).join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>WP6 What-if 결과</title><style>${REPORT_CSS}</style></head><body>
<h1>WP6 What-if 실험 결과</h1>
<p class="muted">생성 ${esc(new Date().toLocaleString('ko-KR'))} · 모든 수치는 이벤트 시뮬레이션 실행값 (같은 엔진·같은 시드) · 계산 추정은 참고 열에만 표시<br>
조건: ${esc(base ? conditionText(base) : '')}<br>공정시간 출처: ${esc(base?.basis?.label ?? '')} — 실측 아님. What-if C/T는 가정값(ASSUMED).</p>
<h2>UPH 비교</h2>${uphChartSvg(results, baseIdx)}
${summaryTableHtml(results, baseIdx)}
${exp && exp !== base ? `<h2>상세: ${esc(base.def.name)} → ${esc(exp.def.name)}</h2>${legendHtml()}${cellChartSvg(base, exp)}${detailHtml(base, exp)}` : ''}
<h2>실험 조건</h2><table class="wf-table"><thead><tr><th>실험</th><th>조건</th><th>메모</th><th>공정시간 출처</th><th>재현 해시 (시드:해시)</th></tr></thead><tbody>${defs}</tbody></table>
<p class="muted">기준 프로필: ${esc(PROFILE_LABEL[base?.def.profile] ?? '')}. 병렬 설비·가상 버퍼는 이 보고서 범위(Phase 3) 밖. 실험 수 ${exps.length + 1}.</p>
</body></html>`;
}

function niceTicks(max) {
  const step = [1, 2, 5, 10, 20, 50].find((s) => max / s <= 6) ?? 100;
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
}
const trunc = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export const CHART_CSS = `
.wf-chart text { font: 11px 'Segoe UI','Malgun Gothic',system-ui,sans-serif; fill: var(--wf-ink2, #8fa3bf); }
.wf-chart .lbl { fill: var(--wf-ink, #e4ecf7); font-size: 12px; } .wf-chart .lbl.base { font-weight: 600; }
.wf-chart .val { fill: var(--wf-ink, #e4ecf7); font-variant-numeric: tabular-nums; } .wf-chart .up { fill: #3ddc84; } .wf-chart .down { fill: #ff8a80; }
.wf-chart .grid { stroke: var(--wf-grid, #22324a); stroke-width: 1; } .wf-chart .baseline { stroke: var(--wf-ink2, #8fa3bf); stroke-dasharray: 4 3; }
.wf-chart .bar { fill: #4f9cf0; } .wf-chart .bar-base { fill: #7d8fa8; } .wf-chart .err { stroke: var(--wf-ink, #e4ecf7); stroke-width: 1.5; }
.wf-chart .dot { fill: var(--wf-bg, #0d1420); stroke: var(--wf-ink, #e4ecf7); stroke-width: 1.2; }
.wf-chart .hit { fill: transparent; } .wf-chart .row:hover .hit { fill: rgba(127,160,200,0.08); } .wf-chart .tag { font-size: 10px; }
.wf-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 6px 0; font-size: 12px; color: var(--wf-ink2, #8fa3bf); }
.wf-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
.wf-table { border-collapse: collapse; width: 100%; font-size: 12px; margin: 6px 0 10px; }
.wf-table th, .wf-table td { border-bottom: 1px solid var(--wf-grid, #22324a); padding: 4px 6px; text-align: left; vertical-align: top; }
.wf-table th { color: var(--wf-ink2, #8fa3bf); font-weight: 600; } .wf-table td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.wf-table tr.base td { background: rgba(125,143,168,0.12); } .wf-table tr.hot td { background: rgba(224,160,60,0.14); }
.wf-table .muted, .muted { color: var(--wf-ink2, #8fa3bf); } .warn { color: #ffc65a; }
.wf-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
.wf-findings { margin: 4px 0 8px; padding-left: 18px; font-size: 12px; } .wf-bn small { color: var(--wf-ink2, #8fa3bf); }
`;
const REPORT_CSS = `:root { --wf-bg: #fff; --wf-ink: #17212e; --wf-ink2: #5a6b80; --wf-grid: #dde3ea; }
body { font: 13px/1.5 'Segoe UI','Malgun Gothic',system-ui,sans-serif; color: #17212e; background: #fff; max-width: 980px; margin: 24px auto; padding: 0 16px; }
h1 { font-size: 20px; } h2 { font-size: 15px; margin-top: 26px; } h4 { margin: 12px 0 4px; font-size: 13px; }
${CHART_CSS}
.wf-chart .up { fill: #1a8f4c; } .wf-chart .down { fill: #c62828; } .warn { color: #a86400; } .wf-chart .bar-base { fill: #9aa8ba; }`;
