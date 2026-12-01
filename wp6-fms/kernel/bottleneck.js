// 병목 유형 분류 (Phase 2) — flowWindow 결과만 보고 판단한다 (계산된 시뮬레이션 값만 근거로 씀, 추정치를 만들지 않음).
// 유형:
//   CELL_WORK      Cell 작업시간 병목 — 자체 점유율(정미 + 교대 + 배출 대기)이 포화(≥ saturate)한 셀
//   AMR_TRANSPORT  AMR 운송·교대 병목 — (a) 병목 셀 사이클 중 AMR 교대 손실 비중 ≥ swapShare
//                                       (b) 투입이 가용 AMR 때문에 멈춘 시간 비중 ≥ releaseShare (AMR_CAP · NO_IDLE_AMR · SOC)
//   WIP_LIMIT      WIP 부족 — 투입이 WIP 상한(wipCap) 때문에 멈춘 시간 비중 ≥ releaseShare
//   CONGESTION     공정 간 적체 — 셀 막힘(BLOCKED) 비중 ≥ congest · 원인(기다린 목적지)과 영향 셀을 함께
// 주 병목(primary): 포화 셀이 있으면 CELL_WORK, 없으면 투입 제약(WIP_LIMIT · AMR_TRANSPORT) 중 큰 쪽, 둘 다 아니면 NONE.
// 병렬 설비(What-if Phase 4): 같은 공정의 인스턴스(C03·C03B)는 한 공정으로 묶어 판정 — 점유율은 인스턴스 평균, 셀 능력은 합,
//   대당 시간은 처리 대수 가중 평균. 병렬이 없으면 묶을 것이 없어 기존 판정과 같다.
import { baseOf } from '../config/parallel.js';
export const TYPE_KO = { CELL_WORK: 'Cell 작업시간 병목', AMR_TRANSPORT: 'AMR 운송·교대 병목', WIP_LIMIT: 'WIP 부족 (동시 투입 상한)', CONGESTION: '공정 간 적체', NONE: '뚜렷한 병목 없음' };
const DEFAULT = { saturate: 0.85, swapShare: 0.1, releaseShare: 0.5, congest: 0.1 };
const pct = (x) => `${Math.round(x * 100)}%`, s1 = (x) => (x == null ? '-' : `${x.toFixed(1)}초`);

