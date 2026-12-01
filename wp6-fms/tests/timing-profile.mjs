// 공정시간 프로필 (What-if Phase 1) — HOOD 사양 재배분 B안·C안 · 출처 구분 · DOOR 불변 · 정상 레시피에만 총 사이클 축척
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { HOOD_ASSY_SPEC, TIMING_PROFILES, profileOverrides } from '../config/timing/profiles.js';
import { validateTiming, SOURCES } from '../config/timing/index.js';
import { buildSteps } from '../cells/sequences.js';

const t = suite('공정시간 프로필 · HOOD 사양 재배분 (Phase 1)');
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const B = TIMING_PROFILES['hood-b'], C = TIMING_PROFILES['hood-c'];

// 1) 데이터 — 공정표 원본 합 · 프로필 합 · 출처 · HOOD 키만
t.check('사양 공정표 S10~A80 합 680초 (VENDOR_SPEC 원본)', sum(HOOD_ASSY_SPEC.ct) === 680 && HOOD_ASSY_SPEC.src === 'VENDOR_SPEC');
t.check('B안 셀 합 680초 · C안 630초 (A70 50초 제외)', sum(profileOverrides('hood-b').time) === 680 && sum(profileOverrides('hood-c').time) === 630);
t.check('공정 묶음 합계 보존 — C01~C04 = S10+A10+A20+A30, C05 = A40+A50, C06+C07 = A60', (() => {
  const c = profileOverrides('hood-c').time, s = HOOD_ASSY_SPEC.ct, k = (id) => c[`${id}.cycle.HOOD`];
  return k('C01') + k('C02') + k('C03') + k('C04') === s.S10 + s.A10 + s.A20 + s.A30 && k('C05') === s.A40 + s.A50 && k('C06') + k('C07') === s.A60;
})());
const entries = [B, C].flatMap((p) => Object.entries(p.entries));
t.check('셀 값 출처는 DERIVED·ASSUMED만 (VENDOR_SPEC·MEASURED로 표시하지 않음) · 근거(ref) 있음', entries.every(([, e]) => ['DERIVED', 'ASSUMED'].includes(e.src) && e.ref));
t.check('프로필은 HOOD 사이클 키만 — DOOR 키 없음', entries.every(([k]) => /^C\d\d\.cycle\.HOOD$/.test(k)));
t.check('ASSUMED 출처 허용 · 프로필 값 검증 통과', SOURCES.includes('ASSUMED') && !validateTiming(B.entries).length && !validateTiming(C.entries).length);
t.check('C안만 잠정 기준 표시', C.provisional === true && B.provisional === false && /잠정/.test(C.label));
let threw = false; try { createSim({ seed: 1, overrides: { timingProfile: 'nope' } }); } catch { threw = true; }
t.check('모르는 프로필 → 오류', threw);

// 2) 기본 실행 불변 — 프로필 없으면 사이클 키 비어 있음
const m0 = createSim({ seed: 1 }).model;
t.check('기본 실행: 프로필 없음 · HOOD·DOOR 사이클 키 null', m0.cfg.timingProfile == null && Object.keys(m0.cfg.time).filter((k) => /\.cycle\./.test(k)).every((k) => m0.cfg.time[k] == null));

