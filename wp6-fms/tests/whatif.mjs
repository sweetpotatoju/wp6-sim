// What-if 실험 (Phase 3) — 정의 검증 · 기준 시나리오와 같은 결과 · 기본 설정 격리 · 재현성 · 조건 변경 반영 · 비교·병목 이동 · 내보내기 · 화면 파일 연결
import fs from 'node:fs';
import path from 'node:path';
import { suite, WP6_DIR } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { POLICIES } from '../config/policies.js';
import { PRODUCTS } from '../config/products.js';
import { TIMING } from '../config/timing/index.js';
import { TIMING_PROFILES } from '../config/timing/profiles.js';
import { measure } from '../scenarios/baseline.js';
import { runSeed } from '../scenarios/whatif.js';
import { defaultDef, validateDef, defToOverrides, runExperiment, compareResults, resultsCsv, estimate, nominalCycles } from '../scenarios/whatif.js';
import { WHATIF_PRESETS, WHATIF_PLANNED } from '../scenarios/whatif-presets.js';
import { reportHtml, uphChartSvg } from '../ui/whatif-report.js';
import { encodeDef, decodeDef } from '../scenarios/whatif.js';
import { createReplay, recordTimeline, valueAt, PHASE_GROUP } from '../scenarios/whatif-replay.js';
import { CELLS, AUX } from '../config/layout.js';

const t = suite('What-if 실험 (Phase 3)');
const RUN = { hours: 2, warmupH: 0.5, seeds: [1, 2] };   // 테스트용 짧은 조건 (기준 조건 8h×3은 docs/18 결과)
const def = (x = {}) => ({ ...x, run: { ...RUN, ...(x.run ?? {}) } });
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1) 정의 검증
{
  const d0 = validateDef(defaultDef());
  t.check('기본 정의 = BASE (HOOD C안 · AMR 12 · 예비 1 · HOOD 지그 8 · WIP 7 · 예열 1h · 8h · 시드 1~3 · 고장 끔)', d0.ok && d0.def.profile === 'hood-c' && d0.def.amr.count === 12 && d0.def.amr.reserve === 1 && d0.def.amr.hoodJigs === 8 && d0.def.wipCap === 7 && d0.def.run.hours === 8 && eq(d0.def.run.seeds, [1, 2, 3]) && d0.def.run.faults === false);
  const bad = [
    [{ profile: 'hood-x' }, /profile/], [{ cycle: { C08: 30 } }, /C08/], [{ cycle: { C03: 2 } }, /cycle\.C03/], [{ amr: { count: 13 } }, /amr\.count/],
    [{ amr: { count: 4, reserve: 4 } }, /amr\.reserve/], [{ amr: { hoodJigs: 0 } }, /hoodJigs/], [{ wipCap: 0 }, /wipCap/], [{ run: { seeds: [1, 1] } }, /seeds/],
    [{ run: { hours: 100 } }, /hours/], [{ amrTime: { align: -1 } }, /align/], [{ amrTime: { warp: 1 } }, /warp/],
    [{ parallel: { C04: 2 } }, /parallel.C04/], [{ parallel: { C03: 3 } }, /parallel.C03/], [{ buffers: [{ before: 'C03', slots: 1 }] }, /Phase 5/],
  ];
  const miss = bad.filter(([x, re]) => { const v = validateDef(x); return v.ok || !v.errors.some((e) => re.test(e)); });
  t.check(`잘못된 정의 ${bad.length}종 거부 (범위 밖 · 바꿀 수 없는 셀 · AMR > C10 칸 12 · 병렬은 C03·C05 1~2대 · 버퍼는 Phase 5)`, !miss.length, miss.map(([x]) => JSON.stringify(x)).join(' '));
  t.check('AMR 대수만 바꾸면 HOOD 지그를 8개까지 먼저 채움 (3대 → HOOD 3 · 10대 → HOOD 8 + DOOR 2)', validateDef({ amr: { count: 3 } }).def.amr.hoodJigs === 3 && eq(defToOverrides({ amr: { count: 10 } }).fixtures, { mounted: { HOOD: 8, DOOR: 2 } }));
  t.check('기본값과 같은 항목은 overrides에 넣지 않음 (BASE → { timingProfile: hood-c } · DEMO → {})', eq(defToOverrides(defaultDef()), { timingProfile: 'hood-c' }) && eq(defToOverrides({ profile: 'demo' }), {}));
  const ov = defToOverrides({ cycle: { C03: 180 }, amrTime: { align: 2 } });
  t.check('What-if C/T·AMR 시간은 HOOD 사이클 키·timing 키에 가정값(ASSUMED)으로', ov.time['C03.cycle.HOOD'] === 180 && ov.timeSrc['C03.cycle.HOOD'] === 'ASSUMED' && ov.time['amr.align'] === 2 && !Object.keys(ov.time).some((k) => k.includes('DOOR')));
  const bad2 = WHATIF_PRESETS.filter((p) => !validateDef(p.def).ok);
  t.check(`기본 실험 ${WHATIF_PRESETS.length}종 정의 유효 · 병렬·버퍼(${WHATIF_PLANNED.map((p) => p.id).join(' ')})는 미구현 목록에만`, !bad2.length && WHATIF_PRESETS[0].id === 'BASE' && !WHATIF_PRESETS.some((p) => WHATIF_PLANNED.some((q) => q.id === p.id)), bad2.map((p) => p.id).join(' '));
}