export function classifyBottleneck(w, opts = {}) {
  const P = { ...DEFAULT, ...opts }, findings = [];
  const cells = groupCells(w.cells).filter((c) => c.processed > 0).sort((a, b) => b.share.self - a.share.self || (a.id < b.id ? -1 : 1));
  const top = cells[0] ?? null;
  const rel = w.relWait, wipWait = rel.WIP_CAP ?? 0, amrWait = (rel.AMR_CAP ?? 0) + (rel.NO_IDLE_AMR ?? 0) + (rel.SOC ?? 0);
  const fleetIdle = (w.fleet.IDLE ?? 0) + (w.fleet.CHARGING ?? 0);

  const cellFinding = (c, weak = false) => ({
    type: 'CELL_WORK', cell: c.id, units: c.units, weak, share: c.share.self,
    metrics: { selfS: c.selfS, netS: c.netS, swapS: c.swapS, doneS: c.doneS, occS: c.occS, capacityUph: c.capacityUph, selfShare: c.share.self, workShare: c.share.work },
    text: `${c.id}${c.units > 1 ? ` (${c.units}대 병렬, 1대 기준)` : ''} 자체 사이클 ${s1(c.selfS)}/대 = 정미 작업 ${s1(c.netS)} + AMR 교대 ${s1(c.swapS)} + 배출 대기 ${s1(c.doneS)} · 자체 점유 ${pct(c.share.self)} (${c.units > 1 ? `공정 능력 ${c.units}대 합` : '셀 능력'} ${c.capacityUph?.toFixed(1) ?? '-'} UPH)`,
  });
  const swapFinding = (c) => ({
    type: 'AMR_TRANSPORT', sub: 'SWAP', cell: c.id, share: c.swapS / c.selfS,
    metrics: { swapS: c.swapS, exitS: c.exitS, entryS: c.entryS, swapRatio: c.swapS / c.selfS },
    text: `${c.id} AMR 교대 손실 ${s1(c.swapS)}/대 (자체 사이클의 ${pct(c.swapS / c.selfS)}) = 앞 AMR 출차 ${s1(c.exitS)} + 다음 AMR 진입·도킹 ${s1(c.entryS)} — 셀 앞 대기 자리가 없어 작업 사이에 비는 시간`,
  });
  const releaseFinding = (type) => type === 'WIP_LIMIT'
    ? { type, share: wipWait, metrics: { wipWait, avgWip: w.avgWip }, text: `투입이 WIP 상한 때문에 멈춘 시간 ${pct(wipWait)} (평균 WIP ${w.avgWip.toFixed(1)}대) — 상한을 올리면 투입이 늘 수 있음` }
    : { type, sub: 'FLEET', share: amrWait, metrics: { amrWait, amrCap: rel.AMR_CAP ?? 0, noIdle: rel.NO_IDLE_AMR ?? 0, soc: rel.SOC ?? 0, fleetIdle }, text: `투입이 가용 AMR 부족으로 멈춘 시간 ${pct(amrWait)} (AMR 상한 ${pct(rel.AMR_CAP ?? 0)} · C10 대기 AMR 없음 ${pct(rel.NO_IDLE_AMR ?? 0)} · 충전 부족 ${pct(rel.SOC ?? 0)}) · C10 대기·충전 평균 ${fleetIdle.toFixed(1)}대` };

  let primary;
  if (top && top.share.self >= P.saturate) {
    primary = cellFinding(top);
    if (top.swapS / top.selfS >= P.swapShare) findings.push(swapFinding(top));
    if (wipWait >= P.releaseShare) findings.push(releaseFinding('WIP_LIMIT'));
    if (amrWait >= P.releaseShare) findings.push(releaseFinding('AMR_TRANSPORT'));
  } else if (Math.max(wipWait, amrWait) >= P.releaseShare) {
    primary = releaseFinding(wipWait >= amrWait ? 'WIP_LIMIT' : 'AMR_TRANSPORT');
    if (top) findings.push(cellFinding(top, true));
  } else {
    primary = { type: 'NONE', share: top?.share.self ?? 0, text: top ? `포화된 셀·투입 제약 없음 — 가장 바쁜 셀 ${top.id} 자체 점유 ${pct(top.share.self)}` : '처리한 셀 없음' };
    if (top) findings.push(cellFinding(top, true));
  }

  // 공정 간 적체: 막힘 비중이 큰 셀마다 원인(기다린 목적지)
  for (const c of [...cells].sort((a, b) => b.share.blocked - a.share.blocked)) {
    if (c.share.blocked < P.congest) break;
    const causes = w.blockBy.filter((b) => baseOf(b.from) === c.id).map((b) => ({ to: b.to, share: b.share }));
    findings.push({
      type: 'CONGESTION', cell: c.id, share: c.share.blocked, causes,
      text: `${c.id} 막힘 ${pct(c.share.blocked)} — ${causes.length ? causes.map((x) => `${x.to} 대기 ${pct(x.share)}`).join(' · ') : '원인 미상'}${primary.cell && causes.some((x) => x.to === primary.cell) ? ` (병목 ${primary.cell}의 영향)` : ''}`,
    });
  }
  // 병목 하류의 기아 (영향 셀)
  const starved = cells.filter((c) => c.id !== primary.cell && c.share.starved >= 0.5).map((c) => c.id);
  const label = (f) => (f.weak ? '가장 바쁜 셀 (포화 아님 · 참고)' : TYPE_KO[f.type]);
  return { primary: { ...primary, label: label(primary) }, findings: findings.map((f) => ({ ...f, label: label(f) })), starved, ranking: cells.map((c) => ({ id: c.id, units: c.units, self: c.share.self, work: c.share.work, swap: c.share.swap, blocked: c.share.blocked, starved: c.share.starved })) };
}

// 인스턴스 → 공정 묶음. 인스턴스 1개인 공정은 그대로 (units 1)
export function groupCells(cells) {
  const by = {};
  for (const [id, c] of Object.entries(cells)) (by[baseOf(id)] ??= []).push({ id, ...c });
  return Object.entries(by).map(([gid, us]) => {
    if (us.length === 1) return { ...us[0], id: gid, units: 1, unitIds: [us[0].id] };
    const n = us.reduce((a, u) => a + u.processed, 0), mean = (f) => us.reduce((a, u) => a + f(u), 0) / us.length;
    const per = (k) => (n ? us.reduce((a, u) => a + (u[k] ?? 0) * u.processed, 0) / n : null);
    const share = Object.fromEntries(Object.keys(us[0].share).map((k) => [k, mean((u) => u.share[k] ?? 0)]));
    return { id: gid, units: us.length, unitIds: us.map((u) => u.id), processed: n, share, netS: per('netS'), swapS: per('swapS'), exitS: per('exitS'), entryS: per('entryS'), doneS: per('doneS'), selfS: per('selfS'), occS: per('occS'), capacityUph: us.reduce((a, u) => a + (u.capacityUph ?? 0), 0) };
  });
}
