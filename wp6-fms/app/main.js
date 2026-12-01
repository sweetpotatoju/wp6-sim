// WP6 진입점 — 렌더러·카메라·조명, 커널 실행, 3D 뷰 갱신, 셀 선택·상세 패널, KPI.
// 시뮬레이션은 kernel/, 화면은 visualization/ (모델을 읽기만 함). 모든 움직임은 시뮬레이션 시각 기준.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createLoop, fmtClock } from './loop.js';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { TIMING_PROFILES } from '../config/timing/profiles.js';
import { startRun } from '../scenarios/baseline.js';
import { decodeDef, defToOverrides, runOfDef } from '../scenarios/whatif.js';
import { FactoryView } from '../visualization/factory-view.js';
import { useLayout, BUILDING } from '../config/layout.js';
import { cellDetailHTML } from '../ui/cell-detail.js';
import { loadWp6Models } from '../visualization/models.js';
import { Dashboard, clock } from '../ui/dashboard.js';
import { setupLighting, GFX } from '../visualization/lighting.js';
import { buildBuilding } from '../visualization/building.js';
import { TourDirector, approvePending } from './tour.js';
import { AsisView } from '../visualization/asis-view.js';
import { createAsisLine } from '../asis/line.js';
import { applyLocal } from '../config/asis.js';
import { asisDashHTML, asisStationHTML } from '../ui/asis-panel.js';
import { ASIS_SCENARIOS, ASIS_TOUR, scenarioOverrides } from '../asis/scenarios.js';

// ?wf=실험정의&seed=N — What-if 비교 재생에서 연 3D 보기 (whatif.html). 결과 표와 같은 실행 규칙(startRun: HOOD 단일 로트·자동·HOLD 10분 뒤 추천안)으로 돈다
const WF = (() => {
  const q = new URLSearchParams(location.search), raw = q.get('wf');
  if (!raw) return null;
  try {
    const v = decodeDef(raw);
    if (!v.ok) throw new Error(v.errors.join(' / '));
    const seed = Number.isInteger(+q.get('seed')) && +q.get('seed') > 0 ? +q.get('seed') : v.def.run.seeds[0];
    return { def: v.def, seed };
  } catch (e) { console.warn('What-if 정의 읽기 실패', e); return { error: String(e.message ?? e) }; }
})();
// 병렬 설비 실험(What-if Phase 4)이면 화면을 만들기 전에 그 배치로 바꾼다 (C03-B·C05-B 가상 증설 · 건물 밖 증설 구역) — 기본 실행은 바꾸지 않음
const WF_PARALLEL = !!(WF?.def && Object.keys(WF.def.parallel ?? {}).length);
if (WF_PARALLEL) useLayout(WF.def.parallel);

// 공정 보기: 'tobe' 10-Cell 유연생산(기본) · 'asis' 현행 고정 라인 (docs/20, 주소 ?scene=asis) — 아래 setProcess
let proc = 'tobe';
const asisDash = document.getElementById('asisDash');

// 기존 프로젝트 자산 (읽기 전용) — wp6-fms/server.mjs가 이 GLB만 공개한다
const SHARED = '../assets/blender/';

const statusList = document.getElementById('statusList');
const status = (key, text, cls = 'wait') => {
  let li = statusList.querySelector(`[data-k="${key}"]`);
  if (!li) { li = document.createElement('li'); li.dataset.k = key; statusList.append(li); }
  li.className = cls; li.innerHTML = text;
};

// ── 렌더러·씬 ─────────────────────────────
const host = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.localClippingEnabled = true;   // 단면 보기 (건물 재질에만 클리핑 평면, P14-A)
host.append(renderer.domElement);
const labels = new CSS2DRenderer();
labels.domElement.style.cssText = 'position:absolute;inset:0;pointer-events:none';
host.append(labels.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a2433);
scene.fog = new THREE.Fog(0x1a2433, 90, 170);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
const OVERVIEW = { pos: new THREE.Vector3(0, 64, 54), target: new THREE.Vector3(0, 0, 1) };   // 위 줄 C01~C05가 화면 위쪽 (구성도와 같음) — 84 m 건물 (P14-A)
if (BUILDING.virtual) {   // 병렬 증설 배치: 서쪽 가상 증설 구역까지 한 화면에 (가운데·거리를 사용 범위에 맞춤)
  const u = BUILDING.used, cx = (u.x0 + u.x1) / 2, k = (u.x1 - u.x0) / 79.4;
  OVERVIEW.pos.set(cx, 64 * k, 54 * k); OVERVIEW.target.set(cx, 0, 1);
}
const EXTERIOR = { pos: new THREE.Vector3(-62, 46, 74), target: new THREE.Vector3(0, 4, 0) };    // 전체 건물 보기: 건물 밖 남서쪽 공중
camera.position.copy(OVERVIEW.pos);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(OVERVIEW.target);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.48;

