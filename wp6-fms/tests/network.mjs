// AMR 경로망 — 구성도의 차로 방향(IMG-1.4)과 연결성
import { suite } from './lib.mjs';
import { network, shortestPath, BIDIR_WEST } from '../logistics/network.js';
import { POLICIES } from '../config/policies.js';
import { C10_SLOTS, AISLE, frameOf } from '../config/layout.js';

const t = suite('AMR 경로망');
const net = network(), N = net.nodes;
const path = (a, b) => shortestPath(net, a, b);

// 정책 라우팅 표의 모든 이동 + 투입·복귀·포켓·JCS
const pairs = [];
// 라우팅 표 → 실제 노드 ('*' = 모든 생산 셀에서, QH = QH 칸, '@disposition' = 원공정 복귀 C06, QH 목적지 = QH 칸)
const node = (x) => (x === 'C10' ? 'C10:S05' : x === 'QH' ? 'QH-1' : x === '@disposition' ? 'C06' : x);
for (const [from, rules] of Object.entries(POLICIES.routes)) for (const r of rules) {
  const froms = from === '*' ? ['C01', 'C03', 'C05', 'C06', 'C07', 'C08'] : [node(from)];
  for (const f of froms) if (f !== node(r.to)) pairs.push([f, node(r.to)]);
}
pairs.push(['C10:S01', 'C01'], ['C10:S12', 'C01'], ['C10:S03', 'JCS'], ['JCS', 'C01'], ['C07', 'PK-1'], ['C08', 'PK-2'], ['PK-1', 'C08'], ['PK-2', 'C07'], ['C10:S07', 'C10:S01']);
const bad = pairs.filter(([a, b]) => !path(a, b));
t.check('필요한 모든 이동에 경로 있음', !bad.length, bad.map((x) => x.join('→')).join(', '));

// 중간 노드에 다른 셀 도킹 위치·포켓·C10 칸이 끼지 않음
const through = pairs.filter(([a, b]) => path(a, b)?.slice(1, -1).some((n) => ['dock', 'slot', 'pocket'].includes(N[n].kind)));
t.check('다른 셀·포켓·C10 칸을 지나가지 않음', !through.length, through.map((x) => x.join('→')).join(', '));

// 차로 방향: 위 차로는 동쪽으로만, 아래 차로는 서쪽으로만 (C08↔C07 구간 제외)
const dirBad = [];
for (const [a, b] of pairs) {
  const p = path(a, b) ?? [];
  for (let i = 1; i < p.length; i++) {
    const u = N[p[i - 1]], v = N[p[i]];
    if (p[i - 1].startsWith('E@') && p[i].startsWith('E@') && v.x < u.x) dirBad.push(`${a}→${b}`);
    if (p[i - 1].startsWith('W@') && p[i].startsWith('W@') && v.x > u.x && !(u.x >= BIDIR_WEST[0] - 1e-9 && v.x <= BIDIR_WEST[1] + 1e-9)) dirBad.push(`${a}→${b}`);
  }
}
t.check('차로 방향 = 구성도 (위 동쪽 · 아래 서쪽)', !dirBad.length, [...new Set(dirBad)].join(', '));

const p56 = path('C05', 'C06');
const at = (p, x, kind) => p.some((n) => n.startsWith(kind) && Math.abs(N[n].x - x) < 1e-6);
t.check('C05 → C06은 동쪽 끝 연결로로', at(p56, AISLE.eastLink.x, 'E@') && at(p56, AISLE.eastLink.x, 'W@'), p56.join(' '));
const p101 = path('C10:S01', 'C01');
t.check('C10 → C01은 서쪽 끝 연결로로', p101.includes('WL'), p101.join(' '));
const p87 = path('C08', 'C07');
t.check('C08 → C07 재검사 복귀는 아래 차로 양방향 구간으로', at(p87, frameOf('C08').x, 'W@') && at(p87, frameOf('C07').x, 'W@') && !p87.includes('WL'), p87.join(' '));
const pq = ['QH-1', 'QH-2', 'QZ'].map((q) => [path('C07', q), path(q, 'C08'), path(q, 'C07')]);
t.check('C07 → QH·QZ, QH → C08·C07 경로 (양방향 구간 안, 한 바퀴 돌지 않음)', pq.every((ps) => ps.every((p) => p && !p.includes('WL'))), pq[0].map((p) => p?.join(' ')).join(' | '));
t.check('C10 칸 12개 (충전 베이 2)', C10_SLOTS.length === 12 && C10_SLOTS.filter((s) => s.charger).length === 2);
t.done();
