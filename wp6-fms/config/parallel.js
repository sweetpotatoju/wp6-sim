// 병렬 설비 (What-if Phase 4) — 같은 공정 셀을 2대로 운영하는 가상 증설. 기본 실행은 병렬 없음 ({}).
// 인스턴스 ID: 1호기 = 기존 ID 그대로(C03), 2호기 = 'B'를 붙임(C03B). 셀 설정(작업 단계·시간·품질·능력표·고장)은 기본 ID(C03)로 찾는다.
// 라우팅 표의 목적지는 공정(그룹) ID(C03) — 물류가 그룹 안에서 들어갈 수 있는 인스턴스를 고른다 (logistics/fleet.js).
// 병렬 설비는 서로 독립 자원(로봇·컨트롤러·지그 따로)으로 가정한다 (사용자 결정 2026-11-10).
export const PARALLEL_CELLS = ['C03', 'C05'];
export const MAX_UNITS = 2;
const SUFFIX = ['', 'B', 'C'];

export const instanceId = (base, k) => `${base}${SUFFIX[k]}`;
export const baseOf = (id) => (typeof id === 'string' && /^C\d\d[B-Z]$/.test(id) ? id.slice(0, 3) : id);
export const unitLabel = (id) => (baseOf(id) !== id ? `${baseOf(id)}-${id.slice(3)}` : id);   // 화면 표시: C03B → C03-B

// { C03: 2 } → 정규화 (병렬 셀만 · 1~MAX_UNITS) — 1대는 기본과 같으므로 뺀다
export function normParallel(p = {}) {
  const out = {};
  for (const c of PARALLEL_CELLS) { const n = p?.[c]; if (Number.isInteger(n) && n > 1 && n <= MAX_UNITS) out[c] = n; }
  return out;
}
export const parallelKey = (p) => Object.entries(normParallel(p)).map(([c, n]) => `${c}x${n}`).join(',');   // '' = 기본 배치
// 그룹 → 인스턴스 목록 (병렬인 공정만)
export const groupsOf = (p) => Object.fromEntries(Object.entries(normParallel(p)).map(([c, n]) => [c, Array.from({ length: n }, (_, k) => instanceId(c, k))]));