// 조명 (P8): 실내 환경광 + 톤 매핑 + 부드러운 그림자. ?gfx=low 이면 가벼운 설정
const lights = setupLighting(renderer, scene, { whole: { x: 0, z: 0, hw: 40, hd: 25 } });

function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h); labels.setSize(w, h);
  camera.aspect = w / h;
  // 우측 대시보드에 가리지 않게 화면 중심을 대시보드 폭의 40%만큼 왼쪽으로 (투영 창 이동 — 라벨·클릭 판정도 같은 투영 사용)
  const dw = (proc === 'asis' ? asisDash : document.getElementById('dash'))?.offsetWidth ?? 0;
  if (dw) camera.setViewOffset(w, h, Math.round(dw * 0.4), 0, w, h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ── 기존 GLB 읽기 전용 로드 (실패하면 기본 도형으로) ─────────────
const loader = new GLTFLoader();
async function loadShared(key, check) {
  status(key, `기존 자산 ${key}.glb 로드 중…`);
  try {
    const g = await loader.loadAsync(`${SHARED}${key}.glb`);
    status(key, `기존 자산 ${key}.glb (읽기 전용) · ${check(g.scene)}`, 'ok');
    return g.scene;
  } catch (e) {
    status(key, `기존 자산 ${key}.glb 로드 실패 → 기본 도형으로 표시 (${e.message})`, 'bad');
    return null;
  }
}
const SEGS = ['Seg_Base', 'Seg_Turret', 'Seg_Shoulder', 'Seg_Elbow', 'Seg_Wrist', 'Seg_Wrist2', 'Seg_Flange'];
const [arm6, amr] = await Promise.all([
  loadShared('arm6', (r) => `관절 마디 ${SEGS.filter((s) => r.getObjectByName(s)).length}/${SEGS.length}`),
  loadShared('amr', () => 'AMR 차체'),
]);
// WP6 전용 GLB (Blender 스크립트 생성) — 없으면 절차적 형상으로 대체
const wp6 = await loadWp6Models();
status('wp6glb', `WP6 모델 (Blender 생성 GLB) ${wp6.loaded}/${wp6.total}${wp6.loaded < wp6.total ? ' — 없는 모델은 기본 도형' : ''}`, wp6.loaded === wp6.total ? 'ok' : 'bad');

// ── 시뮬레이션 + 뷰 ─────────────────────────────
const view = new FactoryView(scene, { arm6, amr });
let building = buildBuilding(scene);   // 공장 건물·주변 설비 (시각 효과, 배치는 가정) — 보기 모드 3종 (P14-A). AS-IS 모드에서는 같은 건물의 AS-IS 표지판으로 바뀜
const tobeBuilding = building;
const viewSeg = document.getElementById('viewSeg');
let viewMode = new URLSearchParams(location.search).get('view') ?? 'process';
function setView(mode, moveCam = true) {   // 'building' 전체 건물 · 'process' 지붕 제거 · 'section' 단면
  if (!['building', 'process', 'section'].includes(mode)) mode = 'process';
  viewMode = mode; building.setMode(selected ? 'process' : mode);   // 셀 상세 중에는 지붕·벽이 카메라를 가리지 않게 항상 지붕 제거
  labels.domElement.style.visibility = building.mode === 'building' ? 'hidden' : '';   // 전체 건물 보기: 지붕 위에 셀 라벨이 뜨지 않게
  // 성능: 전체 건물 보기에서는 실내가 지붕에 가려 그림자 변화가 안 보이므로 그림자 맵을 다시 그리지 않음 (드로우콜 절감)
  renderer.shadowMap.autoUpdate = building.mode !== 'building'; renderer.shadowMap.needsUpdate = true;
  for (const b of viewSeg.children) b.classList.toggle('on', b.dataset.view === mode);
  if (moveCam && !selected) camGoal = mode === 'building' ? EXTERIOR : OVERVIEW;
}
viewSeg.addEventListener('click', (e) => { const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view); });
const scSel = document.getElementById('scenario');
scSel.innerHTML = Object.entries(SCENARIOS).map(([k, s]) => `<option value="${k}">${s.id} ${s.label}</option>`).join('');

