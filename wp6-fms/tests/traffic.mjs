// AMR 교통·위치 (지시서 15절: "AMR과 제품의 위치가 일치하는지") — 시각을 촘촘히 샘플링해 겹침·위치 불일치를 찾는다
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';
import { amrPose } from '../logistics/motion.js';
import { productPose, carrierOf } from '../logistics/placement.js';
import { network } from '../logistics/network.js';
import { frameOf } from '../config/layout.js';

const t = suite('AMR 교통·위치');
const sim = createSim({ seed: 7, overrides: { defects: { S1: { p: 0.12 } }, lots: [{ type: 'HOOD', qty: 120 }, { type: 'DOOR', qty: 120 }] } });
const m = sim.model, net = network();
const c10 = frameOf('C10'), jcs = frameOf('JCS');
const inside = (f, p) => Math.abs(p.x - f.x) <= f.w / 2 && Math.abs(p.z - f.z) <= f.d / 2;
// C10·JCS 내부는 정차 칸 사이 짧은 이동이라 겹침 검사에서 제외 (docs: P3 단순화)
const skip = (p) => inside(c10, p) || inside(jcs, p);

let minD = Infinity, minAt = '', mismatch = 0, mismatchAt = '', samples = 0, onLaneStops = 0;
const T = 4 * 3600 * 1000;
for (let x = 0; x <= T; x += 500) {
  sim.advanceTo(x);
  const poses = Object.values(m.amrs).map((a) => ({ a, p: amrPose(m, a, x) }));
  for (let i = 0; i < poses.length; i++) for (let j = i + 1; j < poses.length; j++) {
    const A = poses[i].p, Bp = poses[j].p;
    if (skip(A) || skip(Bp)) continue;
    const d = Math.hypot(A.x - Bp.x, A.z - Bp.z);
    if (d < minD) { minD = d; minAt = `${(x / 1000).toFixed(1)}s ${poses[i].a.id}·${poses[j].a.id}`; }
  }
  // 제품 위치 = 싣고 있는 AMR 위치, 셀에 있다고 기록된 제품은 그 셀의 도킹 위치에
  for (const p of Object.values(m.products)) {
    if (p.stage === 'SHIPPED' || p.stage === 'SCRAPPED') continue;
    const pp = productPose(m, p, x);
    if (!pp) { mismatch++; mismatchAt ||= `${p.woId} 위치 없음`; continue; }
    if (pp.on !== 'amr') continue;
    const a = carrierOf(m, p.id), ap = amrPose(m, a, x);
    if (Math.hypot(pp.x - ap.x, pp.z - ap.z) > 1e-6) { mismatch++; mismatchAt ||= `${p.woId}`; }
    if (net.nodes[p.at]?.kind === 'dock' && a.state === 'IN_CELL') {
      const n = net.nodes[p.at];
      if (Math.hypot(ap.x - n.x, ap.z - n.z) > 1e-6) { mismatch++; mismatchAt ||= `${p.woId} @${p.at}`; }
    }
    samples++;
  }
  // 차로 위에서 멈춘 AMR이 없는지 (기다림은 출발 위치에서만)
  for (const { a, p } of poses) {
    if (a.state !== 'MOVING' || p.moving) continue;
    const near = Object.values(net.nodes).find((n) => Math.hypot(n.x - p.x, n.z - p.z) < 1e-6);
    if (near && near.kind === 'lane') onLaneStops++;
  }
}
// 포켓 정차 AMR과 아래 차로 AMR의 설계 중심 거리 1.55 m (차체 폭 1.3 m → 여유 0.25 m)
t.check('AMR끼리 중심 거리 ≥ 1.5 m (C10·JCS 내부 제외)', minD >= 1.5, `최소 ${minD.toFixed(2)} m @ ${minAt}`);
t.check('제품 위치 = 싣고 있는 AMR 위치 · 셀 도킹 위치', mismatch === 0, `${samples}회 확인${mismatch ? ` · 불일치 ${mismatch} (${mismatchAt})` : ''}`);
t.check('차로 위 정지 없음 (대기는 출발 위치에서)', onLaneStops === 0, `${onLaneStops}`);
const k = sim.kpi();
t.check('4시간 생산 진행 · 교착 없음', k.shipped > 100 && k.deadlocks === 0, `출하 ${k.shipped} · UPH ${k.uph.toFixed(1)}`);
t.check('충전 발생 (C10 충전 베이)', m.log.some((e) => e.type === 'CHARGE_START'), `평균 SOC ${k.amr.avgSoc.toFixed(0)}%`);
t.done();
