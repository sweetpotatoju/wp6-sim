// What-if 실험 페이지 (Phase 3) — 조건 편집 → Worker에서 같은 엔진으로 실행 → 결과 비교·저장·내보내기.
// 기본 화면(index.html)과 상태를 공유하지 않는다. 저장은 이 브라우저 localStorage뿐 (실패해도 화면은 동작).
import { defaultDef, validateDef, nominalCycles, estimate, resultsCsv, describeDef, WHATIF_CELLS, PROFILE_IDS, PROFILE_LABEL, WHATIF_VERSION, PARALLEL_CELLS, MAX_UNITS } from '../scenarios/whatif.js';
import { WHATIF_PRESETS, WHATIF_PLANNED } from '../scenarios/whatif-presets.js';
import { TIMING_PROFILES } from '../config/timing/profiles.js';
import { createComparePlayer } from './whatif-replay.js';
import { uphChartSvg, cellChartSvg, legendHtml, summaryTableHtml, detailHtml, reportHtml, conditionText, bnText, esc, CHART_CSS } from './whatif-report.js';

const $ = (id) => document.getElementById(id);
const STORE_KEY = 'wp6.whatif.v1';
const AMR_FIELDS = [['speedLane', '통로 주행 (m/s)', 0.1], ['speedCell', '셀 안 주행 (m/s)', 0.1], ['align', '정밀 도킹 (초)', 0.5], ['unlock', '로케이터 해제 (초)', 0.5]];

document.head.insertAdjacentHTML('beforeend', `<style>${CHART_CSS}</style>`);

