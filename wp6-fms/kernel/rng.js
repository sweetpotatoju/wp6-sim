// 시드 난수 — mulberry32 (공개 알고리즘). 목적별 난수 흐름을 나눠, 한 시나리오 변경이 다른 무작위 결과를 밀지 않게 한다.
// 상태는 모델에 정수로 저장 → 스냅샷·복원 후에도 같은 순서.

export const STREAMS = ['duration', 'defect', 'inspect', 'rework', 'fault', 'minorStop'];

function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function initStreams(seed) {
  return Object.fromEntries(STREAMS.map((s) => [s, hash32(`${seed}:${s}`) | 0]));
}

// 0 ≤ u < 1
export function next(states, stream) {
  let a = states[stream];
  a = (a + 0x6d2b79f5) | 0;
  states[stream] = a;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function fnv(h, str) {
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
