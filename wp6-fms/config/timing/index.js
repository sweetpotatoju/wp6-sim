// 공정시간 병합·검증·출처 집계 (docs/13 · docs/15 5절). DOM 없음.
//   TIMING = default ← site (키 단위). 커널은 cfg.time(값) · cfg.timeSrc(출처)만 읽는다 → 시나리오·테스트가 overrides.time으로 바꿀 수 있음.
import { DEFAULT_TIMING } from './default.js';
import { SITE_TIMING } from './site.js';

export const SOURCES = ['DEMO_PLACEHOLDER', 'VENDOR_SPEC', 'MEASURED', 'DERIVED'];

// 입력 표 검사 — 모르는 키 · 단위 불일치 · 출처 · 범위 (가져오기 도구와 테스트 공용)
export function validateTiming(entries, base = DEFAULT_TIMING) {
  const errors = [];
  for (const [k, e] of Object.entries(entries)) {
    const d = base[k];
    if (!d) { errors.push(`${k}: 알 수 없는 키`); continue; }
    if (e.unit && e.unit !== d.unit) errors.push(`${k}: 단위 ${e.unit} ≠ ${d.unit}`);
    if (!SOURCES.includes(e.src)) errors.push(`${k}: 출처 ${e.src} (허용 ${SOURCES.join('·')})`);
    if (e.v != null && !(Number.isFinite(e.v) && e.v >= 0)) errors.push(`${k}: 값 ${e.v}`);
    if (e.v != null && d.unit === 'ratio' && e.v > 1) errors.push(`${k}: 비율 ${e.v} > 1`);
  }
  return errors;
}

export function mergeTiming(site = SITE_TIMING) {
  const errs = validateTiming(site);
  if (errs.length) throw new Error(`공정시간 설정 오류: ${errs.join(' / ')}`);
  const all = { ...DEFAULT_TIMING };
  for (const [k, e] of Object.entries(site)) all[k] = { ...DEFAULT_TIMING[k], ...e };
  return {
    time: Object.fromEntries(Object.entries(all).map(([k, e]) => [k, e.v])),
    timeSrc: Object.fromEntries(Object.entries(all).map(([k, e]) => [k, e.src])),
  };
}
export const TIMING = mergeTiming();

// cfg.time → 기존 정책 필드 (커널·물류 코드가 쓰던 이름 그대로 — 값의 원천은 cfg.time 하나)
export function applyTiming(cfg) {
  const T = cfg.time, CELLS = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09'];
  Object.assign(cfg.amr, { speedLane: T['amr.speedLane'], cellSpeed: T['amr.speedCell'], alignS: T['amr.align'], unlockS: T['amr.unlock'] });
  cfg.amrOps.inspectS = T['amr.inspect'];
  Object.assign(cfg.battery, { driveHours: T['battery.driveHours'], chargeFullMin: T['battery.chargeFullMin'] });
  cfg.jcs.swapS = T['jcs.swap'];
  cfg.rollerSpeed = T['C05.rollerSpeed'];
  for (const [code, d] of Object.entries(cfg.defects)) if (d.reworkable) d.reworkS = T[`rework.${code}`] ?? T['rework.default'];
  cfg.faults.mtbfH = Object.fromEntries(CELLS.map((c) => [c, T[`fault.${c}.mtbfH`]]));
  cfg.faults.mttrS = [T['fault.mttrMin'], T['fault.mttrMax']];
  cfg.faults.warnEscalateS = T['fault.warnEscalate'];
  cfg.ops.maintS = T['ops.maint'];
  cfg.timing = {
    cv: Object.fromEntries(CELLS.map((c) => [c, T[`${c}.cv`]])), stepCv: T['step.cv'],
    minorStop: { ...cfg.timing.minorStop, p: Object.fromEntries(CELLS.map((c) => [c, T[`${c}.minorStop.p`]])), s: [T['minorStop.min'], T['minorStop.max']] },
  };
  return cfg;
}

// 출처 집계 — KPI·화면의 "시연용 추정" 표시 (사이클 미입력 null 키는 세지 않음)
export function timingBasis(cfg) {
  const keys = Object.keys(cfg.time).filter((k) => cfg.time[k] != null), n = (s) => keys.filter((k) => cfg.timeSrc[k] === s).length;
  const measured = n('MEASURED'), vendor = n('VENDOR_SPEC'), demo = n('DEMO_PLACEHOLDER');
  return { total: keys.length, measured, vendor, derived: n('DERIVED'), demo, estimate: demo > 0, label: demo > 0 ? `시연용 추정 (실측·사양 ${measured + vendor}/${keys.length} 항목)` : '실측 기준' };
}