if (WF?.def) scSel.insertAdjacentHTML('afterbegin', `<option value="__wf">What-if: ${WF.def.name.replace(/[<>&"]/g, '')} (시드 ${WF.seed})</option>`);
// 시나리오 목록은 모드별 (AS-IS 시나리오는 asis/scenarios.js) — 전환 때 목록·선택값을 바꿔 끼움
const TOBE_OPTS = scSel.innerHTML, ASIS_OPTS = Object.entries(ASIS_SCENARIOS).map(([k, s]) => `<option value="${k}">${s.id} ${s.label}</option>`).join('');
let sim, runner = null;
const advance = (t) => (proc === 'asis' ? asisLine.advanceTo(t) : runner ? (runner.advance(t), !sim.model.halted) : sim.advanceTo(t));
function start(key, mode = new URLSearchParams(location.search).get('mode') === 'auto' ? 'auto' : 'manual') {   // 화면 기본: 수동 운영 (IMG-5 승인 버튼)
  if (key === '__wf' && WF?.def) {
    runner = startRun(defToOverrides(WF.def), WF.seed, runOfDef(WF.def)); sim = runner.sim;   // 자동 운영 (실험 조건)
    scSel.value = key; loop?.reset();
    status('sc', `What-if 실험: ${WF.def.name} · 시드 ${WF.seed} · HOOD 단일 로트 · 자동 운영 · ${sim.kpi().basis.label}`, 'ok');
    return;
  }
  runner = null;
  const sc = SCENARIOS[key];
  // ?timing=hood-b|hood-c — HOOD 사양 재배분 공정시간 프로필 (config/timing/profiles.js). 없으면 기본 DEMO
  const tp = new URLSearchParams(location.search).get('timing');
  const profile = tp && TIMING_PROFILES[tp] ? tp : null;
  sim = createSim({ seed: sc.seed, scenario: sc, overrides: profile ? { timingProfile: profile } : {} });
  sim.setMode(mode);
  scSel.value = key;
  loop?.reset();
  status('sc', `시나리오: ${sc.id} ${sc.label} · 시드 ${sc.seed}${profile ? ` · 공정시간 ${TIMING_PROFILES[profile].short}` : ''}`, 'ok');
}
scSel.addEventListener('change', () => {
  if (proc === 'asis') { tour.stop(); startAsis(scSel.value); return; }
  if (WF_PARALLEL && scSel.value !== '__wf') { location.href = `./?sc=${scSel.value}`; return; }   // 병렬 배치 화면에서 기본 시나리오 → 기본 배치로 다시 열기
  tour.stop(); start(scSel.value);
});

// ── 셀 선택·카메라 ─────────────────────────────
const detail = document.getElementById('detail');
let selected = null, camGoal = null, followAmr = null;
function select(id) {
  selected = id; followAmr = null;
  detail.hidden = !id;
  if (proc === 'asis') {   // AS-IS: 공정 상세 — 카메라·건물 보기 규칙은 To-Be와 같음
    if (id && !asisView.st[id]) { selected = id = null; detail.hidden = true; }   // AS-IS에 없는 공정 ID (예: ?cell=C03)
    camGoal = id ? asisView.focusOf(id) : viewMode === 'building' ? EXTERIOR : OVERVIEW;
    lights.focus(id ? camGoal.target : null);
    building.setMode(id ? 'process' : viewMode);
    labels.domElement.style.visibility = building.mode === 'building' ? 'hidden' : '';
    if (id) detail.innerHTML = asisStationHTML(asisLine, id, loop.now);
    return;
  }
  camGoal = id ? view.focusOf(id) : OVERVIEW;
  lights.focus(id ? camGoal.target : null);   // 셀 상세: 그림자 범위를 그 셀로 (더 선명하게)
  building.setMode(id ? 'process' : viewMode);   // 셀 상세: 지붕·벽 숨김 → 나오면 원래 보기 모드
  labels.domElement.style.visibility = building.mode === 'building' ? 'hidden' : '';
  if (!id && viewMode === 'building') camGoal = EXTERIOR;
}
// 작업 추적 (P8): 셀 상세 보기에서 카메라 중심이 작업 중인 로봇 툴 쪽으로 천천히 따라감. 사용자가 끌어 돌리면 4초 동안 멈춤
const track = { on: new URLSearchParams(location.search).get('track') !== '0', userAt: -1e9 };
controls.addEventListener('start', () => { track.userAt = performance.now(); });
const btnTrack = document.getElementById('btnTrack');
btnTrack.classList.toggle('on', track.on);
btnTrack.addEventListener('click', () => { track.on = !track.on; btnTrack.classList.toggle('on', track.on); });
function follow(rdt) {
  if (!selected || !track.on || camGoal || performance.now() - track.userAt < 4000) return;
  const V = proc === 'asis' ? asisView : view, wp = V.workPoint(selected);
  if (!wp) return;
  const goal = V.focusOf(selected).target.lerp(wp, 0.7);   // 셀 중심과 작업 위치 사이 (셀 전체가 화면에서 벗어나지 않게)
  const d = goal.sub(controls.target).multiplyScalar(Math.min(1, rdt * 1.2));
  controls.target.add(d); camera.position.add(d);
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;   // 끌기(회전)는 선택 아님
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(proc === 'asis' ? asisView.pickables : view.pickables, false)[0];
  if (hit) select(hit.object.userData.cellId);
});
detail.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) select(null); });
addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;   // 대화 입력 중에는 단축키 무시
  if (tour.active && e.target.tagName !== 'SELECT') {   // 시연 중: Space 일시정지 · → 다음 단계 · ESC 종료
    if (e.key === ' ') { e.preventDefault(); setRunning(tour.paused); return; }
    if (e.key === 'ArrowRight') { tour.next(); return; }
    if (e.key === 'Escape') tour.stop();
  }
  if (e.key === 'Escape') select(null);
});
document.getElementById('btnView').addEventListener('click', () => select(null));

