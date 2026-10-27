// 프레임 루프 — 화면 경과 시간 × 배속만큼 시뮬레이션 시각(정수 ms)을 진행한다.
// P1에서는 시각만 진행하고, P2부터 같은 자리에서 kernel.advanceTo(now)를 부른다 (docs/03 2.1절).
// 화면은 항상 sim.now만 보고 그리므로, 일시정지하면 모든 공정 표시가 멈춘다.

export const SPEEDS = [1, 2, 5, 10, 20];
const MAX_FRAME_S = 0.1;   // 화면이 오래 멈췄다 돌아와도 한 프레임에 0.1초 × 배속까지만 진행 (기존 프로젝트와 같은 상한)

export function createLoop({ advanceTo, render }) {
  const st = { now: 0, running: true, speed: 1, last: null };
  function frame(tsMs) {
    requestAnimationFrame(frame);
    const rdt = st.last == null ? 0 : Math.min((tsMs - st.last) / 1000, MAX_FRAME_S);
    st.last = tsMs;
    if (st.running) {
      st.now += Math.round(rdt * 1000 * st.speed);
      advanceTo?.(st.now);
    }
    render(st.now, rdt);
  }
  requestAnimationFrame(frame);
  return {
    get now() { return st.now; },
    get running() { return st.running; },
    get speed() { return st.speed; },
    setRunning(on) { st.running = on; },
    setSpeed(x) { if (SPEEDS.includes(x)) st.speed = x; },
    reset(ms = 0) { st.now = ms; },
  };
}

export function fmtClock(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return [h, m, s % 60].map((v) => String(v).padStart(2, '0')).join(':');
}
