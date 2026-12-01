// What-if 비교 재생 (Phase 3.5) — 기준·실험을 같은 시드로 같은 시각에 맞춰 2D 평면도로 동시에 재생한다.
// 아래에 누적 출하 비교 차트(클릭하면 그 시각으로 이동)와 셀 상태 띠(정미 작업·교대·막힘·기아)를 같은 시간축으로 둔다.
// 재생은 결과 표와 같은 실행이다 (scenarios/whatif-replay.js — 끝 해시 = 결과 해시). 화면에 그리는 값은 모두 시뮬레이션 상태다.
import { layoutFor, frameToWorld } from '../config/layout.js';
import { baseOf, unitLabel } from '../config/parallel.js';
import { createReplay, valueAt } from '../scenarios/whatif-replay.js';
import { encodeDef } from '../scenarios/whatif.js';
import { CELL_PARTS, legendHtml, esc } from './whatif-report.js';

const COLOR = Object.fromEntries(CELL_PARTS.map((p) => [p.key, p.color]));
const LABEL = Object.fromEntries(CELL_PARTS.map((p) => [p.key, p.label]));
const SHORT = { work: '작업', swap: '교대', done: '배출 대기', blocked: '막힘', starved: '기아', down: '정지' };
const SPEEDS = [10, 60, 300, 1200];
const C_BASE = '#9aa8ba', C_EXP = '#4f9cf0', INK = '#e4ecf7', INK2 = '#8fa3bf', GRID = '#22324a', BG = '#0d1420';
const hms = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const hm = (ms) => hms(ms).slice(0, 5);

// 평면도 범위 (m) — 두 실험의 배치(병렬 증설이면 서쪽이 늘어남)를 모두 담는 공통 범위 → 두 화면의 축척·위치가 같다
function boundsOf(Ls) {
  const xs = [], zs = [];
  for (const L of Ls) {
    for (const c of [...L.CELLS, ...L.AUX]) { xs.push(c.x - c.w / 2, c.x + c.w / 2); zs.push(c.z - c.d / 2, c.z + c.d / 2); }
    xs.push(L.AISLE.eastLink.x + 1.5, L.AISLE.westLink.x - 1.5);
  }
  return { x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, z0: Math.min(...zs) - 1, z1: Math.max(...zs) + 1 };
}

function fitCanvas(cv, h) {
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth || cv.parentElement.clientWidth;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = `${h}px`; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}

