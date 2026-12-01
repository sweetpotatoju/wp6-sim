// AS-IS 현행 라인 시뮬레이션 — 고정 순서 직렬 라인 (버퍼 없음, 다음 공정이 비어야 이송). DOM·three.js 없음 (docs/20).
// 공정 단계·시간은 config/asis.js의 일반화 가정값 (현장 값 아님 — 실제 값은 overrides로 로컬에서만).
// To-Be 커널(kernel/)과 독립: 셀 예약·AMR·OCS 없이, 작업자 투입·로봇 고정 작업·지게차 랙 보충·팔레트 반출만 있다.
// 시간은 정수 ms. 같은 seed면 같은 결과 (수작업 변동만 난수, LCG).
//
// 공정 시간 규칙: C/T = 투입 이송 + 작업 + 배출 이송 → 작업 = C/T − (앞 공정이 있으면 이송) − (뒤 공정이 있으면 이송).
//   그래서 막힘·기아가 없을 때 공정의 부품 간 간격이 C/T와 같다 (이론 UPH = 3600 ÷ 가장 긴 라인 C/T).
// 스테이션 상태: BUSY 작업 · XFER 이송(받기·내보내기) · BLOCKED 작업 끝·다음 공정/팔레트 대기 · STARVED 앞 공정 대기
//               · WAIT_MAT 부품(랙·박스) 없음 · 마지막 공정은 팔레트 반출 대기도 WAIT_MAT · DOWN 설비 정지(시나리오 stops)
// 설비 정지: 작업 중이면 그 자리에서 멈췄다가 이어서 하고(남은 시간 보존), 정지 중에는 새 작업·받기를 하지 않는다 (내보내기는 됨)
import { ASIS_STATIONS, ASIS_LINE, ASIS_ORDER, ASIS_FEEDER, ASIS_RUN } from '../config/asis.js';

const STATES = ['BUSY', 'XFER', 'BLOCKED', 'STARVED', 'WAIT_MAT', 'DOWN'];

