// 공정시간 외부 설정 (P10, docs/13 · docs/15 5절) — 키·출처·합산 규칙·가져오기·KPI 표시
import fs from 'node:fs';
import path from 'node:path';
import { suite, WP6_DIR } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { DEFAULT_TIMING } from '../config/timing/default.js';
import { TIMING, validateTiming, timingBasis } from '../config/timing/index.js';
import { importTiming } from '../tools/import-timing.mjs';
import { buildSteps } from '../cells/sequences.js';

const t = suite('공정시간 외부 설정 (P10)');
const H = 3600e3;
const run = (over = {}, hours = 1) => { const s = createSim({ seed: 1, scenario: SCENARIOS.normal, overrides: over }); s.setMode('auto'); s.advanceTo(hours * H); return s; };

// 1) 키·출처
const keys = Object.keys(DEFAULT_TIMING);
t.check(`기본값 ${keys.length}개 키 — 모두 DEMO_PLACEHOLDER · 단위 있음`, keys.every((k) => DEFAULT_TIMING[k].src === 'DEMO_PLACEHOLDER' && DEFAULT_TIMING[k].unit));
t.check('필수 분류 키 존재 (단계·사이클·로봇·AMR·지그 교체·검사·재작업·정지·복구)',
  ['C03.mainPerPoint', 'C03.cycle.HOOD', 'C06.toolChange', 'amr.speedLane', 'amr.align', 'jcs.swap', 'C07.scan', 'rework.W1', 'fault.C03.mtbfH', 'fault.mttrMax', 'ops.maint'].every((k) => k in DEFAULT_TIMING));
const seq = fs.readFileSync(path.join(WP6_DIR, 'cells/sequences.js'), 'utf8');
const literal = seq.split('\n').filter((l) => /S\('C\d\d-[\w-]+', [^)]*?, \d/.test(l));
t.check('작업 단계 시간에 숫자를 직접 쓰지 않음 (모두 timing 키)', !literal.length, literal.slice(0, 3).join(' | '));

// 2) 값 이전 = 동작 불변 · site 값 적용 시 변화
const h0 = run().hash();
t.check('기본값을 overrides.time으로 다시 넣어도 결과 동일', run({ time: { 'C03.mainPerPoint': DEFAULT_TIMING['C03.mainPerPoint'].v } }).hash() === h0, h0);
const s1 = run({ time: { 'C03.mainPerPoint': 2.0 }, timeSrc: { 'C03.mainPerPoint': 'MEASURED' } });
t.check('실측값 적용 → 결과 변화 · KPI 출처 집계에 반영', s1.hash() !== h0 && s1.kpi().basis.measured === 1, s1.kpi().basis.label);
t.check('시간을 바꿔도 직접 지정한 정책(faults.mtbfH)은 유지', createSim({ seed: 1, overrides: { time: { 'ops.maint': 90 }, faults: { mtbfH: { C03: 0.5 } } } }).model.cfg.faults.mtbfH.C03 === 0.5
  && createSim({ seed: 1, overrides: { time: { 'ops.maint': 90 } } }).model.cfg.ops.maintS === 90);

// 3) 합산 규칙 — 총 사이클만 / 둘 다 / 없음 (중복 계산 없음)
{
  const m0 = createSim({ seed: 1 }).model, ctx = (m) => ({ recipe: m.cfg.products.HOOD.recipe, product: { type: 'HOOD', qc: null, defects: [], reworkCount: 0 }, hemEquip: 'press', T: m.cfg.time, defectLabel: (c) => c, reworkSec: () => 10 });
  const base = buildSteps('C03', ctx(m0)).reduce((a, s) => a + s.sec, 0);
  const sumOf = (over) => {   // 첫 C03 작업의 단계 기준 시간 합 (편차·순간 정지 전 값 = s.sec)
    const s = createSim({ seed: 1, scenario: SCENARIOS.normal, overrides: over });
    while (!s.model.cells.C03.op) s.step(1);
    return { sum: s.model.cells.C03.op.steps.filter((x) => !x.minor).reduce((a, x) => a + x.sec, 0), m: s.model };
  };
  const only = sumOf({ time: { 'C03.cycle.HOOD': 70 }, timeSrc: { 'C03.cycle.HOOD': 'MEASURED' } });
  t.check('총 사이클만 실측 → 단계를 비율대로 축척, 합 = 총 사이클 (DERIVED)', Math.abs(only.sum - 70) < 1e-6 && only.m.cells.C03.op.steps.every((x) => x.minor || x.derived), `기준 합 ${base.toFixed(1)}s → ${only.sum.toFixed(1)}s`);
  const both = sumOf({ time: { 'C03.cycle.HOOD': 70, 'C03.mainPerPoint': 2.4 }, timeSrc: { 'C03.cycle.HOOD': 'MEASURED', 'C03.mainPerPoint': 'MEASURED' } });
  t.check('단계·총 사이클 둘 다 → 단계 사용(더하지 않음) · 차이 > 10% 경고', Math.abs(both.sum - base) < 1e-6 && both.m.log.some((e) => e.type === 'CYCLE_MISMATCH' && e.cell === 'C03'), `단계 합 ${both.sum.toFixed(1)}s · 총 70s`);
  t.check('입력 없음(null) → DEMO 단계 합', Math.abs(sumOf({}).sum - base) < 1e-6);
}

// 4) CSV 가져오기
{
  const ok = importTiming('key,value,unit,source,ref,date,note\nC03.mainPerPoint,2.1,s,MEASURED,측정 #12,2026-11-20,\nC05.cycle.HOOD,52,s,VENDOR_SPEC,사양서 p.4,,\n');
  t.check('CSV → site.js (실측·사양 2키, 오류 없음)', !ok.errors.length && ok.entries['C03.mainPerPoint'].v === 2.1 && /export const SITE_TIMING/.test(ok.js));
  const bad = importTiming('key,value,unit,source\nC99.foo,1,s,MEASURED\nC03.mainPerPoint,2,m/s,MEASURED\nC03.cv,1.5,ratio,MEASURED\nC03.exit,1,s,GUESS\nC03.verify,1,s,MEASURED\nC03.verify,1,s,MEASURED\n');
  t.check('CSV 오류 검출: 모르는 키 · 단위 · 범위 · 출처 · 중복', bad.errors.length === 5, bad.errors.join(' / '));
  t.check('현재 site.js 값 검증 통과', !validateTiming((await import('../config/timing/site.js')).SITE_TIMING).length);
}

// 5) KPI 출처 표시
t.check('실측 없음 → KPI "시연용 추정"', timingBasis(createSim({ seed: 1 }).model.cfg).estimate && /시연용 추정/.test(createSim({ seed: 1 }).kpi().basis.label), TIMING && createSim({ seed: 1 }).kpi().basis.label);
t.done();