export function createComparePlayer(root, { callWorker }) {
  let BOUNDS = null, LS = null;
  let base = null, exp = null, seed = null, state = 'idle', R = null, TL = null, t = 0, playing = false, speed = 60, raf = null, last = 0, cellsOn = [];
  root.innerHTML = `
    <div class="rp-intro" id="rpIntro"></div>
    <div class="rp-body" hidden>
      <div class="rp-bar">
        <button type="button" data-act="play" class="primary" aria-label="재생/일시정지">▶</button>
        <button type="button" data-act="restart" title="측정 시작 시각으로">⟲</button>
        <div class="seg" data-speeds>${SPEEDS.map((s) => `<button type="button" data-speed="${s}"${s === speed ? ' class="on"' : ''}>${s}×</button>`).join('')}</div>
        <label class="rp-seed">시드 <select data-seed></select></label>
        <span class="rp-time" data-time>00:00:00</span>
        <input type="range" class="rp-scrub" data-scrub min="0" max="1" step="1" value="0" aria-label="재생 시각">
      </div>
      <div class="rp-panes">
        <div class="rp-pane" data-pane="0"><div class="rp-head"><b data-name></b><span data-stats></span><a data-3d target="_blank" rel="noopener">3D로 보기 ↗</a></div><canvas data-plan></canvas></div>
        <div class="rp-pane" data-pane="1"><div class="rp-head"><b data-name></b><span data-stats></span><a data-3d target="_blank" rel="noopener">3D로 보기 ↗</a></div><canvas data-plan></canvas></div>
      </div>
      <div class="rp-legend">${legendHtml()}<div class="wf-legend"><span><i class="amr loaded"></i>AMR (제품 적재)</span><span><i class="amr"></i>빈 AMR</span><span><i class="amr blocked"></i>막힌 AMR (다음 셀 대기)</span><span><i class="bn"></i>결과 표의 주 병목 셀</span></div></div>
      <h4>누적 출하 <small>— 클릭하면 그 시각으로 이동</small></h4>
      <canvas class="rp-chart" data-chart></canvas>
      <div class="rp-tip" data-tip hidden></div>
      <h4>셀 상태 띠 <small>(현재 시각 앞 15분 ~ 뒤 5분)</small> <span class="rp-chips" data-chips></span></h4>
      <canvas class="rp-gantt" data-gantt></canvas>
      <p class="wf-hint" data-note></p>
    </div>`;
  const q = (s) => root.querySelector(s), qa = (s) => [...root.querySelectorAll(s)];
  const intro = q('#rpIntro'), body = q('.rp-body'), btnPlay = q('[data-act=play]'), scrub = q('[data-scrub]'), seedSel = q('[data-seed]');
  const plans = qa('[data-plan]'), chart = q('[data-chart]'), gantt = q('[data-gantt]'), tip = q('[data-tip]');

  function showIntro() {
    body.hidden = true; stop();
    if (!base) { intro.innerHTML = '<p class="wf-hint">실험을 실행하면 기준과 실험을 나란히 재생할 수 있습니다.</p>'; return; }
    if (!exp) { intro.innerHTML = '<p class="wf-hint">비교할 실험이 하나 더 있어야 합니다.</p>'; return; }
    const seeds = base.condition.seeds.filter((s) => exp.condition.seeds.includes(s));
    intro.innerHTML = `<p><b>${esc(base.def.name)}</b> (기준) ↔ <b>${esc(exp.def.name)}</b> — 같은 시드로 같은 시각에 맞춰 2D 평면도로 동시에 재생합니다.</p>
      ${seeds.length ? `<button type="button" class="primary" data-act="prepare">▶ 비교 재생</button> <small class="muted">시드 ${seeds[0]} · 준비 약 1초</small>` : '<p class="warn">두 실험의 시드가 겹치지 않아 같은 조건으로 재생할 수 없습니다.</p>'}`;
  }
  intro.addEventListener('click', (e) => { if (e.target.dataset.act === 'prepare') prepare(); });

  async function prepare(s = null) {
    const seeds = base.condition.seeds.filter((x) => exp.condition.seeds.includes(x));
    seed = s ?? seeds[0]; state = 'loading'; stop();
    intro.innerHTML = '<p class="wf-hint">재생 준비 중 — 두 실험의 전체 시간 기록을 계산하고 있습니다…</p>';
    try {
      const [a, b] = await Promise.all([callWorker({ kind: 'timeline', def: base.def, seed }), callWorker({ kind: 'timeline', def: exp.def, seed })]);
      TL = [a, b];
      R = [createReplay(base.def, seed), createReplay(exp.def, seed)];
      LS = [layoutFor(base.def.parallel ?? {}), layoutFor(exp.def.parallel ?? {})]; BOUNDS = boundsOf(LS);
      const want = [base, exp].map((r) => r.seeds.find((x) => x.seed === seed)?.hash);
      const same = TL[0].hash === want[0] && TL[1].hash === want[1];
      q('[data-note]').innerHTML = `재생은 결과 표와 같은 실행입니다 — 시드 ${seed} 재현 해시 ${same ? `일치 ✓ (기준 ${want[0]} · 실험 ${want[1]})` : `<b class="warn">불일치</b> (결과를 만든 뒤 엔진이 바뀌었을 수 있음 — 다시 실행하세요)`}. 평면도 배치·좌표는 시연용 가정, 3D는 같은 조건으로 엽니다.`;
      seedSel.innerHTML = seeds.map((x) => `<option value="${x}"${x === seed ? ' selected' : ''}>${x}</option>`).join('');
      scrub.max = Math.round(R[0].endMs / 1000); scrub.step = 10;
      const names = [base.def.name + ' (기준)', exp.def.name];
      qa('[data-name]').forEach((el, i) => { el.textContent = names[i]; });
      if (!cellsOn.length) cellsOn = defaultCells();
      renderChips();
      intro.innerHTML = ''; body.hidden = false; state = 'ready';
      seek(R[0].warmMs); play();
    } catch (err) { state = 'idle'; intro.innerHTML = `<p class="warn">재생 준비 실패: ${esc(err.message)}</p>`; }
  }
  seedSel.addEventListener('change', () => prepare(+seedSel.value));

  function defaultCells() {
    // 병목 공정(병렬이면 호기 모두) + 실험에서 가장 바쁜 다른 셀 — 병렬 공정은 호기마다 한 줄 (최대 4줄)
    const units = (g) => [...new Set([...Object.keys(TL[0].phases), ...Object.keys(TL[1].phases)])].filter((id) => baseOf(id) === g).sort();
    const pick = [...new Set([base.bottleneck.cell, exp.bottleneck.cell].filter(Boolean))];
    const bySelf = Object.entries(exp.cells).filter(([id]) => !pick.includes(baseOf(id))).sort((x, y) => (y[1].self ?? 0) - (x[1].self ?? 0)).map(([id]) => baseOf(id));
    return [...new Set([...pick, ...bySelf])].slice(0, 2).flatMap(units).slice(0, 4);
  }
  function renderChips() {
    const ids = [...new Set([...Object.keys(TL[0].phases), ...Object.keys(TL[1].phases)])].sort((a, b) => (a < b ? -1 : 1));
    q('[data-chips]').innerHTML = ids.map((id) => `<button type="button" data-cell="${id}"${cellsOn.includes(id) ? ' class="on"' : ''} aria-pressed="${cellsOn.includes(id)}">${unitLabel(id)}</button>`).join('');
  }
  q('[data-chips]').addEventListener('click', (e) => {
    const id = e.target.dataset.cell; if (!id) return;
    cellsOn = cellsOn.includes(id) ? cellsOn.filter((x) => x !== id) : [...cellsOn, id].sort();
    renderChips(); draw();
  });

  // ── 재생 ──
  function seek(ms) { t = Math.max(0, Math.min(R[0].endMs, ms)); R[0].seek(t); R[1].seek(t); draw(); }
  function play() { if (state !== 'ready') return; if (t >= R[0].endMs) seek(R[0].warmMs); playing = true; btnPlay.textContent = '⏸'; last = performance.now(); raf ??= requestAnimationFrame(tick); }
  function stop() { playing = false; btnPlay.textContent = '▶'; if (raf) cancelAnimationFrame(raf); raf = null; }
  function tick(now) {
    raf = null; if (!playing) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    seek(t + dt * speed * 1000);
    if (t >= R[0].endMs) { stop(); return; }
    raf = requestAnimationFrame(tick);
  }
  btnPlay.addEventListener('click', () => (playing ? stop() : play()));
  q('[data-act=restart]').addEventListener('click', () => seek(R[0].warmMs));
  q('[data-speeds]').addEventListener('click', (e) => { const s = +e.target.dataset.speed; if (!s) return; speed = s; qa('[data-speed]').forEach((b) => b.classList.toggle('on', +b.dataset.speed === s)); });
  scrub.addEventListener('input', () => seek(+scrub.value * 1000));

  // ── 그리기 ──
  function draw() {
    if (state !== 'ready') return;
    q('[data-time]').textContent = `${hms(t)}${t < R[0].warmMs ? ' · 예열' : ''}`;
    scrub.value = Math.round(t / 1000);
    const frames = R.map((r) => r.frame());
    frames.forEach((f, i) => {
      drawPlan(plans[i], f, [base, exp][i].bottleneck.cell, LS[i]);
      const res = [base, exp][i];
      root.querySelectorAll('[data-stats]')[i].innerHTML = `출하 <b>${f.shipped}</b>${!f.measuring ? ' · 예열 중' : f.uphSinceWarm != null ? ` · 측정 구간 ${f.uphSinceWarm.toFixed(1)} UPH` : ' · 측정 시작'} · 진행 중 ${f.wip} · 막힌 AMR ${f.blockedAmrs}`;
      root.querySelectorAll('[data-3d]')[i].href = `./?wf=${encodeDef(res.def)}&seed=${seed}&t=${Math.round(t / 1000)}&mode=auto`;
    });
    drawChart(); drawGantt();
  }

  function drawPlan(cv, f, bnCell, L) {
    const { CELLS, AUX, AISLE, C10_SLOTS } = L;
    const W = cv.parentElement.clientWidth, sc = W / (BOUNDS.x1 - BOUNDS.x0), H = Math.round((BOUNDS.z1 - BOUNDS.z0) * sc);
    const { g } = fitCanvas(cv, H);
    const X = (x) => (x - BOUNDS.x0) * sc, Z = (z) => (z - BOUNDS.z0) * sc;
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    // 가상 증설 구역 (건물 밖) — 빗금 + 기본 건물 외벽 선
    const V = L.BUILDING.virtual;
    if (V) {
      g.save(); g.beginPath(); g.rect(X(V.x0), 0, X(V.x1) - X(V.x0), H); g.clip();
      g.strokeStyle = 'rgba(224,160,60,0.16)'; g.lineWidth = 1;
      for (let k = -H; k < X(V.x1) - X(V.x0) + H; k += 9) { g.beginPath(); g.moveTo(X(V.x0) + k, 0); g.lineTo(X(V.x0) + k - H, H); g.stroke(); }
      g.restore();
      g.strokeStyle = '#e0a03c'; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(X(V.x1), 0); g.lineTo(X(V.x1), H); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#e0a03c'; g.font = "11px 'Segoe UI','Malgun Gothic',sans-serif"; g.textAlign = 'left'; g.fillText('가상 증설 구역 (기본 건물 밖)', X(V.x0) + 4, H - 6);
    }
    // 통로
    g.fillStyle = '#132034'; g.fillRect(X(AISLE.westLink.x - 1.2), Z(-AISLE.halfWidth), (AISLE.eastLink.x - AISLE.westLink.x + 2.4) * sc, AISLE.halfWidth * 2 * sc);
    g.strokeStyle = '#2a3b55'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(AISLE.westLink.x), Z(0)); g.lineTo(X(AISLE.eastLink.x), Z(0)); g.stroke(); g.setLineDash([]);
    const groupOf = Object.fromEntries(f.cells.map((c) => [c.id, c.group]));
    const fs = Math.max(9, Math.min(13, sc * 1.1));
    for (const c of [...CELLS, ...AUX]) {
      const x = X(c.x - c.w / 2), y = Z(c.z - c.d / 2), w = c.w * sc, h = c.d * sc, gr = groupOf[c.id];
      g.fillStyle = gr ? COLOR[gr] : '#16233a'; g.globalAlpha = gr ? 0.82 : 1; g.fillRect(x, y, w, h); g.globalAlpha = 1;
      g.strokeStyle = '#2a3b55'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      if (c.virtual) { g.strokeStyle = '#e0a03c'; g.lineWidth = 1.5; g.setLineDash([5, 3]); g.strokeRect(x + 1, y + 1, w - 2, h - 2); g.setLineDash([]); }
      if (bnCell && baseOf(c.id) === bnCell) { g.strokeStyle = '#ffc65a'; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3); }
      g.fillStyle = gr ? '#06121f' : INK2; g.font = `600 ${fs}px 'Segoe UI','Malgun Gothic',sans-serif`; g.textAlign = 'center';
      const cy = c.z < 0 ? y + fs + 3 : y + h - 6;   // 통로 반대쪽 가장자리에 이름 (AMR이 통로 쪽에 섬)
      g.fillText(unitLabel(c.id), x + w / 2, cy);
      if (gr && h > fs * 3) { g.font = `${fs - 2}px 'Segoe UI','Malgun Gothic',sans-serif`; g.fillText(SHORT[gr], x + w / 2, c.z < 0 ? cy + fs : cy - fs); }
    }
    // C10 칸
    const c10 = CELLS.find((c) => c.id === 'C10');
    if (c10) { g.strokeStyle = '#2a3b55'; for (const s of C10_SLOTS) { const p = frameToWorld(c10, s.lx, s.lz); g.strokeRect(X(p.x) - 0.7 * sc, Z(p.z) - 0.7 * sc, 1.4 * sc, 1.4 * sc); } }
    // AMR
    const r = Math.max(3.5, 0.75 * sc);
    for (const a of f.amrs) {
      g.globalAlpha = a.excluded ? 0.35 : 1;
      g.beginPath(); g.arc(X(a.x), Z(a.z), r, 0, Math.PI * 2);
      if (a.loaded) { g.fillStyle = INK; g.fill(); } else { g.fillStyle = BG; g.fill(); g.strokeStyle = INK2; g.lineWidth = 1.5; g.stroke(); }
      if (a.state === 'BLOCKED') { g.beginPath(); g.arc(X(a.x), Z(a.z), r + 2.5, 0, Math.PI * 2); g.strokeStyle = '#ff6b6b'; g.lineWidth = 2; g.stroke(); }
      g.globalAlpha = 1;
    }
  }

  let chartGeom = null;
  function drawChart() {
    const { g, w, h } = fitCanvas(chart, 190), padL = 40, padR = 150, top = 12, bot = 22;
    const end = TL[0].endMs, maxY = Math.max(TL[0].shipped.at(-1)[1], TL[1].shipped.at(-1)[1], 1) * 1.05;
    const X = (ms) => padL + (ms / end) * (w - padL - padR), Y = (v) => top + (1 - v / maxY) * (h - top - bot);
    chartGeom = { X, padL, padR, w, end };
    g.fillStyle = BG; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(127,140,160,0.10)'; g.fillRect(X(0), top, X(TL[0].warmMs) - X(0), h - top - bot);
    g.fillStyle = INK2; g.font = "11px 'Segoe UI','Malgun Gothic',sans-serif"; g.textAlign = 'left'; g.fillText('예열 (측정 제외)', X(0) + 4, top + 12);
    const step = [10, 20, 25, 50, 100].find((s) => maxY / s <= 5) ?? 200;
    g.strokeStyle = GRID; g.lineWidth = 1; g.textAlign = 'right';
    for (let v = 0; v <= maxY; v += step) { g.beginPath(); g.moveTo(padL, Y(v)); g.lineTo(w - padR, Y(v)); g.stroke(); g.fillText(v, padL - 6, Y(v) + 4); }
    g.textAlign = 'center';
    for (let hh = 0; hh * 3600e3 <= end; hh++) g.fillText(`${hh}h`, X(hh * 3600e3), h - 6);
    const lines = [[TL[0], C_BASE, base.def.name], [TL[1], C_EXP, exp.def.name]];
    for (const [tl, col] of lines) { g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); tl.shipped.forEach(([ms, v], i) => (i ? g.lineTo(X(ms), Y(v)) : g.moveTo(X(ms), Y(v)))); g.stroke(); }
    // 선 끝 이름표 (겹치면 벌림)
    const ends = lines.map(([tl, col, name]) => ({ y: Y(tl.shipped.at(-1)[1]), col, name, v: tl.shipped.at(-1)[1] }));
    if (Math.abs(ends[0].y - ends[1].y) < 14) { const mid = (ends[0].y + ends[1].y) / 2, up = ends[0].y <= ends[1].y ? 0 : 1; ends[up].y = mid - 7; ends[1 - up].y = mid + 7; }
    g.textAlign = 'left'; g.font = "11px 'Segoe UI','Malgun Gothic',sans-serif";
    for (const e of ends) { g.fillStyle = e.col; g.fillRect(w - padR + 6, e.y - 4, 8, 8); g.fillStyle = INK; g.fillText(`${trunc(e.name, 14)} ${e.v}`, w - padR + 18, e.y + 4); }
    // 현재 시각
    const a = valueAt(TL[0].shipped, t), b = valueAt(TL[1].shipped, t);
    g.strokeStyle = INK; g.lineWidth = 1; g.beginPath(); g.moveTo(X(t), top); g.lineTo(X(t), h - bot); g.stroke();
    for (const [v, col] of [[a, C_BASE], [b, C_EXP]]) { g.beginPath(); g.arc(X(t), Y(v), 4, 0, Math.PI * 2); g.fillStyle = col; g.fill(); g.strokeStyle = BG; g.lineWidth = 2; g.stroke(); }
    g.fillStyle = INK; g.textAlign = X(t) > w - padR - 120 ? 'right' : 'left';
    g.fillText(`${hm(t)} · 차이 ${b - a >= 0 ? '+' : ''}${Math.round(b - a)}대`, X(t) + (g.textAlign === 'left' ? 6 : -6), top + 12);
  }
  const msAt = (ev) => { const r = chart.getBoundingClientRect(), x = ev.clientX - r.left, G = chartGeom; return Math.max(0, Math.min(G.end, ((x - G.padL) / (G.w - G.padL - G.padR)) * G.end)); };
  chart.addEventListener('click', (ev) => { if (chartGeom) seek(msAt(ev)); });
  chart.addEventListener('mousemove', (ev) => {
    if (!chartGeom) return;
    const ms = msAt(ev), a = Math.round(valueAt(TL[0].shipped, ms)), b = Math.round(valueAt(TL[1].shipped, ms));
    tip.hidden = false; tip.style.left = `${ev.offsetX + 14}px`; tip.style.top = `${chart.offsetTop + ev.offsetY - 10}px`;
    tip.innerHTML = `${hm(ms)}<br><i style="background:${C_BASE}"></i>${esc(base.def.name)} ${a}대<br><i style="background:${C_EXP}"></i>${esc(exp.def.name)} ${b}대<br>차이 ${b - a >= 0 ? '+' : ''}${b - a}대`;
  });
  chart.addEventListener('mouseleave', () => { tip.hidden = true; });

  function drawGantt() {
    const rows = cellsOn.flatMap((id) => [[id, 0], [id, 1]]), rowH = 16, gapC = 8, top = 6, bot = 20, padL = 92, padR = 12;
    const H = top + cellsOn.length * (rowH * 2 + gapC) + bot;
    const { g, w } = fitCanvas(gantt, Math.max(H, 40));
    g.fillStyle = BG; g.fillRect(0, 0, w, Math.max(H, 40));
    if (!rows.length) { g.fillStyle = INK2; g.font = "12px 'Segoe UI','Malgun Gothic',sans-serif"; g.fillText('위에서 셀을 고르세요', 8, 24); return; }
    const t0 = Math.max(0, t - 15 * 60e3), t1 = Math.min(TL[0].endMs, t0 + 20 * 60e3);
    const X = (ms) => padL + ((ms - t0) / (t1 - t0)) * (w - padL - padR);
    g.font = "11px 'Segoe UI','Malgun Gothic',sans-serif";
    cellsOn.forEach((id, ci) => {
      const y0 = top + ci * (rowH * 2 + gapC);
      g.fillStyle = INK; g.textAlign = 'left'; g.font = "600 12px 'Segoe UI','Malgun Gothic',sans-serif"; g.fillText(unitLabel(id), 6, y0 + rowH + 4);
      g.font = "10px 'Segoe UI','Malgun Gothic',sans-serif";
      [0, 1].forEach((k) => {
        const y = y0 + k * rowH, ph = TL[k].phases[id] ?? [];
        g.fillStyle = INK2; g.textAlign = 'right'; g.fillText(k ? '실험' : '기준', padL - 6, y + rowH - 4);
        if (!TL[k].phases[id]) { g.textAlign = 'left'; g.fillText('이 실험에는 이 호기가 없음', padL + 4, y + rowH - 4); }
        for (let i = 0; i < ph.length; i++) {
          const a = ph[i][0], b = ph[i + 1]?.[0] ?? TL[k].endMs;
          if (b <= t0 || a >= t1) continue;
          const x0 = X(Math.max(a, t0)), x1 = X(Math.min(b, t1));
          g.fillStyle = COLOR[ph[i][1]] ?? GRID; g.fillRect(x0, y + 1, Math.max(0.5, x1 - x0 - 0.5), rowH - 3);
        }
      });
    });
    g.fillStyle = INK2; g.textAlign = 'center';
    for (let m = Math.ceil(t0 / 300e3) * 300e3; m <= t1; m += 300e3) { g.fillText(hm(m), X(m), H - 6); g.strokeStyle = GRID; g.beginPath(); g.moveTo(X(m), top); g.lineTo(X(m), H - bot + 2); g.stroke(); }
    g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(t), top - 2); g.lineTo(X(t), H - bot + 2); g.stroke(); g.lineWidth = 1;
  }

  new ResizeObserver(() => draw()).observe(root);
  showIntro();
  return {
    setPair(b, e) {
      if (b === base && e === exp) return;
      const same = b && e && base && exp && b.ranAt === base.ranAt && e.ranAt === exp.ranAt && b.def.name === base.def.name && e.def.name === exp.def.name;
      base = b; exp = e;
      if (same && state === 'ready') return;
      state = 'idle'; R = TL = null; cellsOn = []; showIntro();
    },
    get state() { return state; },
    get t() { return t; },
    seek: (ms) => seek(ms),
    stop,
  };
}
const trunc = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export { LABEL as PART_LABEL };