// ── 저장소 ──
let store = load();
function load() {
  try { const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null'); if (s?.v === WHATIF_VERSION && Array.isArray(s.items)) return s; } catch { /* 저장소 없음·차단 */ }
  return { v: WHATIF_VERSION, items: [], baseId: null, detailId: null };
}
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { setStatus('저장 실패 (브라우저 저장소 차단·용량) — 결과는 이 화면에만 있음'); } }
const uid = () => `X${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ── 조건 폼 ──
$('preset').innerHTML = WHATIF_PRESETS.map((p) => `<option value="${p.id}">${esc(p.def.name)}</option>`).join('');
$('fProfile').innerHTML = PROFILE_IDS.map((id) => `<option value="${id}">${esc(PROFILE_LABEL[id])}</option>`).join('');
$('planned').innerHTML = WHATIF_PLANNED.map((p) => `<li>${p.id} ${esc(p.name)} — Phase ${p.phase} 승인 후 구현</li>`).join('');
$('parallel').innerHTML = PARALLEL_CELLS.map((c) => `<label>${c} 설비 대수 <select data-par="${c}">${Array.from({ length: MAX_UNITS }, (_, i) => `<option value="${i + 1}">${i + 1}대${i ? ' (병렬)' : ''}</option>`).join('')}</select></label>`).join('');
$('amrTime').innerHTML = AMR_FIELDS.map(([k, n, st]) => `<label>${n} <input data-amr="${k}" type="number" min="0" step="${st}"></label>`).join('');

let nominal = null;
function renderCt(cycle = {}) {
  nominal = nominalCycles($('fProfile').value);
  $('ctBody').innerHTML = WHATIF_CELLS.map((c) => { const n = nominal.cells[c]; return `<tr><td>${c}</td><td class="n">${n.s}</td><td><small>${n.src}</small></td><td><input data-cell="${c}" type="number" min="5" max="3600" step="1" value="${cycle[c] ?? ''}" placeholder="${n.s}"></td><td class="n" data-delta="${c}"></td></tr>`; }).join('');
  for (const [k] of AMR_FIELDS) document.querySelector(`[data-amr="${k}"]`).placeholder = nominal.amr[k];
  const p = TIMING_PROFILES[$('fProfile').value];
  $('profileNote').textContent = p ? `${p.note}${p.provisional ? ' · 잠정 기준' : ''} · 셀 값은 사양 재배분(DERIVED)·가정(ASSUMED) — 실측 아님. DOOR는 쓰지 않음.` : 'DEMO 값 = 시연용 임시값 (실측 아님).';
}

function setForm(def) {
  const d = validateDef(def).def;
  $('fName').value = d.name; $('fNote').value = d.note; $('fProfile').value = d.profile;
  renderCt(d.cycle);
  $('fAmr').value = d.amr.count; $('fReserve').value = d.amr.reserve; $('fJigs').value = d.amr.hoodJigs; $('fWip').value = d.wipCap;
  for (const [k] of AMR_FIELDS) document.querySelector(`[data-amr="${k}"]`).value = d.amrTime[k] ?? '';
  for (const el of document.querySelectorAll('[data-par]')) el.value = String(d.parallel[el.dataset.par] ?? 1);
  $('fWarm').value = d.run.warmupH; $('fHours').value = d.run.hours; $('fSeeds').value = d.run.seeds.join(','); $('fFaults').checked = d.run.faults;
  onFormChange();
}
const numOrNull = (el) => (el.value.trim() === '' ? null : +el.value);
function readForm() {
  return {
    name: $('fName').value.trim() || 'What-if', note: $('fNote').value.trim(), profile: $('fProfile').value,
    cycle: Object.fromEntries([...document.querySelectorAll('[data-cell]')].map((el) => [el.dataset.cell, numOrNull(el)]).filter(([, v]) => v != null)),
    amr: { count: numOrNull($('fAmr')), reserve: numOrNull($('fReserve')), hoodJigs: numOrNull($('fJigs')) },
    wipCap: numOrNull($('fWip')),
    parallel: Object.fromEntries([...document.querySelectorAll('[data-par]')].map((el) => [el.dataset.par, +el.value])),
    amrTime: Object.fromEntries([...document.querySelectorAll('[data-amr]')].map((el) => [el.dataset.amr, numOrNull(el)]).filter(([, v]) => v != null)),
    run: { warmupH: numOrNull($('fWarm')), hours: numOrNull($('fHours')), seeds: $('fSeeds').value, faults: $('fFaults').checked },
  };
}
function onFormChange() {
  const v = validateDef(readForm());
  $('errors').innerHTML = v.errors.map((e) => `<li>${esc(e)}</li>`).join('');
  for (const el of document.querySelectorAll('[data-cell]')) {
    const c = el.dataset.cell, n = nominal.cells[c].s, x = v.def.cycle[c];
    el.classList.toggle('bad', el.value.trim() !== '' && x == null);
    document.querySelector(`[data-delta="${c}"]`).textContent = x != null && x !== n ? `${x > n ? '+' : ''}${(((x - n) / n) * 100).toFixed(0)}%` : '';
  }
  $('btnRun').disabled = !v.ok || busy;
  if (v.ok) { const e = estimate(v.def); $('estimate').textContent = `계산 추정 (참고 · 시뮬레이션 아님): 가장 긴 C/T ${e.maxCtCell} ${+e.maxCtS.toFixed(1)}초${v.def.parallel[e.maxCtCell] ? ` (${v.def.parallel[e.maxCtCell]}대 병렬 → 1대분 ÷ ${v.def.parallel[e.maxCtCell]})` : ''} → 상한 ${e.uphCeil.toFixed(1)} UPH. AMR 교대·막힘·배차 대기를 빼고 본 값이라 실제 결과는 이보다 낮습니다.`; }
  else $('estimate').textContent = '';
}
$('fProfile').addEventListener('change', () => { renderCt(readForm().cycle); onFormChange(); });
document.querySelector('.wf-cond').addEventListener('input', onFormChange);
$('btnPreset').addEventListener('click', () => setForm(WHATIF_PRESETS.find((p) => p.id === $('preset').value).def));
$('btnReset').addEventListener('click', () => setForm(defaultDef()));

// ── 실행 (Worker) ──
let worker = null, busy = false, queue = [], cancelled = false, seq = 0, abort = null;
function getWorker() {
  worker ??= new Worker(new URL('./whatif-worker.js', import.meta.url), { type: 'module' });
  return worker;
}
function setStatus(t) { $('wfStatus').textContent = t; }
function runDef(def, label) {
  return new Promise((resolve, reject) => {
    const id = ++seq, w = getWorker(), t0 = performance.now();
    const onMsg = (e) => {
      const m = e.data; if (m.id !== id) return;
      if (m.type === 'progress') { $('progBar').style.width = `${(m.i / m.n) * 100}%`; $('progText').textContent = `${label} · 시드 ${m.seed} 완료 (${m.i}/${m.n}) · UPH ${m.uph.toFixed(2)}`; return; }
      w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr);
      if (m.type === 'done') resolve({ result: m.result, ms: performance.now() - t0 }); else reject(new Error(m.error));
    };
    abort = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); reject(new Error('중지')); };
    const onErr = (e) => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); worker = null; reject(new Error(e.message || 'Worker 오류 (브라우저가 module worker를 지원하는지 확인)')); };
    w.addEventListener('message', onMsg); w.addEventListener('error', onErr);
    w.postMessage({ id, def });
  });
}
// 비교 재생용 시간 기록 — 실험 실행과 따로 도는 Worker (실험 중지가 재생 준비를 끊지 않게)
let tlWorker = null, tlSeq = 0;
function callTimeline(msg) {
  return new Promise((resolve, reject) => {
    tlWorker ??= new Worker(new URL('./whatif-worker.js', import.meta.url), { type: 'module' });
    const w = tlWorker, id = ++tlSeq;
    const onMsg = (e) => { if (e.data.id !== id) return; w.removeEventListener('message', onMsg); e.data.type === 'done' ? resolve(e.data.result) : reject(new Error(e.data.error)); };
    w.addEventListener('message', onMsg);
    w.postMessage({ id, ...msg });
  });
}
const player = createComparePlayer($('replay'), { callWorker: callTimeline });

async function runAll(defs) {
  if (busy) return;
  busy = true; cancelled = false; queue = defs.slice();
  $('btnRun').disabled = $('btnRunPresets').disabled = true; $('btnCancel').hidden = false; $('progress').hidden = false;
  let n = 0;
  try {
    while (queue.length && !cancelled) {
      const def = queue.shift(); n++;
      setStatus(`실행 중 ${n}/${defs.length} · ${def.name}`); $('progBar').style.width = '0%';
      const { result, ms } = await runDef(def, `${def.name} (${n}/${defs.length})`);
      const item = { id: uid(), result };
      store.items.push(item);
      if (!store.baseId || !store.items.some((x) => x.id === store.baseId)) store.baseId = item.id;
      if (item.id !== store.baseId) store.detailId = item.id;
      save(); render();
      setStatus(`완료 · ${def.name} · ${(ms / 1000).toFixed(1)}초`);
    }
  } catch (e) {
    if (cancelled) { setStatus('중지됨 — 진행 중이던 실험은 저장하지 않음'); return; }
    setStatus('실행 오류'); $('errors').innerHTML = `<li>${esc(e.message)}</li>`;
  } finally {
    busy = false; $('btnCancel').hidden = true; $('progress').hidden = true; $('btnRunPresets').disabled = false; onFormChange();
  }
}
$('btnRun').addEventListener('click', () => { const v = validateDef(readForm()); if (v.ok) runAll([v.def]); });
$('btnRunPresets').addEventListener('click', () => {
  const r = readForm().run;   // 실행 조건은 폼 값을 같이 적용 → 같은 조건끼리 비교
  runAll(WHATIF_PRESETS.map((p) => validateDef({ ...p.def, run: r }).def));
});
$('btnCancel').addEventListener('click', () => { cancelled = true; queue = []; if (worker) { worker.terminate(); worker = null; } abort?.(); });

// ── 결과 표시 ──
const results = () => store.items.map((x) => x.result);
const idxOf = (id) => Math.max(0, store.items.findIndex((x) => x.id === id));
function render() {
  const R = results(), bi = idxOf(store.baseId);
  if (!R.length) {
    $('uphChart').innerHTML = $('summary').innerHTML = $('listBody').innerHTML = $('wfDetail').innerHTML = $('cellChart').innerHTML = $('cellLegend').innerHTML = $('detailHead').innerHTML = '';
    $('condText').textContent = '실험을 실행하면 여기에 결과가 쌓입니다. 같은 조건(시드·측정 시간·예열·고장)끼리 비교하세요.';
    player.setPair(null, null);
    return;
  }
  const base = R[bi];
  $('condText').textContent = `기준 조건: ${conditionText(base)} · 공정시간 출처: ${base.basis?.label ?? ''}`;
  $('uphChart').innerHTML = uphChartSvg(R, bi);
  $('summary').innerHTML = summaryTableHtml(R, bi);
  $('listBody').innerHTML = store.items.map((x, i) => {
    const r = x.result, same = JSON.stringify(r.condition) === JSON.stringify(base.condition);
    return `<tr><td><input type="radio" name="base" data-base="${x.id}" ${x.id === store.baseId ? 'checked' : ''} aria-label="${esc(r.def.name)} 기준으로"></td><td><input type="radio" name="detail" data-detail="${x.id}" ${x.id === store.detailId ? 'checked' : ''} ${i === bi ? 'disabled' : ''} aria-label="${esc(r.def.name)} 상세 비교"></td>
      <td>${esc(r.def.name)}<br><small>${esc(bnText(r.bottleneck))}</small></td><td><small>${esc(describeDef(r.def))}${same ? '' : ' · <b class="warn">조건 다름</b>'}</small></td>
      <td><small>${new Date(r.ranAt).toLocaleString('ko-KR')}<br>${r.condition.hours}h × 시드 ${r.condition.seeds.length}</small></td>
      <td><button type="button" data-load="${x.id}" title="이 조건을 폼으로 불러오기">조건</button> <button type="button" data-del="${x.id}" title="삭제">삭제</button></td></tr>`;
  }).join('');
  let di = store.items.findIndex((x) => x.id === store.detailId);
  if (di < 0 || di === bi) di = R.findIndex((_, i) => i !== bi);
  if (di < 0) { $('detailHead').innerHTML = '<p class="wf-hint">비교할 실험이 하나 더 있어야 합니다.</p>'; $('cellLegend').innerHTML = legendHtml(); $('cellChart').innerHTML = cellChartSvg(base, null); $('wfDetail').innerHTML = ''; player.setPair(base, null); return; }
  const exp = R[di];
  player.setPair(base, exp);
  $('detailHead').innerHTML = `<p><b>${esc(base.def.name)}</b> (기준) → <b>${esc(exp.def.name)}</b> <small class="muted">— 실험 목록의 "상세" 열에서 바꿀 수 있음</small></p>`;
  $('cellLegend').innerHTML = legendHtml();
  $('cellChart').innerHTML = cellChartSvg(base, exp);
  $('wfDetail').innerHTML = detailHtml(base, exp);
}
$('listBody').addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.base) { store.baseId = t.dataset.base; if (store.detailId === store.baseId) store.detailId = null; }
  if (t.dataset.detail) store.detailId = t.dataset.detail;
  save(); render();
});
$('listBody').addEventListener('click', (e) => {
  const t = e.target;
  if (t.dataset.load) { setForm(store.items.find((x) => x.id === t.dataset.load).result.def); $('fName').focus(); }
  if (t.dataset.del) {
    store.items = store.items.filter((x) => x.id !== t.dataset.del);
    if (store.baseId === t.dataset.del) store.baseId = store.items[0]?.id ?? null;
    if (store.detailId === t.dataset.del) store.detailId = null;
    save(); render();
  }
});
$('btnClear').addEventListener('click', () => { if (!store.items.length || !confirm(`저장된 실험 ${store.items.length}개를 모두 지울까요?`)) return; store.items = []; store.baseId = store.detailId = null; save(); render(); });

// ── 내보내기·가져오기 ──
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const ordered = () => { const R = results(), bi = idxOf(store.baseId); return [R[bi], ...R.filter((_, i) => i !== bi)]; };
$('btnCsv').addEventListener('click', () => { if (store.items.length) download(`wp6-whatif-${stamp()}.csv`, resultsCsv(ordered()), 'text/csv;charset=utf-8'); });
$('btnHtml').addEventListener('click', () => {
  if (!store.items.length) return;
  const R = ordered(), d = store.items.findIndex((x) => x.id === store.detailId), bi = idxOf(store.baseId);
  const ci = d < 0 || d === bi ? null : R.indexOf(results()[d]);
  download(`wp6-whatif-${stamp()}.html`, reportHtml(R, 0, ci), 'text/html;charset=utf-8');
});
$('btnJson').addEventListener('click', () => { if (store.items.length) download(`wp6-whatif-${stamp()}.json`, JSON.stringify({ kind: 'WP6_WHATIF', v: WHATIF_VERSION, baseId: store.baseId, items: store.items }, null, 1), 'application/json'); });
$('fImport').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const j = JSON.parse(await file.text());
    if (j.kind !== 'WP6_WHATIF' || j.v !== WHATIF_VERSION || !Array.isArray(j.items)) throw new Error('WP6 What-if 내보내기 파일(v1)이 아님');
    const ok = j.items.filter((x) => x?.result?.kind === 'SIMULATION' && x.result.kpi?.uph && validateDef(x.result.def).ok);
    const have = new Set(store.items.map((x) => x.id));
    for (const x of ok) store.items.push(have.has(x.id) ? { ...x, id: uid() } : x);
    store.baseId ??= j.baseId ?? store.items[0]?.id ?? null;
    save(); render(); setStatus(`가져오기 ${ok.length}개${ok.length < j.items.length ? ` (형식 오류 ${j.items.length - ok.length}개 제외)` : ''}`);
  } catch (err) { setStatus('가져오기 실패'); $('errors').innerHTML = `<li>${esc(err.message)}</li>`; }
});

setForm(defaultDef());
render();
setStatus(store.items.length ? `저장된 실험 ${store.items.length}개` : '준비');
