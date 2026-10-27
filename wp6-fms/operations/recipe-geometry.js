// 레시피 형상 — 제품 치수·레시피(config/products.js)에서 용접점·실링 경로·파지점을 만든다. DOM 없음.
// 좌표는 제품 기준(원점 = 외판 바닥 중심, x 폭, y 위, z 깊이). 후드·도어는 치수와 점 수가 달라 로봇 경로가 실제로 달라진다.
// Blender 제품 모델(build_wp6_assets.py)과 같은 수식·비율을 쓴다.
import { PRODUCTS } from '../config/products.js';
import { PANEL } from '../config/jigs.js';

export const surfY = (W, D, x, z) => PANEL.rise * (1 - 0.6 * (x / (W / 2)) ** 2 - 0.4 * (z / (D / 2)) ** 2);

// 직사각형 둘레를 호 길이로 n등분 (start: 0~1 시작 위치 비율)
function perimeterPoints(w, d, n, y, start = 0) {
  const L = 2 * (w + d), out = [];
  for (let i = 0; i < n; i++) {
    let s = ((start + i / n) % 1) * L;
    let x, z;
    if (s < w) { x = -w / 2 + s; z = -d / 2; }
    else if ((s -= w) < d) { x = w / 2; z = -d / 2 + s; }
    else if ((s -= d) < w) { x = w / 2 - s; z = d / 2; }
    else { s -= w; x = -w / 2; z = d / 2 - s; }
    out.push([x, y, z]);
  }
  return out;
}

const cache = new Map();
export function recipeGeometry(type) {
  if (cache.has(type)) return cache.get(type);
  const p = PRODUCTS[type], W = p.size.w, D = p.size.d, r = p.recipe, R = PANEL.rise;
  const iw = W * 0.86, idd = D * 0.8, innerTop = R + 0.012 + 0.0125;   // 내판 프레임 윗면 (Blender INNER와 같음)
  const bw = W * 0.9, bd = D * 0.86, beadY = R * 0.5 + 0.012 + 0.008;
  const g = {
    W, D,
    grip: { OUTER: [0, R, 0], INNER: [0, innerTop, 0], REIN: [W * 0.38, R + 0.07, -D * 0.3], SUB: [W * 0.2, R + 0.06, D * 0.15], PRODUCT: [0, innerTop, 0] },
    // 용접점: 내판 프레임 둘레 위 (가접은 고르게 적게, 본용접은 촘촘히 · 반 칸 엇갈림)
    welds: { tack: perimeterPoints(iw, idd, r.tackWelds, innerTop, 0.06), main: perimeterPoints(iw, idd, r.mainWelds, innerTop, 0.06 + 0.5 / r.mainWelds) },
    // 실링: 둘레를 좌우 반씩 (로봇 2대) + 내부 2줄
    seal: (sx) => ({
      perimeter: [[0, beadY, -bd / 2], [sx * bw / 2, beadY, -bd / 2], [sx * bw / 2, beadY, bd / 2], [0, beadY, bd / 2]],
      inner: [[sx * bw / 6, R + 0.02, -bd * 0.35], [sx * bw / 6, R + 0.02, bd * 0.35]],
    }),
    // C02 측정점·밀어 맞춤 위치
    measure: [[W * 0.35, R + 0.25, -D * 0.35], [W * 0.35, R + 0.25, D * 0.35], [W * 0.1, R + 0.25, D * 0.35], [W * 0.1, R + 0.25, -D * 0.35]],
    pushEdge: [W / 2 + 0.06, R * 0.5, 0],
    // C06 힌지 (Blender HINGE_L/R 위치와 같음) · 파지점 · 볼트 (레시피 boltsPerHinge개, 힌지 판 위)
    hinges: {
      L: { at: [-W * 0.32, R + 0.02, -D * 0.45], grip: [-W * 0.32, R + 0.13, -D * 0.45 - 0.04] },
      R: { at: [W * 0.32, R + 0.02, -D * 0.45], grip: [W * 0.32, R + 0.13, -D * 0.45 - 0.04] },
    },
    bolts: (side) => {
      const h = side === 'L' ? -W * 0.32 : W * 0.32, n = r.boltsPerHinge;
      return Array.from({ length: n }, (_, i) => [h + 0.03, R + 0.05, -D * 0.45 + (n === 1 ? 0 : -0.05 + (0.1 * i) / (n - 1))]);
    },
    // C08 재작업 대상 (결함 위치 — 확률 모델이라 실제 위치는 없고, 결함 코드별로 그 공정 형상 위의 한 곳을 정한다)
    hemEdge: (sx) => [[sx * W * 0.12, R * 0.3 + 0.03, D / 2 - 0.02], [sx * W * 0.42, R * 0.3 + 0.03, D / 2 - 0.02]],
    sealPatch: (sx) => [[sx * bw * 0.15, beadY, bd / 2], [sx * bw * 0.45, beadY, bd / 2]],
    // C05 롤러 해밍 경로 (P6): 외판 가장자리(헴 접는 선) 둘레 한 바퀴. 시작·끝 = 앞쪽(z−) 가운데, +x 방향으로 돎
    hemLoop: (() => { const w = W - 0.04, d = D - 0.04, y = R * 0.3 + 0.03; return [[0, y, -d / 2], [w / 2, y, -d / 2], [w / 2, y, d / 2], [-w / 2, y, d / 2], [-w / 2, y, -d / 2], [0, y, -d / 2]]; })(),
    // 제품 기준 (x, z) 가장자리 점이 hemLoop의 어디(0~1)인지 — 롤러가 지나간 곳부터 플랜지가 접힌다
    hemParam: (x, z) => {
      const w = W, d = D, L = 2 * (w + d);
      let s;
      if (Math.abs(z) / (d / 2) >= Math.abs(x) / (w / 2)) s = z < 0 ? (x >= 0 ? x : 1.5 * w + 2 * d + (x + w / 2)) : w / 2 + d + (w / 2 - x);
      else s = x > 0 ? w / 2 + (z + d / 2) : 1.5 * w + d + (d / 2 - z);
      return s / L;
    },
  };
  cache.set(type, g);
  return g;
}

export const polyLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]) : 0), 0);
export function alongPoly(pts, k) {   // k: 0~1 → 경로 위 점
  const L = polyLength(pts); let s = Math.max(0, Math.min(1, k)) * L;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (s <= l || i === pts.length - 1) { const t = l ? Math.min(1, s / l) : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
    s -= l;
  }
  return pts[pts.length - 1];
}
