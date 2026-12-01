// 기준 시나리오 병목 보고 (Phase 2) — 공정시간 프로필별로 같은 조건을 돌려 시드별 결과·평균·표준편차·병목을 출력한다.
//   node wp6-fms/tools/bottleneck-report.mjs [프로필 ...] [--wip 7] [--hours 8] [--warmup 1] [--seeds 1,2,3] [--faults] [--json]
//   프로필: demo(기본 DEMO 공정시간) · hood-b · hood-c (config/timing/profiles.js). 기본은 셋 다. 제품은 HOOD 단일 로트.
// 결과는 시뮬레이션 실행값이다 (계산식 추정이 아님). 공정시간 출처는 각 프로필 표시를 따른다 — C안은 잠정, DOOR는 쓰지 않음.
import { measure, BASELINE_RUN } from '../scenarios/baseline.js';
import { TIMING_PROFILES } from '../config/timing/profiles.js';

const argv = process.argv.slice(2), opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : null; };
const valued = new Set(['--wip', '--hours', '--warmup', '--seeds']);   // 값을 받는 옵션 (그 뒤 인자는 프로필 이름이 아님)
const names = argv.filter((a, i) => !a.startsWith('--') && !valued.has(argv[i - 1]));
const profiles = names.length ? names : ['demo', 'hood-b', 'hood-c'];
const run = { ...BASELINE_RUN, hours: +(opt('hours') ?? BASELINE_RUN.hours), warmupH: +(opt('warmup') ?? BASELINE_RUN.warmupH), seeds: opt('seeds') ? opt('seeds').split(',').map(Number) : BASELINE_RUN.seeds, faults: argv.includes('--faults') };
const wip = opt('wip') != null ? +opt('wip') : null;
for (const p of profiles) if (p !== 'demo' && !TIMING_PROFILES[p]) { console.error(`알 수 없는 프로필: ${p}`); process.exit(2); }

const f1 = (x) => (x == null ? '-' : x.toFixed(1)), pc = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
const ms = (s, f = f1) => `${f(s.mean)} ± ${f(s.sd)}`;
const out = [];
for (const p of profiles) {
  const ov = { ...(p === 'demo' ? {} : { timingProfile: p }), ...(wip != null ? { wipCap: wip } : {}) };
  const r = measure(ov, run);
  out.push({ profile: p, ...r });
  if (argv.includes('--json')) continue;
  console.log(`\n━━ ${p === 'demo' ? '기본 DEMO 공정시간' : TIMING_PROFILES[p].label}${wip != null ? ` · WIP 상한 ${wip}` : ''}`);
  console.log(`   조건: HOOD 단일 로트 · 예열 ${run.warmupH}h 제외 · 측정 ${run.hours}h · 시드 ${run.seeds.join(',')} · 고장 ${run.faults ? '켬' : '끔'} · 출처 ${r.basis.label}`);
  console.log(`   UPH ${ms(r.uph, (x) => x.toFixed(2))}  (시드별 ${r.uph.values.map((x) => x.toFixed(2)).join(' / ')}) · 출하 ${ms(r.shipped, (x) => x.toFixed(0))} · 리드타임 ${ms(r.leadS)}초 · 평균 WIP ${ms(r.avgWip, (x) => x.toFixed(2))} · 교착 ${r.deadlocks.mean}`);
  console.log('   셀    정미(초/대)   교대(초/대)   자체 사이클    셀 능력 UPH   작업   교대   막힘   기아');
  for (const [id, c] of Object.entries(r.cells)) {
    if (!(c.selfS.n)) continue;
    console.log(`   ${id}  ${ms(c.netS).padStart(12)}  ${ms(c.swapS).padStart(12)}  ${ms(c.selfS).padStart(12)}  ${ms(c.capacityUph).padStart(12)}   ${pc(c.work.mean).padStart(4)}   ${pc(c.swap.mean).padStart(4)}   ${pc(c.blocked.mean).padStart(4)}   ${pc(c.starved.mean).padStart(4)}`);
  }
  if (r.lead) console.log(`   리드타임 분해 (초/대): 정미 작업 ${f1(r.lead.work.mean)} · 셀 안 대기 ${f1(r.lead.inCellWait.mean)} · 이동 ${f1(r.lead.move.mean)} (해제 ${f1(r.lead.unlock.mean)} · 출발 대기 ${f1(r.lead.waitTraffic.mean)} · 주행 ${f1(r.lead.travel.mean)} · 도킹 ${f1(r.lead.align.mean)}) · 막힘 ${f1(r.lead.blocked.mean)} · 버퍼·보류 ${f1(r.lead.buffer.mean)} · 기타 ${f1(r.lead.other.mean)} = ${f1(r.lead.partsSumS.mean)}`);
  console.log(`   AMR 평균 대수: ${Object.entries(r.fleet).filter(([, s]) => s.mean >= 0.01).map(([k, s]) => `${k} ${s.mean.toFixed(2)}`).join(' · ')}`);
  console.log(`   투입 대기 사유: ${Object.entries(r.relWait).filter(([, s]) => s.mean >= 0.005).sort((a, b) => b[1].mean - a[1].mean).map(([k, s]) => `${k} ${pc(s.mean)}`).join(' · ')}`);
  for (const run1 of r.runs) {
    const b = run1.bottleneck;
    console.log(`   시드 ${run1.seed} 병목: [${b.primary.label}] ${b.primary.text}`);
    for (const f of b.findings) console.log(`          + [${f.label}] ${f.text}`);
  }
}
if (argv.includes('--json')) console.log(JSON.stringify(out.map(({ runs, ...x }) => ({ ...x, runs: runs.map(({ cells, ...y }) => y) })), null, 1));
