// 레시피·지그 전환 (P6) — 수용 기준 11(docs/07): 같은 셀에서 후드/도어 때 용접점·경로·클램프가 달라짐
// + SC-2 로트 순서 변경(OCS LOT_REORDER) → 분할·혼재 흐름·JCS 교체 + C05 해밍 설비 'roller' 옵션
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { SCENARIOS } from '../scenarios/index.js';
import { planCell, rollerPhase } from '../operations/motion-plan.js';
import { recipeGeometry, polyLength } from '../operations/recipe-geometry.js';
import { fixtureTypeOf } from '../kernel/model.js';
import { FIXTURES } from '../config/jigs.js';
import { validate } from '../ocs/gate.js';

const t = suite('레시피·지그 전환');
const S = (s) => s * 1000;
const sig = (pts) => pts.map((q) => q.map((v) => v.toFixed(3)).join(',')).join(';');

// 1) 같은 셀 · 다른 레시피 → 실제 시뮬레이션의 로봇 목표가 다름 (SC-2: 같은 라인에 후드·도어 혼재)
{
  const sim = createSim({ seed: 2, scenario: SCENARIOS.recipeChange }), m = sim.model;
  const welds = { HOOD: new Set(), DOOR: new Set() }, seal = { HOOD: new Set(), DOOR: new Set() }, c05 = { HOOD: [], DOOR: [] };
  let mismatch = 0, mixed = false, stopped = 0, typesAt = new Set();
  for (let x = 0; x <= S(2.5 * 3600); x += 250) {
    sim.advanceTo(x);
    for (const a of Object.values(m.amrs)) {
      const p = a.productId && m.products[a.productId];
      if (p && fixtureTypeOf(m, a) !== p.type) mismatch++;   // 제품은 항상 자기 종류의 변형지그 위
    }
    const live = new Set(Object.values(m.wos).filter((w) => w.state === 'IN_PROCESS').map((w) => w.type));
    if (live.size > 1) mixed = true;
    stopped += Object.values(m.cells).filter((c) => c.state === 'STOPPED' || c.state === 'FAULT').length;
    for (const cid of ['C03', 'C04', 'C05']) {
      const c = m.cells[cid], a = c.slot && m.amrs[c.slot], p = a && m.products[a.productId ?? a.lastProductId];
      if (!p || !c.op || c.op.idx < 0) continue;
      const pl = planCell(m, cid, x), step = c.op.steps[c.op.idx].id;
      typesAt.add(`${cid}:${p.type}`);
      if (cid === 'C03') for (const r of Object.values(pl.robots)) if (r.tool.fire) welds[p.type].add(r.p.map((v) => v.toFixed(2)).join(','));
      if (cid === 'C04') for (const r of Object.values(pl.robots)) if (r.tool.dispense) seal[p.type].add(r.p.map((v) => v.toFixed(1)).join(','));
      if (cid === 'C05' && step === 'C05-5' && !c05[p.type].length) c05[p.type].push(c.op.steps.find((s) => s.id === 'C05-5').ms);
    }
  }
  const G = { HOOD: recipeGeometry('HOOD'), DOOR: recipeGeometry('DOOR') };
  t.check('용접점 개수·위치가 레시피마다 다름 (C03 통전 위치)', welds.HOOD.size > 0 && welds.DOOR.size > 0 && [...welds.DOOR].some((k) => !welds.HOOD.has(k)),
    `후드 ${welds.HOOD.size}곳 · 도어 ${welds.DOOR.size}곳 (레시피 ${G.HOOD.welds.tack.length + G.HOOD.welds.main.length} · ${G.DOOR.welds.tack.length + G.DOOR.welds.main.length})`);
  t.check('실링 경로가 레시피마다 다름 (C04 도포 위치·길이)', [...seal.DOOR].some((k) => !seal.HOOD.has(k)) && polyLength(G.HOOD.seal(1).perimeter) > polyLength(G.DOOR.seal(1).perimeter));
  t.check('클램프 배치가 변형지그마다 다름 · 제품은 항상 자기 종류 지그 위', sig(FIXTURES.HOOD.clamps.map((c) => [c[0], 0, c[1]])) !== sig(FIXTURES.DOOR.clamps.map((c) => [c[0], 0, c[1]])) && FIXTURES.HOOD.clamps.length !== FIXTURES.DOOR.clamps.length && mismatch === 0, `불일치 샘플 ${mismatch}`);
  t.check('C05 해밍 시간이 헴 길이에 비례 (후드 > 도어)', c05.HOOD[0] > c05.DOOR[0], `후드 ${(c05.HOOD[0] / 1000).toFixed(1)}s · 도어 ${(c05.DOOR[0] / 1000).toFixed(1)}s`);
  t.check('같은 셀이 후드·도어 모두 처리', ['C03', 'C04', 'C05'].every((c) => typesAt.has(`${c}:HOOD`) && typesAt.has(`${c}:DOOR`)));
  // 2) SC-2 로트 순서 변경
  const ev = m.log.find((e) => e.type === 'LOT_REORDER'), rel = m.log.filter((e) => e.type === 'WO_RELEASE').map((e) => e.product[0]).join('');
  t.check('LOT_REORDER가 OCS 게이트 경유 실행 (시나리오 명령)', m.ocs.cmds.some((c) => c.cmd.code === 'LOT_REORDER' && c.state === 'DONE' && c.source === 'scenario'));
  t.check('진행 중 후드 로트를 투입 수량에서 분할 → 남은 수량은 도어 뒤로', ev?.split && ev.split.kept + ev.split.qty === 10 && m.lots.map((l) => l.type).join(',') === 'HOOD,DOOR,HOOD', JSON.stringify(ev?.split));
  t.check('투입 순서 = 후드 → 도어 8 → 남은 후드', new RegExp(`^H{${ev.split.kept}}D{8}H{${ev.split.qty}}$`).test(rel), rel);
  t.check('라인 정지 없이 혼재 흐름 (후드·도어 동시 진행 · 정지·고장 0)', mixed && stopped === 0);
  // 교체는 맞는 지그를 단 AMR이 모자랄 때만 (처음 후드 지그 8대 · 도어 지그 4대 → 도어 8대 투입에 교체 필요, 남은 후드 4대는 후드 지그 AMR로 충분)
  t.check('지그가 맞는 AMR이 모자랄 때만 JCS 변형지그 교체', m.log.some((e) => e.type === 'FIXTURE_SWAP' && m.fixtures[e.to].type === 'DOOR') && mismatch === 0, `교체 ${m.stats.swaps}회 (${m.log.filter((e) => e.type === 'FIXTURE_SWAP').map((e) => m.fixtures[e.to].type).join('·')})`);
  t.check('모든 로트 완료 · 수량 보존', m.lots.every((l) => l.state === 'DONE') && m.stats.shipped + m.stats.scrapped === 18, `출하 ${m.stats.shipped} · 격리 ${m.stats.scrapped}`);
}

