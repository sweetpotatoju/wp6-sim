// AMR 위치·방향 = 시각의 함수 (docs/03 2절: 연속 이동은 "구간 목록"으로 저장하고 f(t)로 계산).
// 화면과 테스트가 같은 함수를 쓰므로 AMR·지그·제품 위치가 어긋나지 않는다. DOM 없음.
import { network } from './network.js';

const headingOf = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);   // three.js rotation.y (모델 앞 = 로컬 +z)

// amr.motion = { pts: [{ t, node }], from } — pts[0].t 이전에는 출발 위치에서 대기
export function amrPose(m, amr, t) {
  const net = network(m.cfg.parallel ?? {}), mo = amr.motion;
  const at = (id) => net.nodes[id];
  if (!mo) { const n = at(amr.at); return { x: n.x, z: n.z, heading: n.heading ?? amr.heading ?? 0, moving: false }; }
  const pts = mo.pts;
  if (t <= pts[0].t) { const n = at(pts[0].node); return { x: n.x, z: n.z, heading: mo.h0, moving: false }; }
  for (let i = 1; i < pts.length; i++) {
    if (t < pts[i].t) {
      const a = at(pts[i - 1].node), b = at(pts[i].node), k = (t - pts[i - 1].t) / (pts[i].t - pts[i - 1].t);
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, heading: headingOf(a, b), moving: true };
    }
  }
  const last = at(pts[pts.length - 1].node), prev = at(pts[pts.length - 2]?.node ?? pts[0].node);
  return { x: last.x, z: last.z, heading: last.heading ?? headingOf(prev, last), moving: false };
}