// ── KPI ─────────────────────────────
function showKpi() {
  const k = sim.kpi(), m = sim.model;
  const states = {}; for (const c of Object.values(k.cells)) states[c.state] = (states[c.state] ?? 0) + 1;
  status('kpi', `출하 <b>${k.shipped}</b> (후드 ${k.shippedBy.HOOD ?? 0} · 도어 ${k.shippedBy.DOOR ?? 0}) · UPH ${k.simH > 0.05 ? k.uph.toFixed(1) : '-'} · 진행 중 ${k.wip} · NG ${k.ng} · 재작업 ${k.reworks} · 격리 ${k.scrapped}${k.basis.estimate ? ` <span class="est" title="${k.basis.profile ? `${k.basis.profile.label} — ${k.basis.profile.note}` : '공정시간이 DEMO_PLACEHOLDER — 실측값 입력 전 (config/timing)'}">${k.basis.label}</span>` : ""}`, "ok");
  status('lots', `생산지시: ${k.lots.map((l) => `${l.type === 'HOOD' ? '후드' : '도어'} ${l.done}/${l.qty} ${l.state === 'DONE' ? '완료' : l.state === 'RUN' ? '생산중' : '대기'}`).join(' · ')}`, 'ok');
  status('cells', `셀: 작업 ${states.BUSY ?? 0} · 막힘 ${states.BLOCKED ?? 0} · 이상 ${states.FAULT ?? 0} · 정지 ${states.STOPPED ?? 0}`, states.FAULT || states.STOPPED ? 'bad' : 'ok');
  status('amr', `AMR: 이동 ${k.amr.moving} · 셀 안 ${k.amr.inCell} · 대기 ${k.amr.idle} · 충전 ${k.amr.charging} · 평균 SOC ${k.amr.avgSoc.toFixed(0)}% · JCS 교체 ${k.swaps}`, 'ok');
  if (m.halted) status('halt', '교착 미해결 — 시뮬레이션 정지', 'bad');
  if (new URLSearchParams(location.search).get('stats')) status('gfx2', meshBreakdown(), 'wait');
  showGfx();
}
function showGfx() {
  // 성능 (B-8): 25 fps 미만이 10초 넘게 이어지면 가벼운 그래픽 전환 링크 (실제 GPU 성능은 PC마다 다름)
  const lowLink = GFX !== 'low' && perf.slowSince && performance.now() - perf.slowSince > 10000 ? ` · <a href="${(() => { const q = new URLSearchParams(location.search); q.set('gfx', 'low'); return `?${q}`; })()}" style="color:#ffc65a">느림 → 가벼운 그래픽으로 전환</a>` : '';
  status('gfx', `렌더: ${perf.fps ? perf.fps.toFixed(0) : '-'} fps · 드로우콜 ${perf.calls} · 삼각형 ${(perf.tris / 1000).toFixed(0)}k · 그래픽 ${GFX === 'low' ? '가벼움 (?gfx=low)' : '고품질'}${lowLink}`, perf.fps && perf.fps < 30 ? 'bad' : 'ok');
}
// 렌더 통계 (docs/07 4절 성능 기준 확인용): 실시간 프레임률·드로우콜·삼각형
// ?stats=1: 그려지는 메시 수를 분류별로 (최적화 확인용)
function meshBreakdown() {
  const cnt = {}, cat = (o) => { let x = o; while (x.parent && x.parent !== view.root) x = x.parent; const u = x.userData; return x.parent === view.root ? (u.kind ?? x.type) : 'scene'; };
  scene.traverseVisible((o) => { if (o.isMesh || o.isLine || o.isPoints) { const k = `${cat(o)}${o.isLine ? '·line' : ''}${o.castShadow ? '·sh' : ''}`; cnt[k] = (cnt[k] ?? 0) + 1; } });
  return Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ');
}
const perf = { fps: 0, calls: 0, tris: 0, n: 0, t0: performance.now() };