// 3) LOT_REORDER 게이트 거절
{
  const sim = createSim({ seed: 1, overrides: { faults: { random: false }, lots: [{ type: 'HOOD', qty: 3 }, { type: 'DOOR', qty: 3 }] } }), m = sim.model;
  sim.advanceTo(S(60));
  t.check('게이트: 없는 로트 · 이미 다음 투입 로트 거절', !validate(m, { code: 'LOT_REORDER', target: 'LOT-09' }).ok && !validate(m, { code: 'LOT_REORDER', target: 'LOT-01' }).ok);
  const g = validate(m, { code: 'LOT_REORDER', target: 'LOT-02' });
  t.check('게이트: 영향 평가에 분할·변형지그 교체 표시', g.ok && /JCS 변형지그 교체/.test(g.steps.find((s) => s.key === 'impact').text), g.steps.at(-1)?.text);
  sim.advanceTo(S(3 * 3600));
  t.check('게이트: 모두 투입된 로트 거절', !validate(m, { code: 'LOT_REORDER', target: 'LOT-02' }).ok);
  const run = () => { const s = createSim({ seed: 2, scenario: SCENARIOS.recipeChange }); s.advanceTo(S(1800)); return s.hash(); };
  t.check('로트 순서 변경 포함 시드 재현', run() === run());
}

// 4) C05 해밍 설비 'roller' (docs/02 Q16)
{
  const sim = createSim({ seed: 2, scenario: SCENARIOS.rollerHem }), m = sim.model;
  let roll = 0, foldOk = true, lastK = -1;
  for (let x = 0; x <= S(1.2 * 3600); x += 250) {
    sim.advanceTo(x);
    const c = m.cells.C05;
    if (c.op && c.op.idx >= 0 && c.op.steps[c.op.idx].id === 'C05-5') {
      const pl = planCell(m, 'C05', x);
      if (pl.robots['R05-2']?.tool.roll) roll++;
      if (pl.hemRoll) { const k = pl.hemRoll.k1 + pl.hemRoll.k2; if (k < lastK - 1e-9 && k > 0) foldOk = false; lastK = k; }
    } else lastK = -1;
  }
  t.check('롤러 구성: 해밍 단계에서 롤러 로봇이 둘레를 따라 굴림', roll > 0 && m.stats.shipped === 12, `굴림 샘플 ${roll} · 출하 ${m.stats.shipped}`);
  t.check('롤러 패스 진행률 단조 증가 (예비 → 최종)', foldOk && rollerPhase(0.3).k1 > 0 && rollerPhase(0.3).k2 === 0 && rollerPhase(1).k2 === 1);
  const H = recipeGeometry('HOOD');
  const ps = [[0, -H.D / 2], [H.W / 2, 0], [0, H.D / 2], [-H.W / 2, 0], [-0.01, -H.D / 2]].map(([x, z]) => H.hemParam(x, z));
  t.check('헴 둘레 위치(0~1)가 롤러 경로 순서와 같음', ps.every((v, i) => !i || v > ps[i - 1]) && ps[0] === 0 && ps[4] < 1, ps.map((v) => v.toFixed(2)).join(' '));
  const roller = createSim({ seed: 2, scenario: SCENARIOS.rollerHem }), pr = createSim({ seed: 2, overrides: { ...SCENARIOS.rollerHem.overrides, hemEquip: 'press' } });
  roller.advanceTo(S(1)); pr.advanceTo(S(1));
  const hemOf = (s) => s.model.cfg.hemEquip;
  t.check('설정 hemEquip로 설비 구성 전환 (기본 press)', hemOf(roller) === 'roller' && hemOf(pr) === 'press' && createSim({ seed: 1 }).model.cfg.hemEquip === 'press');
}
t.done();
