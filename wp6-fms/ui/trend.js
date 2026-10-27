// KPI 추이 (C-10) — 1분 샘플(m.trend)에서 측정값별 작은 차트(small multiples)를 SVG 문자열로 만든다. DOM 없음 (대시보드·리포트 공용).
// 한 차트 = 한 측정값 · 한 축 (단위가 다른 값을 한 축에 섞지 않음) · 선 2px · 격자 1px · 끝값 라벨 · 색은 계열 1색(검증: dataviz validate_palette, 어두운 대시보드 바탕).
export const TREND_SERIES = [
  { key: 'uph', label: 'UPH (최근 30분 환산)', unit: '', fmt: (v) => v.toFixed(1) },
  { key: 'wip', label: '진행 중 WIP', unit: '대', fmt: (v) => v.toFixed(0) },
  { key: 'util', label: '평균 셀 가동률 (최근 10분)', unit: '%', fmt: (v) => v.toFixed(0), max: 100 },
  { key: 'hold', label: '품질 보류(HOLD) 제품', unit: '대', fmt: (v) => v.toFixed(0) },
];
export const SERIES_COLOR = '#3987e5';

// m.trend 원시 샘플 → 차트 점 (UPH는 30분 창 출하 증가 × 2)
export function trendPoints(m) {
  const T = m.trend ?? [];
  return T.map((s, i) => {
    let j = i; while (j > 0 && s.t - T[j - 1].t <= 30 * 60000) j--;
    let u = i; while (u > 0 && s.t - T[u - 1].t <= 10 * 60000) u--;
    const span = (s.t - T[j].t) / 3600000, du = s.t - T[u].t;
    const util = du > 0 ? (100 * (s.busyMs - T[u].busyMs)) / (du * (s.cells || 9)) : 0;   // 그 10분 동안 생산 셀들이 작업한 시간 비율
    return { t: s.t, uph: span > 0.05 ? (s.shipped - T[j].shipped) / span : 0, wip: s.wip, util, hold: s.hold, shipped: s.shipped, ng: s.ng };
  });
}

const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)), n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };
const hhmm = (ms) => { const m = Math.floor(ms / 60000) + 8 * 60; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

// 한 측정값 차트. idx 속성(data-i)과 .xh(세로선)는 화면의 공통 십자선이 쓴다
export function trendSvg(points, s, { w = 440, h = 92, color = SERIES_COLOR, ink = '#c3c2b7', grid = '#26354d' } = {}) {
  const L = 34, R = 40, T = 14, B = 16, iw = w - L - R, ih = h - T - B;
  if (points.length < 2) return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${s.label} — 데이터 수집 중"><text x="${L}" y="${h / 2}" fill="${ink}" font-size="11">${s.label}: 데이터 수집 중 (1분 간격)</text></svg>`;
  const t0 = points[0].t, t1 = points.at(-1).t, ymax = s.max ?? niceMax(Math.max(...points.map((p) => p[s.key])) * 1.1);
  const X = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * iw, Y = (v) => T + ih - (Math.min(v, ymax) / ymax) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p[s.key]).toFixed(1)}`).join('');
  const last = points.at(-1), ticks = [0, ymax / 2, ymax];
  return `<svg class="trend" viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="${s.label} 추이, 마지막 ${s.fmt(last[s.key])}${s.unit}" data-key="${s.key}">
    <text x="${L}" y="10" fill="${ink}" font-size="10.5" font-weight="600">${s.label}</text>
    ${ticks.map((v) => `<line x1="${L}" x2="${L + iw}" y1="${Y(v)}" y2="${Y(v)}" stroke="${grid}" stroke-width="1"/><text x="${L - 4}" y="${Y(v) + 3}" fill="${ink}" font-size="9" text-anchor="end">${s.fmt(v)}</text>`).join('')}
    <text x="${L}" y="${h - 3}" fill="${ink}" font-size="9">${hhmm(t0)}</text><text x="${L + iw}" y="${h - 3}" fill="${ink}" font-size="9" text-anchor="end">${hhmm(t1)}</text>
    <path d="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${X(last.t)}" cy="${Y(last[s.key])}" r="3" fill="${color}"/>
    <text x="${X(last.t) + 6}" y="${Y(last[s.key]) + 3}" fill="${ink}" font-size="10" font-weight="600">${s.fmt(last[s.key])}${s.unit}</text>
    <line class="xh" x1="0" x2="0" y1="${T}" y2="${T + ih}" stroke="${ink}" stroke-width="1" visibility="hidden"/>
    <rect class="hit" x="${L}" y="${T}" width="${iw}" height="${ih}" fill="transparent" data-l="${L}" data-iw="${iw}" data-w="${w}"/>
  </svg>`;
}

// 표 보기 (색만으로 읽지 않도록 · 인쇄용) — 마지막 n개 샘플
export function trendTable(points, n = 12) {
  const rows = points.slice(-n).reverse();
  return `<table><tr><th>시각</th>${TREND_SERIES.map((s) => `<th>${s.label}</th>`).join('')}<th>누적 출하</th></tr>${rows.map((p) => `<tr><td>${hhmm(p.t)}</td>${TREND_SERIES.map((s) => `<td>${s.fmt(p[s.key])}${s.unit}</td>`).join('')}<td>${p.shipped}</td></tr>`).join('')}</table>`;
}
export { hhmm };