// ── 운영 대시보드 (OCS · Agent) ─────────────────────────────
const dash = new Dashboard(document.getElementById('dash'), () => sim, { onFocus: (id) => focusOn(id), meta: () => ({ key: scSel.value, scenario: scSel.value === '__wf' ? `What-if ${WF.def.name} (시드 ${WF.seed})` : `${SCENARIOS[scSel.value].id} ${SCENARIOS[scSel.value].label}` }) });   // 대화 답에 나온 셀·AMR로 카메라 이동
function focusOn(id) { if (id?.startsWith('AMR-')) { select(null); followAmr = id; } else select(id ?? null); }

// ── 시연 모드 (자동 투어, app/tour.js) — 장면마다 시나리오를 새로 시작하고 카메라·탭·자막·승인을 진행기가 조작 ──
const tourEl = document.getElementById('tour'), btnTour = document.getElementById('btnTour');
const tobeTour = new TourDirector({
  sim: () => sim,
  start: (key, mode) => { if (WF_PARALLEL) { location.href = './?tour=1'; return; } start(key, mode); },
  jump(sec) { const ms = Math.round(sec * 1000); advance(ms); loop.reset(ms); },
  speed: (x) => setSpeed(x),
  view: (id) => focusOn(id),
  tab(k) { dash.tab = k; dash.render(true); },
  act(name, arg) {
    if (name === 'compare') { dash.tab = 'agent'; dash.runCompare(); return { ok: true }; }
    if (name === 'ask') { dash.tab = 'chat'; dash.ask(arg); return { ok: true }; }
    if (name === 'dispose') { const [r] = sim.ocs.submit({ code: 'QDE_DISPOSITION', target: arg.wo, arg: arg.arg }, 'manual'); dash.tab = 'quality'; dash.render(true); return { ok: r.state !== 'REJECTED', why: r.why }; }   // 시연: 운영자 HOLD 판정
    const r = approvePending(sim, arg); dash.render(true); return r;
  },
  end() { tourEl.hidden = true; dash.el.classList.remove('tour-hint'); btnTour.classList.remove('on'); },
});
// AS-IS 시연: 같은 진행기, AS-IS 시나리오·라인 모델로 (승인·탭 조작 없음 — 카메라·배속·자막만)
const asisTour = new TourDirector({
  sim: () => asisLine,
  start: (key) => startAsis(key),
  jump(sec) { const ms = Math.round(sec * 1000); asisLine.advanceTo(ms); loop.reset(ms); },
  speed: (x) => setSpeed(x),
  view: (id) => select(id ?? null),
  tab() {},
  act: () => ({ ok: true }),
  end() { tourEl.hidden = true; btnTour.classList.remove('on'); },
}, ASIS_TOUR);
let tour = tobeTour;   // 지금 모드의 시연 진행기
tourEl.innerHTML = `<div class="tr-head"><b class="tr-scene"></b><span class="tr-step"></span><span class="tr-wait">기다리는 중…</span></div>
  <div class="tr-text"></div><div class="tr-bar"><i></i></div>
  <div class="tr-btns"><button data-t="pause"></button><button data-t="next" title="→">다음 단계 ▸</button><button data-t="scene">다음 장면 ⏭</button><button data-t="restart">장면 처음부터</button><button data-t="stop" title="ESC">✕ 종료</button></div>`;
const tq = (s) => tourEl.querySelector(s);
function showTour() {   // 자막 패널은 한 번 만들고 글자·막대만 바꾼다 (버튼을 누르는 중에 다시 그려지지 않게)
  const st = tour.status();
  if (!st) return;
  tourEl.hidden = false; btnTour.classList.add('on');
  tq('.tr-scene').textContent = `시연 ${st.sceneNo}/${st.scenes} · ${st.scene}`;
  tq('.tr-step').textContent = `단계 ${st.step}/${st.steps}`;
  tq('.tr-wait').hidden = !st.waiting; tq('.tr-wait').textContent = st.waitLabel;
  tq('.tr-text').textContent = st.text;
  tq('.tr-bar i').style.width = `${Math.round(st.progress * 100)}%`;
  tq('[data-t="pause"]').textContent = st.paused ? '▶ 계속' : '⏸ 일시정지';
  dash.el.classList.toggle('tour-hint', st.hint);   // 곧 자동 승인할 버튼을 깜빡여 표시
}
tourEl.addEventListener('click', (e) => {
  const k = e.target.closest('button[data-t]')?.dataset.t;
  if (k === 'pause') setRunning(tour.paused);
  else if (k === 'next') tour.next();
  else if (k === 'scene') tour.nextScene();
  else if (k === 'restart') tour.restartScene();
  else if (k === 'stop') tour.stop();
  showTour();
});
function startTour(si = 0) { tour.start(si); setRunning(true); showTour(); }
btnTour.addEventListener('click', () => (tour.active ? tour.stop() : startTour()));