// 2) 격리 — What-if 실행 전후 기본 설정 객체·기본 실행 해시가 같다
const frozen = () => JSON.stringify({ POLICIES, PRODUCTS, TIMING, TIMING_PROFILES });
const defaultHash = () => { const s = createSim({ seed: 1 }); s.advanceTo(1.5 * 3600e3); return s.hash(); };
const cfgBefore = frozen(), hashBefore = defaultHash();

// 3) BASE = 기준 시나리오 측정기(bottleneck-report)와 같은 실행
const base = runExperiment(def());
const ref = measure({ timingProfile: 'hood-c' }, { ...RUN });
t.check('BASE 정의 = 기준 시나리오 측정(hood-c)과 시드별 해시·UPH 동일', eq(base.seeds.map((s) => s.hash), ref.runs.map((r) => r.hash)) && base.kpi.uph.mean === ref.uph.mean, `${base.seeds.map((s) => s.hash).join(' ')} · UPH ${base.kpi.uph.mean}`);
t.check('결과는 시뮬레이션 실행값으로 표시 · 계산 추정은 따로 (kind 구분)', base.kind === 'SIMULATION' && base.estimate.kind === 'ESTIMATE' && Math.abs(base.estimate.uphCeil - 3600 / 202) < 1e-9 && base.estimate.maxCtCell === 'C03');

// 4) 재현성
const e1 = runExperiment(def({ name: 'C03 150', cycle: { C03: 150 } }));
const e1b = runExperiment(def({ name: 'C03 150', cycle: { C03: 150 } }));
t.check('같은 정의 재실행 → 시드별 해시·KPI 동일', eq(e1.seeds, e1b.seeds) && eq(e1.kpi, e1b.kpi) && eq(e1.cells, e1b.cells));

// 5) 조건 변경이 실제로 반영되는지
t.check('C03 C/T 150초 → C03 정미 시간 약 150초 (편차·순간 정지 포함 148~158)', e1.cells.C03.netS > 148 && e1.cells.C03.netS < 158, `정미 ${e1.cells.C03.netS.toFixed(1)}초 (기준 ${base.cells.C03.netS.toFixed(1)})`);
t.check('C/T 바꾼 키는 KPI 출처에 가정값으로 집계 (C03 DERIVED → ASSUMED, +1)', e1.basis.assumed === base.basis.assumed + 1, `기준 ${base.basis.assumed} · 실험 ${e1.basis.assumed}`);
const c1 = compareResults(base, e1);
t.check('C03 단축 → UPH 증가 · 기준 대비 % 계산', c1.uph.pct > 0.1 && Math.abs(c1.uph.pct - (e1.kpi.uph.mean - base.kpi.uph.mean) / base.kpi.uph.mean) < 1e-12, `${base.kpi.uph.mean.toFixed(2)} → ${e1.kpi.uph.mean.toFixed(2)} (${(c1.uph.pct * 100).toFixed(1)}%)`);
const a8 = runExperiment(def({ name: 'AMR 8', amr: { count: 8 } }));
t.check('AMR 8대 → 시뮬레이션 AMR 8대 · HOOD 지그 8 · 교착 없음', a8.amrCount === 8 && eq(a8.overrides.fixtures, { mounted: { HOOD: 8, DOOR: 0 } }) && a8.kpi.deadlocks.mean === 0);
const w2 = runExperiment(def({ name: 'WIP 2', wipCap: 2 }));
const c2 = compareResults(base, w2);
t.check('WIP 상한 2 → 병목이 WIP 부족으로 이동 (병목 이동 표시)', w2.bottleneck.type === 'WIP_LIMIT' && c2.bottleneck.moved && c2.uph.pct < 0, `${c2.bottleneck.text} · UPH ${(c2.uph.pct * 100).toFixed(1)}%`);
t.check('같은 결과끼리 비교 → 병목 유지 · 변화 0', !compareResults(base, base).bottleneck.moved && compareResults(base, base).uph.delta === 0);
const other = runExperiment(def({ name: '시드 다름', run: { seeds: [3] } }));
t.check('실행 조건이 다르면 비교 경고 (comparable=false)', compareResults(base, other).comparable === false && compareResults(base, e1).comparable === true);

