// 시연 모드 (자동 투어) — 화면과 같은 진행기(TourDirector)를 화면 없이 돌려, 모든 기다림이 제시간에 풀리고 승인이 실행되는지 확인
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { CELLS, AUX } from '../config/layout.js';
import { TOUR, TourDirector, SPEEDS, approvePending } from '../app/tour.js';
import { reply } from '../agent/chat.js';

const t = suite('시연 모드 (자동 투어)');
const TABS = ['orders', 'exec', 'equip', 'amr', 'quality', 'agent', 'chat'];
const AREAS = new Set([...CELLS, ...(AUX ?? [])].map((c) => c.id));

// 1) 정의 검사: 시나리오·셀·탭·배속이 실제로 있는 값인지
const bad = [];
for (const s of TOUR) {
  if (!SCENARIOS[s.sc]) bad.push(`${s.sc}: 시나리오 없음`);
  for (const [i, b] of s.beats.entries()) {
    const at = `${s.sc}#${i}`;
    if (b.speed && !SPEEDS.includes(b.speed)) bad.push(`${at} 배속 ${b.speed}`);
    if (b.tab && !TABS.includes(b.tab)) bad.push(`${at} 탭 ${b.tab}`);
    if (b.view && !b.view.startsWith('AMR-') && !AREAS.has(b.view)) bad.push(`${at} 셀 ${b.view}`);
    if (!b.text) bad.push(`${at} 자막 없음`);
  }
}
t.check('투어 정의: 시나리오·셀·탭·배속이 모두 유효', !bad.length, bad.join(', '));

// 2) 화면 없이 재생: 화면 루프처럼 0.1초마다 sim을 배속만큼 진행
const DT = 0.1;
let sim, speed = 1, realS = 0;
const views = [], acts = [];
const io = {
  sim: () => sim,
  start(sc, mode) { sim = createSim({ seed: SCENARIOS[sc].seed, scenario: SCENARIOS[sc] }); sim.setMode(mode); },
  jump(sec) { sim.advanceTo(sec * 1000); },
  speed(x) { speed = x; },
  view(id) { views.push(id); if (id?.startsWith('AMR-') && !sim.model.amrs[id]) throw new Error(`AMR 없음 ${id}`); },
  tab() {},
  act(name, arg) { const r = name === 'approve' ? approvePending(sim, arg) : name === 'ask' ? { ok: !/잘 모르겠어요/.test(reply(sim, arg).text) } : name === 'dispose' ? (([c]) => ({ ok: c.state !== 'REJECTED', why: c.why }))(sim.ocs.submit({ code: 'QDE_DISPOSITION', target: arg.wo, arg: arg.arg }, 'manual')) : { ok: true }; acts.push({ name, arg, r, sc: d.scene.sc, t: sim.now }); return r; },
  end() {},
};
const d = new TourDirector(io);
d.start();
let err = null;
try {
  while (d.active && realS < 3600) { sim.advanceTo(sim.now + Math.round(DT * 1000 * speed)); d.tick(DT); realS += DT; }
} catch (e) { err = e; }
t.check('끝까지 재생 (예외 없음 · 교착 정지 없음)', !err && !d.active, err?.message ?? '');
const to = d.log.filter((r) => r.timeout);
t.check('모든 기다림(until)이 시간 제한 안에 풀림', !to.length, to.map((r) => `${r.scene}#${r.beat}`).join(', '));
const failed = acts.filter((a) => !a.r.ok);
t.check(`자동 승인 ${acts.filter((a) => a.name === 'approve').length}건 모두 실행 (만료·거부 없음)`, !failed.length, failed.map((a) => `${a.sc} ${a.arg?.rule}: ${a.r.why}`).join(', '));
t.check('시연 길이 5~10분 (발표용)', realS >= 300 && realS <= 600, `${(realS / 60).toFixed(1)}분 · 단계 ${d.total}개`);

// 3) 승인한 제안의 결과: SC-4 C03 정지·정비 뒤 재개 · SC-3 AMR-05 점검 제외
const a4 = acts.filter((a) => a.sc === 'equipmentFault' && a.name === 'approve').map((a) => a.r.id);
t.check('SC-4: R-EQ1 · R-EQ2 승인 (정지·정비 → 재개)', a4.length === 2 && a4.every(Boolean), a4.join(' → '));
const a3 = acts.filter((a) => a.sc === 'amrDelay' && a.name === 'approve');
const asks = acts.filter((a) => a.name === 'ask');
t.check('대화 단계: 질문을 알아들음', asks.length === 1 && asks.every((a) => a.r.ok));
const disp = acts.filter((a) => a.name === 'dispose');
t.check('SC-7: 셀 안 보정 → 격리(QZ) → 원공정 복귀 → HOLD → 운영자 판정(격리) 게이트 통과', disp.length === 1 && disp[0].r.ok, disp.map((a) => a.r.why ?? 'ok').join());
t.check('SC-3: 배터리(LG2) · 정지(LG1) 제안 승인', a3.length === 2 && a3.every((a) => a.r.ok), a3.map((a) => `${a.arg.key} ${a.r.id} @${(a.t / 1000).toFixed(0)}s`).join(' · '));

// 4) 조작: 다음 단계 · 다음 장면 · 장면 처음부터 · 종료
{
  const d2 = new TourDirector(io);
  d2.start(1); const s0 = d2.index; d2.next();
  const okNext = d2.index === s0 + 1;
  d2.nextScene(); const okScene = d2.scene.sc === TOUR[2].sc && d2.bi === 0;
  d2.next(); d2.restartScene(); const okRestart = d2.bi === 0 && sim.now === 434000;
  d2.togglePause(); const n0 = d2.index; d2.tick(100); const okPause = d2.index === n0;
  d2.stop();
  t.check('조작: 다음 단계 · 다음 장면 · 장면 처음부터 · 일시정지 · 종료', okNext && okScene && okRestart && okPause && !d2.active && d2.status() === null);
}
t.done();
