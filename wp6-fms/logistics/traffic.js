// 통로 교통 — 시간창 예약 (docs/05 7절). AMR은 출발 전에 전체 경로를 일정 속도로 통과하는 일정을 잡고 예약한다.
// 다른 AMR의 예약과 겹치면 출발을 늦춘다 → 기다림은 항상 출발 위치(셀 안·포켓·C10)에서 일어나고, 차로 위에서 멈추지 않는다.
//  · 한 방향 차로 간선: 먼저 들어간 AMR이 먼저 나온다 (추월 없음), 진입·진출 모두 차간 시간 이상
//  · 양방향 간선(입구·셀 안·포켓·C10 내부·C08↔C07 구간): 시간 구간 상호 배제
//  · 차로 노드(분기·합류): 통과 시각 ± 여유 동안 1대만
// 예약 표는 모델에 plain data로 저장 (스냅샷·재현성).
import { network, shortestPath, edgeOf } from './network.js';

export function createTraffic() { return { node: {}, fifo: {}, mutex: {} }; }

const overlaps = (list, a, b) => list.find(([x, y]) => a < y && x < b);

// path를 tReady 이후 가장 빠른 시각에 출발하는 일정으로 잡는다. speedOf(edge) → m/s
export function planPath(m, path, tReady, speedOf) {
  const net = network(m.cfg.parallel ?? {}), T = m.traffic, cfg = m.cfg.traffic;
  const H = Math.round(cfg.headwayS * 1000), W = Math.round(cfg.nodeWindowS * 1000);
  const legs = [];
  for (let i = 1; i < path.length; i++) {
    const e = edgeOf(net, path[i - 1], path[i]);
    if (!e) throw new Error(`경로 간선 없음: ${path[i - 1]} → ${path[i]}`);
    legs.push({ e, ms: Math.max(1, Math.round((e.len / speedOf(e)) * 1000)) });
  }
  let d0 = tReady;
  for (let iter = 0; iter < 2000; iter++) {
    let shift = 0, t = d0;
    for (let i = 0; i < legs.length && !shift; i++) {
      const { e, ms } = legs[i], tIn = t, tOut = t + ms;
      const nIn = net.nodes[e.a];
      if (i > 0 && nIn.kind === 'lane') {
        const hit = overlaps(T.node[e.a] ?? [], tIn - W, tIn + W);
        if (hit) shift = hit[1] + W - tIn + 1;
      }
      if (!shift && e.bidir) {
        const hit = overlaps(T.mutex[e.key] ?? [], tIn - W, tOut + W);
        if (hit) shift = hit[1] + W - tIn + 1;
      } else if (!shift) {
        const f = T.fifo[e.key];
        if (f) { shift = Math.max(0, f[0] + H - tIn, f[1] + H - tOut); }
      }
      t = tOut;
    }
    if (!shift) break;
    d0 += shift;
    if (iter === 1999) throw new Error('교통 일정 계산 실패');
  }
  // 예약 확정
  const pts = [{ t: d0, node: path[0] }];
  let t = d0;
  for (const { e, ms } of legs) {
    const tIn = t, tOut = t + ms;
    if (net.nodes[e.a].kind === 'lane' && pts.length > 1) (T.node[e.a] ??= []).push([tIn - W, tIn + W]);
    if (e.bidir) (T.mutex[e.key] ??= []).push([tIn - W, tOut + W]);
    else T.fifo[e.key] = [tIn, tOut];
    t = tOut; pts.push({ t, node: e.b });
  }
  return { depart: d0, arrive: t, pts };
}

// 지난 예약 정리 (메모리)
export function pruneTraffic(m) {
  const T = m.traffic, cut = m.now - 60000;
  for (const k of Object.keys(T.node)) { T.node[k] = T.node[k].filter((x) => x[1] >= cut); if (!T.node[k].length) delete T.node[k]; }
  for (const k of Object.keys(T.mutex)) { T.mutex[k] = T.mutex[k].filter((x) => x[1] >= cut); if (!T.mutex[k].length) delete T.mutex[k]; }
}

export const routeBetween = (from, to, parallel = {}) => {
  const p = shortestPath(network(parallel), from, to);
  if (!p) throw new Error(`경로 없음: ${from} → ${to}`);
  return p;
};
