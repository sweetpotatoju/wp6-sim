// What-if 실행 Worker (Phase 3·3.5) — 화면 스레드를 멈추지 않게 같은 커널을 module worker에서 돌린다.
// 실험: { id, def } → { id, type: 'progress', i, n, seed, uph } … → { id, type: 'done', result } | { id, type: 'error', error }
// 시간 기록: { id, kind: 'timeline', def, seed } → { id, type: 'done', result: timeline } (비교 재생의 차트·상태 띠)
import { runExperiment, validateDef } from '../scenarios/whatif.js';
import { recordTimeline } from '../scenarios/whatif-replay.js';

self.onmessage = (e) => {
  const { id, def, kind, seed } = e.data ?? {};
  try {
    const v = validateDef(def);
    if (!v.ok) throw new Error(v.errors.join(' / '));
    if (kind === 'timeline') { self.postMessage({ id, type: 'done', result: recordTimeline(v.def, seed) }); return; }
    const result = runExperiment(v.def, { onProgress: (i, n, r) => self.postMessage({ id, type: 'progress', i, n, seed: r.seed, uph: r.uph }) });
    self.postMessage({ id, type: 'done', result });
  } catch (err) {
    self.postMessage({ id, type: 'error', error: String(err?.message ?? err) });
  }
};
