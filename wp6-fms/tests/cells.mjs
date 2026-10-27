// 셀 안 로봇·설비 배치 (P3) — 구성도 로봇 대수, 겹침, 1차 도달 범위 확인 (정밀 IK 검사는 P4)
import { suite } from './lib.mjs';
import { CELL_EQUIP, equipOf, armReach, shoulderHeight } from '../config/cells.js';
import { frameOf } from '../config/layout.js';

const t = suite('셀 안 배치');
// 구성도 IMG-1.3 로봇 대수 (C01 2번째 로봇은 가정 — assumed2nd)
const IMG_ROBOTS = { C01: 1, C02: 2, C03: 2, C04: 2, C05: 1, C06: 1, C07: 0, C08: 1, C09: 1, C10: 0 };
for (const [id, n] of Object.entries(IMG_ROBOTS)) {
  const rs = equipOf(id, 'press').robots, extra = rs.filter((r) => r.assumed2nd).length;
  t.check(`${id} 로봇 ${rs.length}대 (구성도 ${n}대${extra ? ` + 가정 ${extra}` : ''})`, rs.length - extra === n);
}

const AMR = { lx: 0, lz: 0, w: 1.4, d: 2.1 };   // 도킹한 AMR + 지그 바닥 점유 (가정)
const box = (o, w, d) => ({ x0: o.lx - w / 2, x1: o.lx + w / 2, z0: o.lz - d / 2, z1: o.lz + d / 2 });
const hit = (a, b, gap = 0.05) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.z0 < b.z1 + gap && b.z0 < a.z1 + gap;
// C05는 해밍 설비 설정마다 구성이 다름 (press: 프레스 / roller: 앤빌 테이블 + 롤러 로봇 R05-2) → 두 구성 모두 검사
const CONFIGS = Object.keys(CELL_EQUIP).flatMap((id) => (id === 'C05' ? ['press', 'roller'].map((h) => [id, h, equipOf(id, h)]) : [[id, null, equipOf(id)]]));
t.check('C05 롤러 구성: 롤러 로봇 1대 추가 · 프레스 대신 앤빌 테이블', equipOf('C05', 'roller').robots.length === 2 && equipOf('C05', 'roller').equip.some((e) => e.kind === 'hemTable') && !equipOf('C05', 'roller').equip.some((e) => e.kind === 'hemPress'));
for (const [id, hem, c] of CONFIGS) {
  const f = frameOf(id), dock = f.dock ?? { lx: 0, lz: 0 };
  const W = id === 'JCS' ? f.d : f.w, D = id === 'JCS' ? f.w : f.d;   // JCS는 90° 회전 (로컬 x ↔ 세계 z)
  const amr = box({ lx: dock.lx, lz: dock.lz }, AMR.w, AMR.d);
  const items = [
    ...c.robots.map((r) => ({ name: r.id, b: box(r, 0.9, 0.9) })),
    // 문형 구조물(검사 프레임·JCS 갠트리 — 위로 지나감)은 바닥 겹침 검사에서 제외
    ...c.equip.filter((e) => !['inspectFrame', 'jcsGantry'].includes(e.kind)).map((e) => ({ name: e.label, b: box(e, e.w, e.d) })),
  ];
  const clash = [];
  for (const it of items) if (hit(it.b, amr)) clash.push(`${it.name}×AMR`);
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (hit(items[i].b, items[j].b, 0)) clash.push(`${items[i].name}×${items[j].name}`);
  const out = items.filter((it) => it.b.x0 < -W / 2 || it.b.x1 > W / 2 || it.b.z0 < -D / 2 || it.b.z1 > D / 2).map((it) => it.name);
  t.check(`${id}${hem ? ` (${hem})` : ''} 겹침 없음 · 셀 안`, !clash.length && !out.length, [...clash, ...out.map((x) => `${x} 셀 밖`)].join(', '));
  // 1차 도달 범위: 어깨에서 목표점까지 거리 ≤ 팔 길이, 너무 가깝지 않음
  for (const r of c.robots) {
    if (hem === 'roller' && !r.hem) continue;   // 공통 로봇은 press 구성에서 이미 검사
    const sh = shoulderHeight(r), reach = armReach(r);
    const far = (r.reach ?? []).map((p) => ({ p, d: Math.hypot(p.lx - r.lx, p.lz - r.lz, p.y - sh) })).filter((x) => x.d > reach || x.d < 0.45);
    t.check(`${r.id} 목표점 ${r.reach?.length ?? 0}곳 도달 범위 안`, !far.length && (r.reach?.length ?? 0) > 0, far.map((x) => `(${x.p.lx},${x.p.lz}) ${x.d.toFixed(2)}m/${reach.toFixed(2)}m`).join(' '));
  }
}
t.done();