// ── 루프 ─────────────────────────────
const simTime = document.getElementById('simTime');
let uiT = 0, loop = null;
// 주소 매개변수: ?sc=시나리오&t=시작 시각(초)&speed=배속&cell=셀&pause=1&cam=px,py,pz,tx,ty,tz (시연·화면 검증용) · tour=1 시연 모드 (숫자 = 시작 장면)
const Q = new URLSearchParams(location.search);
if (Q.get('sc') && SCENARIOS[Q.get('sc')]) scSel.value = Q.get('sc');
if (WF?.def) scSel.value = '__wf';
if (WF?.error) setTimeout(() => status('sc', `What-if 정의를 읽지 못해 기본 시나리오로 시작: ${WF.error}`, 'bad'));
start(scSel.value || 'normal');
loop = createLoop({
  advanceTo: (t) => advance(t),
  render(now, rdt) {
    simTime.textContent = `${fmtClock(now)} (${clock(now)})`;
    if (proc === 'asis') asisView.update(asisLine, now);
    else view.update(sim.model, now);
    tour.tick(rdt);
    if (followAmr) {   // 시연: AMR 따라가기 (이동 중에도 카메라가 뒤따라감)
      const p = view.amrs[followAmr]?.g.position;
      if (p) camGoal = { pos: new THREE.Vector3(p.x, 12, p.z + 10), target: new THREE.Vector3(p.x, 0.8, p.z) };
    }
    if (camGoal) {
      const k = Math.min(1, rdt * 3);
      camera.position.lerp(camGoal.pos, k); controls.target.lerp(camGoal.target, k);
      if (camera.position.distanceTo(camGoal.pos) < 0.05) camGoal = null;
    }
    follow(rdt);
    if ((uiT += rdt) > 0.3 && proc === 'asis') {
      uiT = 0; asisDash.innerHTML = asisDashHTML(asisLine, { local: asisLocal?.label, scenario: ASIS_SCENARIOS[asisSc] }); showAsisKpi(); showTour();
      if (selected) detail.innerHTML = asisStationHTML(asisLine, selected, now);
    } else if (uiT > 0.3) {
      uiT = 0; showKpi(); dash.render(); showTour();
      if (selected) detail.innerHTML = cellDetailHTML(sim.model, selected, now);
    }
    controls.update(); building.update(camera);
    renderer.render(scene, camera);
    perf.calls = renderer.info.render.calls; perf.tris = renderer.info.render.triangles;
    if (++perf.n >= 30) { const now2 = performance.now(); perf.fps = (perf.n * 1000) / (now2 - perf.t0); perf.n = 0; perf.t0 = now2; perf.slowSince = perf.fps < 25 ? perf.slowSince ?? now2 : null; }
    labels.render(scene, camera);
  },
});
const btnRun = document.getElementById('btnRun');
function setRunning(on) { loop.setRunning(on); btnRun.textContent = on ? '⏸' : '▶'; if (tour.active && tour.paused === on) tour.togglePause(); showTour(); }
btnRun.addEventListener('click', () => setRunning(!loop.running));
const speedSeg = document.getElementById('speedSeg');
function setSpeed(x) { loop.setSpeed(x); for (const b of speedSeg.children) b.classList.toggle('on', +b.dataset.speed === x); }
speedSeg.addEventListener('click', (e) => { const b = e.target.closest('button[data-speed]'); if (b) setSpeed(+b.dataset.speed); });
document.getElementById('btnRestart').addEventListener('click', () => { tour.stop(); if (proc === 'asis') { startAsis(asisSc); return; } start(scSel.value); });