// 2) 격리 확인 (위의 실험 7회 뒤)
t.check('What-if 실행 뒤 기본 설정(POLICIES·PRODUCTS·TIMING·프로필) 변화 없음', frozen() === cfgBefore);
t.check('What-if 실행 뒤 기본 실행 재현 해시 동일', defaultHash() === hashBefore, hashBefore);

// 6) 저장·내보내기
const rt = JSON.parse(JSON.stringify(e1));
t.check('결과 JSON 왕복 후에도 같은 비교 결과 (저장·가져오기)', eq(compareResults(base, rt), c1));
const csv = resultsCsv([base, e1, w2]);
const lines = csv.trim().split('\r\n');
t.check('CSV: BOM · 실험 3행 + 셀별 행 · 기준 대비 % · 계산 추정은 참고 열', csv.startsWith('﻿') && lines.length === 1 + 3 + 1 + 1 + 3 * Object.keys(base.cells).length && /기준 대비 UPH %/.test(lines[0]) && /계산 추정/.test(lines[0]) && lines[2].includes('시뮬레이션'));
const evil = { ...e1, def: { ...e1.def, name: '<img src=x onerror=alert(1)>' } };
const html = reportHtml([base, evil], 0, 1);
t.check('HTML 보고서: 독립 파일(스크립트 없음) · 차트·조건·해시 포함 · 이름 이스케이프', !/<script/i.test(html) && html.includes('<svg') && html.includes(base.seeds[0].hash) && !html.includes('<img src=x') && html.includes('&lt;img'));
t.check('UPH 차트: 실험마다 막대 1개 · 시드별 점', (uphChartSvg([base, e1]).match(/class="bar(-base)?"/g) ?? []).length === 2 && (uphChartSvg([base, e1]).match(/class="dot"/g) ?? []).length === 4);