// 3) 셀별 첫 작업의 기준 단계 합 (편차·순간 정지 전 s.sec)
function firstOps(over, scenario = SCENARIOS.normal, hours = 2) {
  const s = createSim({ seed: 1, scenario, overrides: over }); s.setMode('auto');
  const seen = {}, ops = [];
  for (let x = 0; x < hours * 3600; x++) {
    s.step(1);
    for (const c of Object.values(s.model.cells)) {
      const op = c.op; if (!op || seen[op.id]) continue;
      seen[op.id] = 1;
      const p = s.model.products[op.productId];
      ops.push({ cell: c.id, type: op.type, wo: op.woId, qc: p.qc, disp: p.disposition?.kind, sum: op.steps.filter((x) => !x.minor && !/-FIX-/.test(x.id)).reduce((a, x) => a + x.sec, 0) });
    }
  }
  return { s, ops };
}
const ctx = (m, type) => ({ recipe: m.cfg.products[type].recipe, product: { type, qc: null, defects: [], reworkCount: 0 }, hemEquip: 'press', T: m.cfg.time, defectLabel: (c) => c, reworkSec: () => 10 });
const demo = (cell, type) => buildSteps(cell, ctx(m0, type)).reduce((a, s) => a + s.sec, 0);
{
  const { s, ops } = firstOps({ timingProfile: 'hood-c' });
  const first = (cell, type) => ops.find((o) => o.cell === cell && o.type === type && !o.disp);
  const want = profileOverrides('hood-c').time, cells = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C09'];
  const bad = cells.filter((c) => Math.abs(first(c, 'HOOD').sum - want[`${c}.cycle.HOOD`]) > 1e-6);
  t.check('C안 HOOD 정상 작업 단계 합 = 프로필 사이클 (C03 202 · C05 142 · C09 32 …)', !bad.length, bad.map((c) => `${c} ${first(c, 'HOOD').sum.toFixed(1)}`).join(' · ') || `C03 ${first('C03', 'HOOD').sum}s`);
  const badD = cells.filter((c) => first(c, 'DOOR') && Math.abs(first(c, 'DOOR').sum - demo(c, 'DOOR')) > 1e-6);
  t.check('C안이어도 DOOR 단계 합 = DEMO (HOOD 수치를 DOOR에 쓰지 않음)', !badD.length && !!first('C03', 'DOOR'), badD.join(' · ') || `C03 DOOR ${first('C03', 'DOOR').sum.toFixed(1)}s`);
  const kb = s.kpi().basis;
  t.check('KPI 출처 표시: C안 잠정 · 실측 아님 · DOOR 시연용', kb.profile?.id === 'hood-c' && /C안/.test(kb.label) && /잠정/.test(kb.label) && /실측 아님/.test(kb.label) && /DOOR 시연용/.test(kb.label) && kb.byProduct.DOOR === '시연용 (DEMO)', kb.label);
}

// 4) 재검사·원공정 복귀는 축척하지 않음 (SC-7: WO-0002 M1 → C08 → C07 재검사, WO-0004 M2 → C06 원공정 복귀)
{
  const { s, ops } = firstOps({ timingProfile: 'hood-c' }, SCENARIOS.qualityDecision, 3);
  const T = s.model.cfg.time;
  const recheck = ops.filter((o) => o.cell === 'C07' && o.qc === 'reworked');
  const ret = ops.filter((o) => o.cell === 'C06' && o.disp === 'RETURN');
  const c07Normal = ops.find((o) => o.cell === 'C07' && o.type === 'HOOD' && !o.disp);
  const wantRe = T['C07.rearrive'] + T['C07.rescan'] + T['C07.judge'];
  const wantRet = T['C06.arrive'] + T['rework.M2.C06'] + T['check.recheck'] + T['C08.reworkReq'];
  t.check('C07 재검사 단계 합 = 재검사 timing 키 그대로 (C안 54초로 늘리지 않음)', recheck.length > 0 && recheck.every((o) => Math.abs(o.sum - wantRe) < 1e-6) && Math.abs(c07Normal.sum - 54) < 1e-6, `재검사 ${recheck.length}건 ${recheck[0]?.sum}s · 정상 C07 ${c07Normal?.sum}s`);
  t.check('C06 원공정 복귀 단계 합 = 복귀 레시피 그대로 (C안 90초로 늘리지 않음)', ret.length > 0 && ret.every((o) => Math.abs(o.sum - wantRet) < 1e-6), `복귀 ${ret.length}건 ${ret[0]?.sum}s (기대 ${wantRet}s)`);
  const c08 = ops.filter((o) => o.cell === 'C08');
  t.check('C08 재작업은 사이클 키 없음 → 영향 없음', c08.length > 0 && c08.every((o) => o.sum < 60), `C08 ${c08.length}건`);
}
t.done();
