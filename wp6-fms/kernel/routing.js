// 라우팅 — config/policies.js의 routes 표를 해석한다. 셀 ID를 코드에 하드코딩하지 않는다.
// 병렬 설비(What-if Phase 4): 표는 공정(그룹) ID로 찾고 목적지도 그룹 ID — 인스턴스 선택은 logistics/fleet.js
import { baseOf } from '../config/parallel.js';
// when 키는 제품의 검사·재작업 상태(product.qc)와 비교한다.

// P12: QDE 처분 승인 전(qc 'pending')이면 목적지 없음 → 그 자리에서 대기. QH 칸은 'QH' 표, '@disposition'은 처분 목적지(원공정 복귀)
export function nextDestination(m, product, from) {
  if (product?.qc === 'pending') return null;
  const key = /^QH-/.test(from) ? 'QH' : baseOf(from);
  const rules = [...(m.cfg.routes['*'] ?? []), ...(m.cfg.routes[key] ?? [])];
  for (const r of rules) {
    if (!r.when || r.when === product?.qc) return r.to === '@disposition' ? product?.disposition?.to ?? null : r.to;
  }
  return null;
}

// 이 이동이 C07·C08 대기 포켓을 쓸 수 있는가
export const usesPocket = (m, from, to) => m.cfg.pocketPairs.some(([a, b]) => a === from && b === to);

// 같은 셀로 들어가려는 AMR 사이 우선순위 (작을수록 먼저)
export function entryPriority(m, fromKey, to) {
  return m.cfg.entryPriority[`${baseOf(fromKey)}>${baseOf(to)}`] ?? 5;
}
