// AS-IS 현행 라인 모드 (docs/20) — 라인 모델 · 동작 계획 · 화면 연결 · 공개 저장소 표기 규칙
import fs from 'node:fs';
import path from 'node:path';
import { suite, WP6_DIR } from './lib.mjs';
import { createAsisLine, asisKpi, stationProgress } from '../asis/line.js';
import { planStation, robotsOf, solveRobot, productPose, productLook, operatorPose, forkliftPoses, OPERATORS, supplyRoute, shipRoute, transferSegments } from '../asis/motion.js';
import { ASIS_STATIONS, ASIS_LINE, ASIS_ORDER, ASIS_REF, ASIS_BUILDING, ASIS_RACKS, applyLocal } from '../config/asis.js';
import { BUILDING } from '../config/layout.js';
import { ASIS_SCENARIOS, ASIS_TOUR, scenarioOverrides } from '../asis/scenarios.js';
import { TourDirector, SPEEDS } from '../app/tour.js';

const t = suite('AS-IS 현행 라인 모드');
const H8 = 8 * 3600e3;

// 1. 라인 모델
const L = createAsisLine({ seed: 1 }); L.advanceTo(H8);
const k = L.kpi(), m = L.model;
const sums = ASIS_ORDER.every((id) => Object.values(k.cells[id].acc).reduce((a, b) => a + b, 0) === k.t);
t.check('공정별 상태 시간 합 = 경과 시간 (9개 공정)', sums);
t.check('제품 보존: 생성 = 출하 + 진행 중', k.created === k.shipped + k.wip, `${k.created} = ${k.shipped} + ${k.wip}`);
const ctMax = Math.max(...ASIS_LINE.map((id) => ASIS_STATIONS[id].ct));
t.check('이론 UPH = 3600 ÷ 가장 긴 라인 C/T · 실행 UPH는 이론의 90~100%', Math.abs(k.uphNominal - 3600 / ctMax) < 1e-9 && k.uph <= k.uphNominal + 1e-9 && k.uph >= 0.9 * k.uphNominal, `실행 ${k.uph.toFixed(2)} / 이론 ${k.uphNominal.toFixed(2)}`);
t.check('가장 바쁜 공정 = C/T가 가장 긴 공정', k.busiest === k.bottleneckNominal, `${k.busiest} vs ${k.bottleneckNominal}`);
const minLead = ASIS_LINE.reduce((s, id) => s + ASIS_STATIONS[id].ct, 0) - 0;
t.check('평균 리드타임 ≥ 라인 C/T 합 − 이송 중복', k.lead >= minLead - ASIS_LINE.length * m.run.xferS, `${k.lead.toFixed(0)}초`);
t.check('지게차: 랙 보충·팔레트 반출이 일어남 · 팔레트 수 ≤ 용량', k.forklift.supply > 0 && k.forklift.ship > 0 && m.pallet.n <= m.pallet.cap, JSON.stringify(k.forklift));
const L2 = createAsisLine({ seed: 1 }); L2.advanceTo(H8 / 2); L2.advanceTo(H8);
t.check('재현성: 같은 seed · 나눠 진행해도 같은 결과', JSON.stringify(asisKpi(L2.model)) === JSON.stringify(k));
const L3 = createAsisLine({ seed: 7 }); L3.advanceTo(H8);
t.check('seed가 다르면 수작업 변동이 달라짐', L3.kpi().lead !== k.lead);
const L4 = createAsisLine({ overrides: { run: { racks: { INNER: { cap: 2, reorder: 0, label: '' } }, supplyTripS: 900 } } }); L4.advanceTo(2 * 3600e3);
t.check('부품 부족 → 첫 공정 WAIT_MAT 발생 (랙 용량 2 · 보충 15분)', L4.kpi().cells.L10.share.WAIT_MAT > 0.05, `${(L4.kpi().cells.L10.share.WAIT_MAT * 100).toFixed(0)}%`);
const L5 = createAsisLine({ overrides: { ct: { L20: 200 } } }); L5.advanceTo(H8);
t.check('C/T 덮어쓰기 → 병목 이동 (L20 200초)', L5.kpi().busiest === 'L20' && L5.kpi().bottleneckNominal === 'L20');
{ const Lr = createAsisLine({ overrides: { run: { racks: { INNER: { cap: 8 } } } } }); Lr.advanceTo(2 * 3600e3);
  t.check('랙 일부 덮어쓰기(용량만) → 보충 시점·이름 유지 · 라인이 멈추지 않음', Lr.model.racks.INNER.reorder === 3 && Lr.model.racks.INNER.label === '내판 랙' && Lr.kpi().shipped > 50, `2시간 출하 ${Lr.kpi().shipped}`); }
