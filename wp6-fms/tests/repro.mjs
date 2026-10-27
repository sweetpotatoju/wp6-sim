// 재현성 (지시서 15절: "동일 시드로 실행했을 때 결과가 재현되는지") + 진행 간격 무관 + 스냅샷
import { suite } from './lib.mjs';
import { createSim } from '../kernel/index.js';

const t = suite('시드 재현성');
const H = 3600 * 1000;
const opts = (seed) => ({ seed, overrides: { lots: [{ type: 'HOOD', qty: 100 }, { type: 'DOOR', qty: 100 }] } });

const run = (seed, ms) => { const s = createSim(opts(seed)); s.advanceTo(ms); return s; };
const a = run(5, 4 * H), b = run(5, 4 * H), c = run(6, 4 * H);
t.check('같은 시드 → 같은 이벤트 로그 해시', a.hash() === b.hash(), a.hash());
t.check('같은 시드 → 같은 KPI', JSON.stringify(a.kpi()) === JSON.stringify(b.kpi()));
t.check('다른 시드 → 다른 결과', a.hash() !== c.hash());

// 진행 간격: 1ms · 16ms · 100ms · 한 번에 (30분)
const T = 30 * 60 * 1000;
const chunked = (dt) => { const s = createSim(opts(5)); for (let x = dt; x <= T; x += dt) s.advanceTo(x); s.advanceTo(T); return s.hash(); };
const once = run(5, T).hash();
for (const dt of [1, 16, 100, 1000]) t.check(`진행 간격 ${dt}ms = 한 번에 진행`, chunked(dt) === once);

// 스냅샷 → 복원 → 이어서 실행 = 끊김 없이 실행
const s1 = run(5, 2 * H), snap = s1.snapshot();
s1.advanceTo(4 * H);
const s2 = createSim({ snapshot: snap }); s2.advanceTo(4 * H);
t.check('스냅샷 복원 후 이어서 실행 = 끊김 없는 실행', s1.hash() === s2.hash() && s2.hash() === a.hash());
t.check('스냅샷은 순수 데이터 (JSON 왕복 가능)', JSON.stringify(JSON.parse(JSON.stringify(snap))) === JSON.stringify(snap));
t.done();
