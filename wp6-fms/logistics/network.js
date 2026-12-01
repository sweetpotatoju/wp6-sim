// AMR 경로망 (P3) — 노드·간선 그래프. DOM 없음. 근거: 구성도 IMG-1.4 (차로·연결로 방향), docs/05 7절.
//  · 위 차로(EAST, z=−1.2): 서 → 동 (C01 → C05)       · 아래 차로(WEST, z=+1.2): 동 → 서 (C06 → C10)
//  · 동쪽 끝 연결로: 위 → 아래 (C05 → C06)              · 서쪽 끝 연결로: 아래 → 위 (C10·JCS → C01), 가운데에서 JCS로 분기
//  · C08 ↔ C07 구간(아래 차로, 그 사이 QH·QZ 구역·포켓 포함)은 재검사 복귀(C08 → C07)·보류 구역 출입 때문에 양방향 — 한 번에 1대만 (상호 배제)
//  · 셀 입구 구간·셀 안·포켓·C10 내부·JCS·QH·QZ는 양방향 단일 구간
//  · 노드 x는 배치 생성기(config/layout.js)에서 계산 — 셀 크기를 바꾸면 경로망도 따라감 (P14-A)
//  · 배치마다 경로망이 따로 (What-if Phase 4 병렬 증설) — network(parallel). 인자 없으면 화면의 현재 배치(기본)
import { layoutFor, frameToWorld, ACTIVE } from '../config/layout.js';
import { parallelKey } from '../config/parallel.js';

export const bidirWest = (L) => [L.frameOf('C08').x, L.frameOf('C07').x].sort((a, b) => a - b);   // 아래 차로 양방향 구간 (x 범위)
export const BIDIR_WEST = bidirWest(layoutFor({}));