t.check('로컬 값 검사: 모르는 공정·음수 무시', JSON.stringify(applyLocal({ ct: { L10: 80, X99: 5, L20: -1 } }).ct) === '{"L10":80}');

// 2. 동작 계획 — 모든 로봇이 작업 목표에 닿는지 (해석적 IK, 진행률 0~1 전 구간)
const fake = (id) => {
  const mm = createAsisLine({ seed: 1 }).model;
  const s = mm.st[id]; s.state = 'BUSY'; s.t0 = 0; s.t1 = 100000;
  return mm;
};
let miss = [], total = 0;
for (const id of ASIS_ORDER) {
  if (!robotsOf(id).length) continue;
  const mm = fake(id), q = {};
  for (let i = 0; i <= 500; i++) {
    const pl = planStation(mm, id, i * 200);
    for (const [rid, tg] of Object.entries(pl.robots)) {
      const r = robotsOf(id).find((x) => x.id === rid), s = solveRobot(r, tg, q[rid]);
      q[rid] = s.q; total++;
      if (!s.ok) miss.push(`${rid}@${(i / 500).toFixed(2)}`);
    }
  }
}
t.check(`로봇 목표 IK 도달 (${total}개 표본 · 관절 한계 안)`, !miss.length, miss.slice(0, 8).join(', '));
// 용접 표시: 작업 끝에 모든 점이 용접됨
{
  const mm = fake('L20'); const end = planStation(mm, 'L20', 99999);
  t.check('스폿 용접: 작업 끝에 32점 모두 완료', end.welds.size === 32, `${end.welds.size}`);
}
// 진행 중 화면 계산이 8시간 내내 오류 없이 · 제품 위치가 모두 정해짐
{
  const R = createAsisLine({ seed: 3 }); let bad = 0, n = 0;
  for (let tt = 0; tt <= 2 * 3600e3; tt += 1700) {
    R.advanceTo(tt);
    const plans = {}; for (const id of ASIS_ORDER) plans[id] = planStation(R.model, id, tt);
    for (const p of Object.values(R.model.products)) { n++; const ps = productPose(R.model, p, tt, plans), lk = productLook(R.model, p, tt, plans); if (!ps || !Number.isFinite(ps.x + ps.y + ps.z) || !lk) bad++; }
    for (const op of OPERATORS) { const o = operatorPose(R.model, op, tt); if (!Number.isFinite(o.x + o.z + o.heading)) bad++; }
    const f = forkliftPoses(R.model, tt); if (!Number.isFinite(f.supply.x + f.ship.z)) bad++;
  }
  t.check('2시간 화면 계산 (1.7초 간격): 제품·작업자·지게차 위치 모두 유효', !bad && n > 0, `${n}개 제품 표본`);
}
{ // 공정 간 이송: 제품이 컨베이어 위를 지나감 (들어 올리지 않음) — 이송 중 높이가 컨베이어 높이(양 끝 높이 사이 직선)와 같고 구간이 끊기지 않음
  const R2 = createAsisLine({ seed: 2 }), segs = transferSegments(); let n = 0, bad = 0;
  for (let tt = 0; tt <= 3600e3; tt += 700) {
    R2.advanceTo(tt);
    for (const p of Object.values(R2.model.products)) {
      if (p.at !== 'XFER') continue;
      const x = R2.model.xfers.find((v) => v.pid === p.id), sg = segs.find((v) => v.from === x.from), ps = productPose(R2.model, p, tt); n++;
      const yLine = sg.a.y + ((sg.b.y - sg.a.y) * (ps.x - sg.a.x)) / (sg.b.x - sg.a.x);
      if (Math.abs(ps.y - yLine) > 1e-6 || Math.abs(ps.z - sg.z) > 1e-6) bad++;
    }
  }
  t.check(`이송 중 제품이 컨베이어 높이 그대로 (${n}개 표본) · 구간 ${segs.length}개 모두 지그 사이를 이음`, n > 50 && !bad && segs.length === ASIS_LINE.length - 1 && segs.every((v) => v.x1 > v.x0), `벗어남 ${bad}`);
}
{ // 옥에티 방지: 작업자가 작업대 쪽으로 돌아올 때는 항상 무언가를 들고 옴 · 지게차는 현장 도착(왕복 절반)에 보충·교체 · 서브 세트는 작업자가 대차로 옮김
  const R3 = createAsisLine({ seed: 4 }); let empty = 0, n = 0;
  for (let tt = 0; tt <= 3600e3; tt += 900) {
    R3.advanceTo(tt);
    for (const op of OPERATORS) { const o = operatorPose(R3.model, op, tt); if (o.walking && o.toHome) { n++; if (!o.carry) empty++; } }
  }
  t.check(`작업자가 작업대로 돌아올 때 빈손 없음 (${n}개 표본)`, n > 30 && !empty, `빈손 ${empty}`);
  const lg = R3.model.log, req = lg.find((e) => e.type === 'SUPPLY_REQ'), done = lg.find((e) => e.type === 'SUPPLY_DONE' && e.t > req.t);
  const R4 = createAsisLine({ seed: 1 }); R4.advanceTo(3600e3); const sreq = R4.model.log.find((e) => e.type === 'SHIP_REQ'), sdone = R4.model.log.find((e) => e.type === 'SHIP_DONE');
  t.check('지게차: 현장에 도착한 시각(왕복 절반)에 랙 보충 · 빈 팔레트 교체', done && done.t - req.t === Math.round(R3.model.run.supplyTripS * 500) && sdone && sdone.t - sreq.t === Math.round(R4.model.run.shipTripS * 500), `보충 ${done && (done.t - req.t) / 1000}초 · 교체 ${sdone && (sdone.t - sreq.t) / 1000}초`);
}
t.check('진행률: BUSY 0~1 · 끝난 뒤 1', stationProgress({ state: 'BUSY', t0: 0, t1: 100 }, 50) === 0.5 && stationProgress({ state: 'BLOCKED' }, 0) === 1);

