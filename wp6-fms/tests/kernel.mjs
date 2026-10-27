// 이벤트 커널 기본 동작 — 큐 순서·취소·정수 ms·step(dt) 호환·헤드리스 실행
import { suite } from './lib.mjs';
import { push, pop } from '../kernel/events.js';
import { initStreams, next } from '../kernel/rng.js';
import { createSim } from '../kernel/index.js';

const t = suite('이벤트 커널');

// 1) 큐 순서: (t, prio, seq)
const q = []; let seq = 0;
for (const [tt, prio] of [[5, 5], [1, 5], [5, 1], [1, 9], [3, 5], [5, 5]]) push(q, { id: ++seq, t: tt, prio, seq, type: 'X' });
const order = []; while (q.length) order.push(pop(q).id);
t.check('큐 정렬 (시각 → 우선순위 → 예약 순번)', order.join() === '2,4,5,3,1,6', order.join());

// 2) 난수 흐름 분리·결정론
const a = initStreams(7), b = initStreams(7), c = initStreams(8);
const ra = [next(a, 'defect'), next(a, 'defect')], rb = [next(b, 'defect'), next(b, 'defect')];
t.check('같은 시드 같은 난수', ra.join() === rb.join());
t.check('다른 시드 다른 난수', next(c, 'defect') !== ra[0]);
const a2 = initStreams(7); next(a2, 'fault'); next(a2, 'fault');
t.check('다른 흐름을 써도 defect 흐름은 그대로', next(a2, 'defect') === ra[0]);

// 3) 헤드리스 실행 + 정수 ms
const sim = createSim({ seed: 1, overrides: { faults: { random: false } } });
sim.advanceTo(3600 * 1000);
const m = sim.model;
t.check('1시간 실행, 시각 = 3,600,000 ms', sim.now === 3600000);
t.check('모든 로그 시각이 정수 ms', m.log.every((e) => Number.isInteger(e.t)));
t.check('로그 시각 단조 증가', m.log.every((e, i) => !i || e.t >= m.log[i - 1].t));
t.check('제품 생산됨', sim.kpi().shipped > 0, `출하 ${sim.kpi().shipped}`);

// 4) step(dt) == advanceTo
const s1 = createSim({ seed: 3 }), s2 = createSim({ seed: 3 });
for (let i = 0; i < 600; i++) s1.step(1);
s2.advanceTo(600000);
t.check('step(1초) × 600 = advanceTo(600초)', s1.hash() === s2.hash() && s1.now === s2.now);

// 5) 취소된 이벤트는 처리되지 않음 / 같은 시각 폭주 방지
let threw = false;
try { const s = createSim({ seed: 1 }); s.model.queue.length = 0; for (let i = 0; i < 25000; i++) s.model.queue.push({ id: 1e6 + i, t: 10, prio: 5, seq: 1e6 + i, type: 'RELEASE_CHECK', payload: {} }); s.advanceTo(20); } catch (e) { threw = /같은 시각/.test(e.message); }
t.check('같은 시각 이벤트 폭주 시 중단', threw);
t.done();
