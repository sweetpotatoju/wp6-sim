// 이벤트 큐 — 이진 힙. 이벤트는 plain data { id, t, prio, seq, type, payload } (함수 저장 금지 → 스냅샷 가능).
// 정렬 키 (t, prio, seq): 같은 시각이면 우선순위 → 예약 순번. t는 정수 ms.

const less = (a, b) => a.t - b.t || a.prio - b.prio || a.seq - b.seq;

export function push(q, e) {
  q.push(e);
  let i = q.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (less(q[i], q[p]) >= 0) break;
    [q[i], q[p]] = [q[p], q[i]]; i = p;
  }
}

export function pop(q) {
  const top = q[0], last = q.pop();
  if (q.length) {
    q[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < q.length && less(q[l], q[m]) < 0) m = l;
      if (r < q.length && less(q[r], q[m]) < 0) m = r;
      if (m === i) break;
      [q[i], q[m]] = [q[m], q[i]]; i = m;
    }
  }
  return top;
}

export const peek = (q) => q[0];