// 7) 화면 파일 연결 (브라우저 없이 확인할 수 있는 범위)
{
  const rd = (f) => fs.readFileSync(path.join(WP6_DIR, f), 'utf8');
  const imports = (f) => [...rd(f).matchAll(/from '([^']+)'/g)].map((m) => path.join(path.dirname(path.join(WP6_DIR, f)), m[1]));
  const files = ['ui/whatif.js', 'ui/whatif-worker.js', 'ui/whatif-report.js', 'ui/whatif-replay.js', 'scenarios/whatif.js', 'scenarios/whatif-replay.js'];
  const missing = files.flatMap(imports).filter((p) => !fs.existsSync(p));
  const page = rd('whatif.html');
  const refs = [...page.matchAll(/(?:src|href)="([^"#]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('http'));
  const missRef = refs.filter((u) => !fs.existsSync(path.join(WP6_DIR, u === './' ? 'index.html' : u)));
  t.check('whatif.html · 화면·Worker 모듈의 import 경로가 모두 존재', !missing.length && !missRef.length, [...missing, ...missRef].join(' '));
  t.check('Worker는 DOM을 쓰지 않음 · 기본 화면에 What-if 링크', !/document\.|window\./.test(rd('ui/whatif-worker.js') + rd('scenarios/whatif.js') + rd('ui/whatif-report.js')) && /href="whatif\.html"/.test(rd('index.html')));
  const ids = [...rd('ui/whatif.js').matchAll(/\$\('([A-Za-z]+)'\)/g)].map((m) => m[1]);
  const noId = [...new Set(ids)].filter((id) => !page.includes(`id="${id}"`));
  t.check('화면 스크립트가 찾는 요소 id가 whatif.html에 모두 있음', !noId.length, noId.join(' '));
}
// 8) 비교 재생 (Phase 3.5) — 결과 표와 같은 실행 · 앞뒤 이동 · 시간 기록 = 결과 분해
{
  const d = def({ name: 'C03 150', cycle: { C03: 150 } }), seedHash = e1.seeds.find((x) => x.seed === 1).hash;
  const tl = recordTimeline(d, 1);
  const rp = createReplay(d, 1);
  for (let t = 0; t < rp.endMs; t += 61_237) rp.seek(t);   // 화면처럼 불규칙한 간격
  rp.seek(rp.endMs);
  t.check('재생 끝 해시 = 시간 기록 해시 = 결과 표 시드 해시 (같은 실행)', tl.hash === seedHash && rp.hash() === seedHash, seedHash);
  const mid = createReplay(d, 1); mid.seek(1.5 * 3600e3); const f1 = JSON.stringify(mid.frame()); mid.seek(2 * 3600e3); mid.seek(1.5 * 3600e3);
  t.check('뒤로 이동 = 처음부터 다시 → 같은 시각 같은 장면', JSON.stringify(mid.frame()) === f1);
  const f = rp.frame(), groups = new Set(Object.values(PHASE_GROUP));
  const xs = [...CELLS, ...AUX].flatMap((c) => [c.x - c.w / 2, c.x + c.w / 2]), zs = [...CELLS, ...AUX].flatMap((c) => [c.z - c.d / 2, c.z + c.d / 2]);
  const out = f.amrs.filter((a) => a.x < Math.min(...xs) - 10 || a.x > Math.max(...xs) + 10 || Math.abs(a.z) > Math.max(...zs.map(Math.abs)) + 2);
  t.check('장면: AMR 12대 · 평면도 범위 안 · 셀 상태 범주 유효 · 측정 구간 UPH', f.amrs.length === 12 && !out.length && f.cells.every((c) => groups.has(c.group)) && f.uphSinceWarm > 0 && f.shipped === tl.shipped.at(-1)[1], `출하 ${f.shipped} · 측정 구간 ${f.uphSinceWarm?.toFixed(2)} UPH`);
  const sorted = Object.values(tl.phases).every((a) => a.every((x, i) => i === 0 || (x[0] >= a[i - 1][0] && x[1] !== a[i - 1][1])));
  const span = (id, g) => { const a = tl.phases[id]; let s0 = 0; for (let i = 0; i < a.length; i++) { const lo = Math.max(a[i][0], tl.warmMs), hi = Math.min(a[i + 1]?.[0] ?? tl.endMs, tl.endMs); if (a[i][1] === g && hi > lo) s0 += hi - lo; } return s0 / (tl.endMs - tl.warmMs); };
  const run1 = runSeed(d, 1), c03 = run1.cells.C03.share;
  t.check('상태 띠(1초 표본) C03 작업·교대 비중 ≈ 결과 분해 (±2%p) · 시각 순서', sorted && Math.abs(span('C03', 'work') - c03.work) < 0.02 && Math.abs(span('C03', 'swap') - c03.swap) < 0.02, `작업 ${(span('C03', 'work') * 100).toFixed(1)}% vs ${(c03.work * 100).toFixed(1)}% · 교대 ${(span('C03', 'swap') * 100).toFixed(1)}% vs ${(c03.swap * 100).toFixed(1)}%`);
  t.check('누적 출하 보간', valueAt([[0, 0], [60000, 10]], 30000) === 5 && valueAt(tl.shipped, tl.endMs) === tl.shipped.at(-1)[1]);
  const named = { name: '한글 이름 <C03>', cycle: { C03: 150 }, run: { seeds: [2] } };
  const back = decodeDef(encodeDef(named));
  let badOk = false; try { badOk = !decodeDef('%%%').ok; } catch { badOk = true; }
  t.check('3D 보기 주소(?wf=): 정의 왕복 (한글 이름 포함) · 깨진 값 거부', back.ok && back.def.name === named.name && back.def.cycle.C03 === 150 && eq(back.def.run.seeds, [2]) && badOk);
  const main = fs.readFileSync(path.join(WP6_DIR, 'app/main.js'), 'utf8');
  t.check('기본 3D 화면이 ?wf=를 같은 실행 규칙(startRun)으로 처리 · 페이지에 재생 영역', main.includes('decodeDef(raw)') && main.includes('runner.advance(t)') && main.includes('startRun(defToOverrides(WF.def)') && /id="replay"/.test(fs.readFileSync(path.join(WP6_DIR, 'whatif.html'), 'utf8')));
}
t.check('기준 C/T 표: C안 C03 202 (DERIVED) · DEMO는 단계 합 (DEMO_PLACEHOLDER)', nominalCycles('hood-c').cells.C03.s === 202 && nominalCycles('hood-c').cells.C03.src === 'DERIVED' && nominalCycles('demo').cells.C03.src === 'DEMO_PLACEHOLDER' && estimate({ profile: 'hood-c', cycle: { C03: 100 } }).maxCtCell === 'C05');
t.done();