// ── AS-IS 현행 라인 모드 (docs/20) — 같은 렌더러·카메라·루프를 쓰고, 씬 그룹·패널·시뮬레이션만 바꾼다 ──
// 두 모드의 시뮬레이션 시각은 따로 유지 (전환하면 그 모드가 멈췄던 시각부터 이어감)
let asisView = null, asisLine = null, asisLocal = null, asisBuilding = null, tobeNow = 0, asisSc = ASIS_SCENARIOS[Q.get('asc')] ? Q.get('asc') : 'normal', tobeSc = null;
// 왼쪽 아래 운영 현황: 모드별 줄만 보임 (불러오기·렌더 줄은 공용)
const TOBE_KEYS = ['sc', 'kpi', 'lots', 'cells', 'amr', 'halt', 'gfx2'];
function syncStatus() {
  for (const li of statusList.children) li.hidden = proc === 'asis' ? TOBE_KEYS.includes(li.dataset.k) : li.dataset.k.startsWith('asis');
  const g = statusList.querySelector('[data-k="gfx"]'); if (g && g !== statusList.lastElementChild) statusList.append(g);   // 렌더 줄은 항상 맨 아래
}
function showAsisKpi() {
  const k = asisLine.kpi(), n = {}; for (const c of Object.values(k.cells)) n[c.state] = (n[c.state] ?? 0) + 1;
  const sc = ASIS_SCENARIOS[asisSc];
  status('asis-sc', `시나리오: ${sc.id} ${sc.label} · AS-IS 현행 라인 · 시드 ${sc.seed}${asisLocal ? ` · ${asisLocal.label}` : ''}`, 'ok');
  status('asis-kpi', `완성 <b>${k.shipped}</b> · UPH ${k.t > 180000 ? k.uph.toFixed(1) : '-'} (이론 ${k.uphNominal.toFixed(1)}) · 진행 중 ${k.wip} · 리드타임 ${k.lead ? `${Math.round(k.lead)}초` : '-'} <span class="est" title="공정 단계는 일반화한 흐름 · 시간·인원·배치는 시연용 가정">시연용 가정</span>`, 'ok');
  status('asis-cells', `공정: 작업 ${(n.BUSY ?? 0) + (n.XFER ?? 0)} · 막힘 ${n.BLOCKED ?? 0} · 부품 대기 ${n.WAIT_MAT ?? 0} · 설비 정지 ${n.DOWN ?? 0} · 대기 ${n.STARVED ?? 0}`, n.WAIT_MAT || n.DOWN ? 'bad' : 'ok');
  status('asis-res', `작업자 ${k.operators} · 로봇 ${k.robots} · 지게차 공급 ${k.forklift.supply}회 · 출하 ${k.forklift.ship}회 · 팔레트 ${k.pallet}/${k.palletCap}`, 'ok');
  showGfx(); syncStatus();
}
const procSeg = document.getElementById('procSeg'), brandName = document.getElementById('brandName'), brandPhase = document.getElementById('brandPhase');
// 현장 값은 저장소에 두지 않는다: config/asis.local.js (.gitignore)가 있으면 그 값으로 덮어씀 — 없으면 가정값
async function loadAsisLocal() { try { return applyLocal((await import('../config/asis.local.js')).default); } catch { return null; } }
function newAsisLine() { const sc = ASIS_SCENARIOS[asisSc]; asisLine = createAsisLine({ seed: sc.seed, overrides: scenarioOverrides(asisSc, asisLocal) }); }
// AS-IS 시나리오 시작 (목록·다시 시작·시연 장면) — 시각 0부터
function startAsis(key) {
  asisSc = ASIS_SCENARIOS[key] ? key : 'normal'; newAsisLine();
  if (proc === 'asis') { scSel.value = asisSc; loop?.reset(0); asisDash.innerHTML = asisDashHTML(asisLine, { local: asisLocal?.label, scenario: ASIS_SCENARIOS[asisSc] }); showAsisKpi(); if (selected) detail.innerHTML = asisStationHTML(asisLine, selected, 0); }
}
async function setProcess(p, { url = true } = {}) {
  p = p === 'asis' ? 'asis' : 'tobe';
  if (p === proc) return;
  tour.stop();
  if (p === 'asis') {
    select(null);
    if (!asisLine) {
      if (setProcess.loading) return;   // 처음 전환 중 연속 클릭 — 로컬 값 읽기가 끝나기 전 두 번째 전환이 겹치지 않게
      setProcess.loading = true; asisLocal = await loadAsisLocal(); newAsisLine(); setProcess.loading = false;
      if (proc === p) return;
    }
    asisView ??= new AsisView(scene, { arm6, amr });
    // 같은 건물 (To-Be와 같은 벽·지붕·부대설비) — To-Be 전용 표지·설비만 바꾸거나 뺌
    asisBuilding ??= buildBuilding(scene, {
      sign: 'WP6 AS-IS 현행 후드 조립 라인 (일반화 · 가정 배치)', cellDrops: false, forklifts: AsisView.forkliftLanes(asisLine.model),
      hideProps: ['C10-PANEL', 'QZ-OUT'], propLabels: { OFFICE: '생산 사무실', 'RACK-N': '부품 보관 랙' }, doorLabels: { 'SH-QZ': '자재 반출' },
    });
    tobeNow = loop.now; proc = 'asis';
    view.root.visible = false; tobeBuilding.root.visible = false; asisView.root.visible = true;
    building = asisBuilding; building.root.visible = true;
    loop.reset(asisLine.now);
    tobeSc = scSel.value; scSel.innerHTML = ASIS_OPTS; scSel.value = asisSc; tour = asisTour;
    asisDash.hidden = false; asisDash.innerHTML = asisDashHTML(asisLine, { local: asisLocal?.label, scenario: ASIS_SCENARIOS[asisSc] }); showAsisKpi();
  } else {
    proc = 'tobe'; selected = null; detail.hidden = true;
    asisView.root.visible = false; asisBuilding.root.visible = false; view.root.visible = true;
    building = tobeBuilding; building.root.visible = true;
    asisDash.hidden = true; loop.reset(tobeNow);
    scSel.innerHTML = TOBE_OPTS; scSel.value = tobeSc; tour = tobeTour;
    showKpi(); dash.render(true); syncStatus();
  }
  setView(viewMode, false);
  document.body.classList.toggle('asis', p === 'asis');
  for (const b of procSeg.children) b.classList.toggle('on', b.dataset.proc === p);
  brandName.textContent = p === 'asis' ? '유연생산 AS-IS 현행 라인' : '유연생산 10-Cell 시뮬레이터';
  brandPhase.textContent = p === 'asis' ? '현행 고정 라인 · 시연용 가정값' : 'v4 · P10~P13 + P14-A';
  btnTour.title = p === 'asis' ? 'AS-IS 시연: 현행 라인 흐름 → 설비 정지 전파 → 부품 공급 지연 (카메라·자막 자동)' : '시연 모드: SC-1 → SC-4 → SC-3 → SC-6 자동 재생 (카메라·자막·승인) · 주소 ?tour=1';
  camGoal = viewMode === 'building' ? EXTERIOR : OVERVIEW;   // 같은 건물 → 같은 카메라 (두 모드를 같은 시점에서 비교)
  lights.focus(null); resize();
  if (url) { const q = new URLSearchParams(location.search); if (p === 'asis') q.set('scene', 'asis'); else { q.delete('scene'); q.delete('asc'); } history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}`); }
}
procSeg.addEventListener('click', (e) => { const b = e.target.closest('button[data-proc]'); if (b) setProcess(b.dataset.proc); });
asisDash.addEventListener('click', (e) => { const r = e.target.closest('tr[data-cell]'); if (r) select(r.dataset.cell); });
if (Q.get('t') && Q.get('scene') !== 'asis') { const t0 = Math.round(+Q.get('t') * 1000); advance(t0); loop.reset(t0); }
if (Q.get('speed')) setSpeed(+Q.get('speed'));
if (Q.get('cam')) { const [px, py, pz, tx, ty, tz] = Q.get('cam').split(',').map(Number); camGoal = { pos: new THREE.Vector3(px, py, pz), target: new THREE.Vector3(tx, ty, tz) }; camera.position.copy(camGoal.pos); controls.target.copy(camGoal.target); camGoal = null; }
if (Q.get('pause')) { loop.setRunning(false); btnRun.textContent = '▶'; }
if (Q.get('cell') && Q.get('scene') !== 'asis') { select(Q.get('cell')); camera.position.copy(camGoal.pos); controls.target.copy(camGoal.target); camGoal = null; }
showKpi(); dash.render(); if (selected) detail.innerHTML = cellDetailHTML(sim.model, selected, sim.now);   // 첫 화면부터 패널 채움 (UI 갱신 주기를 기다리지 않음)
if (Q.get('cam')) { const [px, py, pz, tx, ty, tz] = Q.get('cam').split(',').map(Number); camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); }
if (Q.get('tour') && Q.get('scene') !== 'asis') startTour((+Q.get('tour') || 1) - 1);
if (Q.get('tab')) { dash.tab = Q.get('tab'); dash.render(true); }
for (const q of Q.getAll('ask')) dash.ask(q);   // ?ask=문장 (여러 번 가능) — 대화 탭에 질문 (화면 검증·시연용)
setView(viewMode, viewMode === 'building');   // 주소 ?view= (기본: 지붕 제거)
if (Q.get('scene') === 'asis') {   // 주소 ?scene=asis — AS-IS 현행 라인으로 시작 (cell=공정 · cam=카메라도 그대로 적용)
  await setProcess('asis', { url: false });
  if (Q.get('cell')) { select(Q.get('cell')); camera.position.copy(camGoal.pos); controls.target.copy(camGoal.target); camGoal = null; }
  else { camera.position.copy(camGoal.pos); controls.target.copy(camGoal.target); camGoal = null; }
  if (Q.get('cam')) { const [px, py, pz, tx, ty, tz] = Q.get('cam').split(',').map(Number); camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); }
  if (Q.get('t')) { const t0 = Math.round(+Q.get('t') * 1000); asisLine.advanceTo(t0); loop.reset(t0); }
  if (Q.get('tour')) startTour((+Q.get('tour') || 1) - 1);   // ?scene=asis&tour=1 — AS-IS 시연
}