export function buildNetwork(L = layoutFor({})) {
  const { CELLS, AISLE, POCKETS, C10_SLOTS, QH_SLOTS, QZ_DOCK, frameOf } = L;
  const xOf = (id) => frameOf(id).x;
  const XS = [...new Set([AISLE.westLink.x, ...CELLS.map((c) => c.x), xOf('QHZ'), ...POCKETS.map((p) => p.x), AISLE.eastLink.x])].sort((a, b) => a - b);
  const BIDIR = bidirWest(L);
  const zE = AISLE.lanes.find((l) => l.dir > 0).z, zW = AISLE.lanes.find((l) => l.dir < 0).z;
  const nodes = {}, edges = [];
  const node = (id, x, z, kind, extra = {}) => { nodes[id] = { id, x, z, kind, ...extra }; return id; };
  const edge = (a, b, kind, bidir = false) => {
    const len = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
    edges.push({ a, b, kind, bidir, len, key: bidir ? [a, b].sort().join('~') : `${a}>${b}` });
    if (bidir) edges.push({ a: b, b: a, kind, bidir, len, key: [a, b].sort().join('~') });
  };
  const fx = (x) => String(+x.toFixed(2)).replace('-', 'm');
  for (const x of XS) { node(`E@${fx(x)}`, x, zE, 'lane'); node(`W@${fx(x)}`, x, zW, 'lane'); }
  const E = (x) => `E@${fx(x)}`, W = (x) => `W@${fx(x)}`;
  // 차로
  for (let i = 0; i + 1 < XS.length; i++) {
    edge(E(XS[i]), E(XS[i + 1]), 'lane');
    const bid = XS[i] >= BIDIR[0] && XS[i + 1] <= BIDIR[1];
    if (bid) edge(W(XS[i]), W(XS[i + 1]), 'lane', true); else edge(W(XS[i + 1]), W(XS[i]), 'lane');
  }
  // 연결로
  edge(E(AISLE.eastLink.x), W(AISLE.eastLink.x), 'lane');
  node('WL', AISLE.westLink.x, 0, 'lane');
  edge(W(AISLE.westLink.x), 'WL', 'lane'); edge('WL', E(AISLE.westLink.x), 'lane');

  // 셀: 차로 분기점 ↔ 입구 ↔ 도킹 위치
  const park = (f) => f.yaw + Math.PI;   // 셀 안에서는 안쪽(뒤쪽)을 보고 정차
  for (const c of CELLS) {
    const j = c.z < 0 ? E(c.x) : W(c.x);
    node(`${c.id}:in`, c.entry.x, c.entry.z, 'entry');
    edge(j, `${c.id}:in`, 'spur', true);
    if (c.role === 'process') {
      const d = frameToWorld(c, c.dock.lx, c.dock.lz);
      node(c.id, d.x, d.z, 'dock', { heading: park(c) });
      edge(`${c.id}:in`, c.id, 'cell', true);
    }
  }
  // C10 내부 칸 (충전 베이 포함)
  const c10 = frameOf('C10');
  for (const s of C10_SLOTS) {
    const p = frameToWorld(c10, s.lx, s.lz);
    node(s.id, p.x, p.z, 'slot', { heading: park(c10), charger: s.charger });
    edge('C10:in', s.id, 'cell', true);
  }
  // JCS (서쪽 연결로 가운데에서 분기)
  const j = frameOf('JCS'), jin = frameToWorld(j, 0, j.w / 2), jd = frameToWorld(j, j.dock.lx, j.dock.lz);
  node('JCS:in', jin.x, jin.z, 'entry'); node('JCS', jd.x, jd.z, 'dock', { heading: park(j) });
  edge('WL', 'JCS:in', 'spur', true); edge('JCS:in', 'JCS', 'cell', true);
  // QH 품질 보류 칸 · QZ 격리 하역 리프트 (QHZ 구역 — 입구 1개, 안쪽을 보고 정차)
  const q = frameOf('QHZ');
  node('QHZ:in', q.entry.x, q.entry.z, 'entry'); edge(W(q.x), 'QHZ:in', 'spur', true);
  for (const s of [...QH_SLOTS, QZ_DOCK]) { const p = frameToWorld(q, s.lx, s.lz); node(s.id, p.x, p.z, s.id === 'QZ' ? 'dock' : 'slot', { heading: park(q) }); edge('QHZ:in', s.id, 'cell', true); }
  // C07·C08 대기 포켓 (차로와 나란히 정차)
  for (const p of POCKETS) { node(p.id, p.x, p.z, 'pocket', { heading: Math.PI / 2 }); edge(W(p.x), p.id, 'spur', true); }

  const out = {};
  for (const e of edges) (out[e.a] ??= []).push(e);
  for (const k of Object.keys(out)) out[k].sort((a, b) => (a.b < b.b ? -1 : 1));
  return { nodes, edges, out };
}

// 최단 경로 (Dijkstra, 같은 거리면 노드 ID 순 — 결정론)
export function shortestPath(net, from, to) {
  if (from === to) return [from];
  const dist = { [from]: 0 }, prev = {}, done = new Set();
  for (;;) {
    let u = null;
    for (const [k, d] of Object.entries(dist)) if (!done.has(k) && (u == null || d < dist[u] || (d === dist[u] && k < u))) u = k;
    if (u == null) return null;
    if (u === to) break;
    done.add(u);
    for (const e of net.out[u] ?? []) {
      const nd = dist[u] + e.len;
      if (dist[e.b] == null || nd < dist[e.b] - 1e-9) { dist[e.b] = nd; prev[e.b] = u; }
    }
  }
  const path = [to];
  while (path[0] !== from) path.unshift(prev[path[0]]);
  return path;
}

export function edgeOf(net, a, b) { return (net.out[a] ?? []).find((e) => e.b === b); }
export function pathLength(net, path) { let L = 0; for (let i = 1; i < path.length; i++) L += edgeOf(net, path[i - 1], path[i]).len; return L; }

const NETS = {};
// parallel: 시뮬레이션은 항상 m.cfg.parallel을 넘긴다 · 생략하면 화면의 현재 배치 (config/layout.js useLayout)
export const network = (parallel) => { const key = parallel === undefined ? ACTIVE.key : parallelKey(parallel); return (NETS[key] ??= buildNetwork(parallel === undefined ? ACTIVE : layoutFor(parallel))); };