t.check('모든 공정에 To-Be 대응 셀 표시 · 같은 건물 크기', ASIS_ORDER.every((id) => ASIS_STATIONS[id].tobe.length > 0) && ASIS_BUILDING.w === BUILDING.w && ASIS_BUILDING.d === BUILDING.d);
{ // 라인·랙·지게차 경로가 건물 안 · 지게차 통로가 셔터 줄과 같은 높이
  const inside = (x, z) => Math.abs(x) < BUILDING.w / 2 && Math.abs(z) < BUILDING.d / 2;
  const pts = [...ASIS_ORDER.flatMap((id) => { const s = ASIS_STATIONS[id]; return [[s.x - s.w / 2, s.z - s.d / 2], [s.x + s.w / 2, s.z + s.d / 2]]; }), ...Object.keys(ASIS_RACKS).flatMap((k) => supplyRoute(k)), ...shipRoute(L.model)];
  t.check('공정·랙·지게차 경로가 모두 건물 안', pts.every(([x, z]) => inside(x, z)));
}
// 2b. 시나리오 · 설비 정지 · 시연
{
  const run1h = (key) => { const sc = ASIS_SCENARIOS[key], l = createAsisLine({ seed: sc.seed, overrides: scenarioOverrides(key) }); l.advanceTo(3600e3); return l; };
  const base = run1h('normal').kpi(), stop = run1h('equipStop'), ks = stop.kpi();
  const okSums = Object.keys(ASIS_SCENARIOS).every((k) => { const kk = run1h(k).kpi(); return Object.values(kk.cells).every((c) => Object.values(c.acc).reduce((a, b) => a + b, 0) === kk.t); });
  t.check(`시나리오 ${Object.keys(ASIS_SCENARIOS).length}개 모두 실행 · 상태 시간 합 = 경과 시간`, okSums);
  t.check('설비 정지(용접 10분): 정지 시간 ≈ 600초 · 출하 감소 · 앞 공정 막힘·뒤 공정 대기 증가', Math.abs(ks.cells.L20.acc.DOWN / 1000 - 600) < 60 && ks.shipped < base.shipped && ks.cells.L10.share.BLOCKED > base.cells.L10.share.BLOCKED && ks.cells.L80.share.STARVED > base.cells.L80.share.STARVED,
    `정지 ${(ks.cells.L20.acc.DOWN / 1000).toFixed(0)}초 · 출하 ${base.shipped} → ${ks.shipped}`);
  const resumed = stop.model.log.some((e) => e.type === 'RESUME') && ks.cells.L20.done > 0;
  t.check('정지 뒤 재개 (작업 이어서 함)', resumed);
  const sd = run1h('supplyDelay').kpi(), sl = run1h('inspectSlow').kpi(), pd = run1h('palletDelay').kpi();
  t.check('공급 지연 → 첫 공정 부품 대기 · 검사 지연 → 이론 UPH 하락 · 출하 지연 → 마지막 공정 대기', sd.cells.L10.share.WAIT_MAT > 0.05 && sl.uphNominal < base.uphNominal && pd.cells.L80.share.WAIT_MAT > base.cells.L80.share.WAIT_MAT);
  // 시연: 화면 없이 0.1초 프레임으로 재생 — 모든 기다림이 제한 시간 안에 풀리는지
  let line = null, speed = 1; const views = [];
  const d = new TourDirector({
    sim: () => line, start(key) { const sc = ASIS_SCENARIOS[key]; line = createAsisLine({ seed: sc.seed, overrides: scenarioOverrides(key) }); },
    jump(sec) { line.advanceTo(sec * 1000); }, speed(x) { speed = x; }, view(id) { views.push(id); }, tab() {}, act: () => ({ ok: true }), end() {},
  }, ASIS_TOUR);
  const badDef = ASIS_TOUR.flatMap((sc) => [!ASIS_SCENARIOS[sc.sc] && sc.sc, ...sc.beats.map((b, i) => (b.view && !ASIS_STATIONS[b.view]) || (b.speed && !SPEEDS.includes(b.speed)) || !b.text ? `${sc.sc}#${i}` : null)]).filter(Boolean);
  d.start(0); let frames = 0, real = 0;
  while (d.active && frames++ < 400000) { line.advanceTo(line.now + Math.round(100 * speed)); d.tick(0.1); real += 0.1; }
  const timeouts = d.log.filter((r) => r.timeout).map((r) => `${r.scene}#${r.beat}`);
  t.check(`AS-IS 시연 정의 유효 · 끝까지 재생 · 기다림 시간 초과 없음 (${d.total}단계 · 화면 ${Math.round(real / 60)}분)`, !badDef.length && !d.active && !timeouts.length, [...badDef, ...timeouts].join(', '));
}
// 3. 화면 연결
const rd = (f) => fs.readFileSync(path.join(WP6_DIR, f), 'utf8');
const html = rd('index.html'), main = rd('app/main.js');
t.check('상단 TO-BE / AS-IS 전환 버튼 · AS-IS 패널 자리', /data-proc="tobe"/.test(html) && /data-proc="asis"/.test(html) && /id="asisDash"/.test(html));
t.check('주소 ?scene=asis 로 AS-IS 시작 · 전환 함수 · AS-IS 시나리오 목록·시연 연결', main.includes("get('scene')") && main.includes('setProcess(') && main.includes('ASIS_OPTS') && main.includes('asisTour') && !/body\.asis #(scenario|btnTour|tour)/.test(rd('ui/wp6.css')));

{ // 문서의 공정 이름이 설정과 같은지 (이름을 바꾸면 문서도 같이)
  const doc = rd('docs/20_as-is-mode.md'), readme = rd('README.md');
  const miss = ASIS_ORDER.filter((id) => !doc.includes(`${id} ${ASIS_STATIONS[id].name}`)).concat(ASIS_ORDER.filter((id) => !readme.includes(ASIS_STATIONS[id].name)).map((id) => `README:${id}`));
  t.check('문서·README 공정 이름 = config/asis.js', !miss.length, miss.join(', '));
}
// 4. 공개 저장소 표기 규칙: AS-IS 파일에 수요기업 이름·현장 공정 코드·사양 C/T를 넣지 않는다 (docs/20 1절)
const files = ['config/asis.js', 'asis/line.js', 'asis/motion.js', 'asis/scenarios.js', 'visualization/asis-view.js', 'ui/asis-panel.js', 'docs/20_as-is-mode.md'];
const text = files.filter((f) => fs.existsSync(path.join(WP6_DIR, f))).map(rd).join('\n');
// 회사명·현장 설비명 같은 고유 단어는 이 파일에 적지 않는다 (적는 순간 공개됨) —
// 저장소 밖 로컬 목록 tests/asis.banned.local.txt (한 줄에 하나, # 주석, .gitignore)가 있으면 그 단어도 함께 검사
const localList = path.join(WP6_DIR, 'tests', 'asis.banned.local.txt');
const localWords = fs.existsSync(localList) ? fs.readFileSync(localList, 'utf8').split(/\r?\n/).map((w) => w.trim()).filter((w) => w && !w.startsWith('#')) : [];
const banned = [/\bA[1-8]0\b/, /\bS10\b/, /HOOD_ASSY_SPEC/, /VENDOR_SPEC/];
const hit = [...banned.filter((re) => re.test(text)).map(String), ...localWords.filter((w) => text.includes(w)).map(() => '로컬 금지어')];
t.check(`AS-IS 파일에 현장 고유 정보 없음 (공정 코드·사양표 참조${localWords.length ? ` + 로컬 금지어 ${localWords.length}개` : ''})`, !hit.length, hit.join(' '));
t.check('AS-IS 시간 출처 = DEMO_PLACEHOLDER', ASIS_REF.src === 'DEMO_PLACEHOLDER' && ASIS_ORDER.every((id) => ASIS_STATIONS[id].ctSrc === 'DEMO_PLACEHOLDER'));
t.done();