function lcg(seed) {
  let s = (seed >>> 0) || 1;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// overrides: { ct: { L60: 120 }, run: { xferS: 4, ... }, stops: [{ id: 'L20', at: 600, sec: 600 }] } — 시나리오·로컬 값·테스트용 (기본은 가정값)
export function createAsisLine({ seed = 1, overrides = {} } = {}) {
  // 랙·팔레트는 항목별로 합친다 (용량만 바꿔도 보충 시점·이름은 기본값 유지)
  const oRacks = overrides.run?.racks ?? {};
  const run = { ...ASIS_RUN, ...(overrides.run ?? {}), racks: Object.fromEntries(Object.entries(ASIS_RUN.racks).map(([k, r]) => [k, { ...r, ...(oRacks[k] ?? {}) }])), pallet: { ...ASIS_RUN.pallet, ...(overrides.run?.pallet ?? {}) } };
  const rnd = lcg(seed);
  const X = Math.round(run.xferS * 1000);
  const st = {};
  for (const id of ASIS_ORDER) {
    const S = ASIS_STATIONS[id], li = ASIS_LINE.indexOf(id);
    const ct = (overrides.ct?.[id] ?? S.ct) * 1000;
    const xin = li > 0 ? X : 0, xout = li >= 0 && li < ASIS_LINE.length - 1 ? X : 0;
    st[id] = {
      id, ct, ctSet: overrides.ct?.[id] != null && overrides.ct[id] !== S.ct, takes: S.takes, work: Math.max(1000, ct - xin - xout), manual: !!S.manual,
      state: 'STARVED', job: null, reserved: null, t0: 0, t1: 0, done: 0, since: 0, down: null, resume: false, frozenU: null,
      acc: Object.fromEntries(STATES.map((k) => [k, 0])),
    };
  }
  const m = {
    now: 0, seed, run, st,
    products: {}, nextId: 1, created: 0, shipped: 0, leadSum: 0,
    subBuf: 0,
    xfers: [],                                                   // { pid, from, to, t0, t1 }
    racks: Object.fromEntries(Object.entries(run.racks).map(([k, r]) => [k, { ...r, stock: r.cap, pending: false }])),
    supply: { queue: [], trip: null, trips: 0 },                 // 지게차 랙 보충 (한 대, 요청 순서대로)
    pallet: { n: 0, cap: run.pallet.cap, trip: null, trips: 0, full: 0 },
    log: [],
    stops: (overrides.stops ?? []).filter((x) => st[x.id]).map((x) => ({ ...x, t0: Math.round(x.at * 1000), t1: Math.round((x.at + x.sec) * 1000), on: false, off: false })),
  };

  const LAST = ASIS_LINE[ASIS_LINE.length - 1];
  const palletFree = () => (!m.pallet.trip || m.pallet.trip.swapped) && m.pallet.n < m.pallet.cap;   // 마지막 공정은 팔레트 빈칸이 있어야 시작 (지게차가 빈 팔레트로 바꿔 놓을 때까지 대기)
  const tripOf = (sec, o = {}) => { const t1 = m.now + Math.round(sec * 1000); return { t0: m.now, t1, ts: m.now + Math.round((t1 - m.now) / 2), ...o }; };   // ts = 현장 도착·교체 시각
  const setState = (s, state) => {
    if (s.state === state) return;
    s.acc[s.state] += m.now - s.since; s.since = m.now; s.state = state;
  };
  const dur = (s) => (s.manual ? Math.round(s.work * (1 + run.manualCv * (2 * rnd() - 1))) : s.work);
  const begin = (s) => { s.t0 = m.now; s.t1 = m.now + dur(s); setState(s, 'BUSY'); };
  const log = (type, o = {}) => { m.log.push({ t: m.now, type, ...o }); if (m.log.length > 400) m.log.shift(); };

  function takeAll(keys) {   // 랙에서 1개씩 꺼냄 (모두 있을 때만) — 남은 수가 보충 시점 이하면 지게차 요청
    if (!keys.every((k) => m.racks[k].stock > 0)) return false;
    for (const k of keys) {
      const r = m.racks[k]; r.stock--;
      if (r.stock <= r.reorder && !r.pending) { r.pending = true; m.supply.queue.push(k); log('SUPPLY_REQ', { rack: k }); }
    }
    return true;
  }

  // 시작 가능한 일을 모두 시작한다 (변화가 없을 때까지)
  function kick() {
    for (let guard = 0; guard < 50; guard++) {
      let changed = false;
      // 서브 조립: 끝난 세트를 대차로 → 다음 세트 시작
      const fd = st[ASIS_FEEDER];
      if (fd.state === 'BLOCKED' && m.subBuf < run.subBuf) { m.subBuf++; fd.job = null; setState(fd, 'STARVED'); changed = true; }
      if (!fd.job && !fd.down && fd.state !== 'BUSY' && fd.state !== 'BLOCKED') {
        if (takeAll(fd.takes)) { fd.job = 'SUB'; begin(fd); changed = true; } else setState(fd, 'WAIT_MAT');
      }
      // 첫 공정: 서브 조립품 + 랙 부품 → 새 제품
      const f = st[ASIS_LINE[0]];
      if (!f.job && !f.down && f.state !== 'XFER') {
        const matOk = f.takes.every((k) => m.racks[k].stock > 0);
        if (m.subBuf > 0 && matOk) {
          takeAll(f.takes); m.subBuf--;
          const id = `H${String(m.nextId++).padStart(4, '0')}`;
          m.products[id] = { id, born: m.now, at: f.id, passed: -1 };
          m.created++; f.job = id; begin(f); changed = true;
        } else setState(f, matOk ? 'STARVED' : 'WAIT_MAT');
      }
      // 부품을 꺼내야 시작하는 공정 (제품은 이미 도착해 대기 중)
      for (const id of ASIS_LINE) {
        const s = st[id];
        if (s.job && !s.down && s.state === 'WAIT_MAT' && (id !== LAST || palletFree()) && takeAll(s.takes)) { begin(s); changed = true; }
      }
      // 끝난 공정 → 다음 공정으로 이송 / 마지막 공정은 팔레트 적재 (뒤에서부터 — 앞 공정이 빈자리를 바로 쓰도록)
      for (let i = ASIS_LINE.length - 1; i >= 0; i--) {
        const s = st[ASIS_LINE[i]];
        if (s.state !== 'BLOCKED') continue;
        if (i === ASIS_LINE.length - 1) {   // 마지막 공정: 시작할 때 팔레트 빈칸을 확인했으므로 바로 적재
          const P = m.pallet, p = m.products[s.job];
          P.n++; p.at = 'PALLET'; p.slot = P.n - 1; m.shipped++; m.leadSum += m.now - p.born;
          delete m.products[s.job]; s.job = null; setState(s, 'STARVED'); changed = true;
          log('PALLET', { pid: p.id, n: P.n });
          if (P.n >= P.cap) { P.full++; log('SHIP_REQ', {}); if (P.trip) P.queued = true; else P.trip = tripOf(run.shipTripS, { swapped: false }); }
          continue;
        }
        const nx = st[ASIS_LINE[i + 1]];
        if (!nx.job && !nx.reserved && !nx.down && nx.state !== 'XFER') {
          const p = m.products[s.job];
          nx.reserved = p.id; p.at = 'XFER';
          m.xfers.push({ pid: p.id, from: s.id, to: nx.id, t0: m.now, t1: m.now + X });
          setState(s, 'XFER'); setState(nx, 'XFER'); changed = true;
        }
      }
      // 지게차: 대기 중인 보충 요청
      if (!m.supply.trip && m.supply.queue.length) {
        const key = m.supply.queue.shift();
        m.supply.trip = tripOf(run.supplyTripS, { rack: key, done: false }); changed = true;
      }
      if (!changed) break;
    }
    for (const s of Object.values(st)) if (s.down && (s.state === 'STARVED' || s.state === 'WAIT_MAT')) setState(s, 'DOWN');   // 정지 중 할 일이 없으면 '설비 정지'
  }

  // 다음 사건 시각 (없으면 Infinity)
  function nextEvent() {
    let t = Infinity;
    for (const s of Object.values(st)) if (s.state === 'BUSY') t = Math.min(t, s.t1);
    for (const x of m.xfers) t = Math.min(t, x.t1);
    if (m.supply.trip) t = Math.min(t, m.supply.trip.done ? m.supply.trip.t1 : m.supply.trip.ts);
    if (m.pallet.trip) t = Math.min(t, m.pallet.trip.swapped ? m.pallet.trip.t1 : m.pallet.trip.ts);
    for (const x of m.stops) if (!x.off) t = Math.min(t, x.on ? x.t1 : x.t0);
    return t;
  }

  function step(te) {
    m.now = te;
    for (const x of m.stops) {   // 설비 정지 시작·끝
      const s = st[x.id];
      if (!x.on && x.t0 <= te) {
        x.on = true; s.down = x; log('STOP', { id: x.id, sec: x.sec });
        if (s.state === 'BUSY') { s.frozenU = stationProgress(s, te); const d = x.t1 - x.t0; s.t0 += d; s.t1 += d; s.resume = true; setState(s, 'DOWN'); }
        else if (s.state === 'STARVED' || s.state === 'WAIT_MAT') setState(s, 'DOWN');
      }
      if (x.on && !x.off && x.t1 <= te) {
        x.off = true; s.down = null; log('RESUME', { id: x.id });
        if (s.resume) { s.resume = false; s.frozenU = null; setState(s, 'BUSY'); }
        else if (s.state === 'DOWN') setState(s, s.job ? 'WAIT_MAT' : 'STARVED');
      }
    }
    for (const s of Object.values(st)) {
      if (s.state === 'BUSY' && s.t1 <= te) {
        s.done++;
        if (s.job !== 'SUB') { const p = m.products[s.job]; p.passed = ASIS_LINE.indexOf(s.id); }
        setState(s, 'BLOCKED');
      }
    }
    for (const x of m.xfers.filter((x) => x.t1 <= te)) {
      const a = st[x.from], b = st[x.to], p = m.products[x.pid];
      a.job = null; setState(a, 'STARVED');
      b.job = x.pid; b.reserved = null; p.at = b.id;
      if (b.takes.length || b.id === LAST || b.down) setState(b, 'WAIT_MAT'); else begin(b);   // 부품·팔레트가 필요한 공정은 kick에서 확인하며 시작
    }
    m.xfers = m.xfers.filter((x) => x.t1 > te);
    const sp = m.supply.trip;   // 랙 보충: 지게차가 랙 앞에 도착해 내려놓을 때 채워지고, 주차 위치로 돌아오면 다음 요청
    if (sp && !sp.done && sp.ts <= te) { const r = m.racks[sp.rack]; r.stock = Math.min(r.stock + r.cap, 2 * r.cap); r.pending = false; sp.done = true; m.supply.trips++; log('SUPPLY_DONE', { rack: sp.rack }); }
    if (sp && sp.done && sp.t1 <= te) m.supply.trip = null;
    const pt = m.pallet.trip;   // 팔레트: 지게차가 빈 팔레트를 가져와 바꿔 놓는 순간 적재 재개, 가득 찬 팔레트를 싣고 돌아감
    if (pt && !pt.swapped && pt.ts <= te) { m.pallet.n = 0; pt.swapped = true; m.pallet.trips++; log('SHIP_DONE', {}); }
    if (pt && pt.swapped && pt.t1 <= te) { m.pallet.trip = null; if (m.pallet.queued) { m.pallet.queued = false; m.pallet.trip = tripOf(run.shipTripS, { swapped: false }); } }
    kick();
  }

  kick();
  return {
    model: m,
    get now() { return m.now; },
    advanceTo(t) {
      t = Math.round(t);
      if (t < m.now) return true;
      for (let te = nextEvent(); te <= t; te = nextEvent()) step(te);
      m.now = t;
      return true;
    },
    kpi: () => asisKpi(m),
  };
}

// 작업 진행률 (화면용): 작업 중 0~1 · 작업 중 정지했으면 멈춘 지점 · 그 밖에는 null
export function workU(s, t) {
  if (s.state === 'BUSY') return stationProgress(s, t);
  return s.state === 'DOWN' && s.frozenU != null ? s.frozenU : null;
}
// 진행률 0~1 (BUSY 중), 작업이 끝났으면 1
export function stationProgress(s, t) {
  if (s.state === 'BUSY') return Math.max(0, Math.min(1, (t - s.t0) / Math.max(1, s.t1 - s.t0)));
  return s.state === 'BLOCKED' || (s.state === 'XFER' && !s.reserved) ? 1 : 0;
}

export function asisKpi(m) {
  const T = Math.max(1, m.now), h = T / 3600000;
  const cells = {};
  for (const [id, s] of Object.entries(m.st)) {
    const acc = { ...s.acc }; acc[s.state] += m.now - s.since;
    const share = Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, v / T]));
    cells[id] = { state: s.state, done: s.done, ct: s.ct / 1000, work: s.work / 1000, acc, share, occ: share.BUSY + share.XFER };
  }
  const lineCt = Math.max(...ASIS_LINE.map((id) => m.st[id].ct));
  const busiest = [...ASIS_LINE].sort((a, b) => cells[b].occ - cells[a].occ)[0];
  return {
    t: m.now, shipped: m.shipped, created: m.created, wip: Object.keys(m.products).length,
    uph: h > 0 ? m.shipped / h : 0,
    uphNominal: 3600000 / lineCt, bottleneckNominal: ASIS_LINE.find((id) => m.st[id].ct === lineCt),
    busiest, lead: m.shipped ? m.leadSum / m.shipped / 1000 : null,
    operators: ASIS_ORDER.reduce((s, id) => s + ASIS_STATIONS[id].operators.length, 0),
    robots: ASIS_ORDER.reduce((s, id) => s + ASIS_STATIONS[id].robots.length, 0),
    forklift: { supply: m.supply.trips, ship: m.pallet.trips },
    racks: Object.fromEntries(Object.entries(m.racks).map(([k, r]) => [k, r.stock])),
    pallet: m.pallet.n, palletCap: m.pallet.cap, subBuf: m.subBuf,
    cells,
  };
}
