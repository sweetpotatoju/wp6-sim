// 작업 단계 효과 — 단계가 끝나는 시각에 제품 상태·결함·위치를 바꾼다.
// 결함은 확률 모델 (물리 원인 해석 아님). 결함 코드·확률은 config/policies.js, 위치·측정값·심각도·판단은 config/quality.js + quality/qde.js (P11).
import { describeDefect } from '../quality/qde.js';

const STAGE = { kitted: 'KITTED', clamped: 'LOCATED', welded: 'WELDED', sealed: 'SEALED', mounted: 'MOUNTED' };

function addDefect(K, p, code, extra = {}) {
  const d = K.m.cfg.defects[code];
  p.defects.push({ code, cell: d.cell, reworkable: d.reworkable, detected: false, fixed: false, persistent: false, ...describeDefect(K, code, extra), ...extra });
}

// 시나리오·테스트가 강제로 넣는 결함 (해당 결함의 원인 셀에서 생김)
//   persistent: 재작업으로 고쳐지지 않음 · escape: 셀 안 확인에서 놓침(C07에서 발견) · detect: 셀 안 확인에서 반드시 발견 · measure/sev/zone: 측정값 지정
function applyForced(K, p, cellId) {
  const list = K.m.forced[p.woId] ?? [];
  for (const f of list) if (!f.applied && K.m.cfg.defects[f.code].cell === cellId) {
    f.applied = true;
    addDefect(K, p, f.code, { persistent: !!f.persistent, forced: true, ...(f.escape ? { escape: true } : {}), ...(f.detect ? { forceDetect: true } : {}), ...(f.measure != null ? { measure: f.measure } : {}), ...(f.sev ? { sev: f.sev } : {}), ...(f.zone ? { zone: f.zone } : {}) });
  }
}

function roll(K, p, cell, codes) {
  const cfg = K.m.cfg, mul = cell.warn ? cfg.faults.warnTypes[cell.warn.code]?.defectMul ?? cfg.faults.warnDefectMul : 1;
  for (const code of codes) {
    const d = cfg.defects[code];
    if (!d) continue;
    if (d.pPerPoint != null) {
      const n = cfg.products[p.type].recipe.mainWelds; let bad = 0;
      for (let i = 0; i < n; i++) if (K.rand('defect') < d.pPerPoint * mul) bad++;
      if (bad) addDefect(K, p, code, { points: bad });
    } else if (K.rand('defect') < d.p * mul) addDefect(K, p, code);
  }
  applyForced(K, p, cell.base ?? cell.id);
}

export function applyEffect(K, cell, effect) {
  const m = K.m, amr = m.amrs[cell.slot], p = m.products[amr.productId ?? amr.lastProductId];
  if (STAGE[effect]) {
    p.stage = STAGE[effect];
    if (effect === 'kitted') roll(K, p, cell, ['K1']);
    return;
  }
  const [kind, arg] = effect.split(':');
  const cfg = m.cfg;
  switch (kind) {
    case 'locate': roll(K, p, cell, ['D1']); break;
    case 'weld': roll(K, p, cell, ['W1', 'W2']); break;
    case 'seal': roll(K, p, cell, ['S1', 'S2']); break;
    case 'hem': roll(K, p, cell, ['H1', 'H2']); p.stage = 'HEMMED_ON_HEMJIG'; break;
    case 'mount': roll(K, p, cell, ['M1', 'M2']); break;
    // C05 이재: 변형지그 → 그리퍼 → 해밍 지그 → 그리퍼 → 변형지그 (docs/02 C05). 재안착 때 취급 찍힘(V1)이 생길 수 있음
    case 'pickFromJig': case 'pickFromHemJig': p.at = `gripper:${cell.id}`; K.log('TRANSFER', { wo: p.woId, to: p.at }); break;
    case 'onHemJig': p.at = `hemjig:${cell.id}`; K.log('TRANSFER', { wo: p.woId, to: p.at }); break;
    case 'onJig': p.at = cell.id; p.stage = 'HEMMED'; roll(K, p, cell, ['V1']); K.log('TRANSFER', { wo: p.woId, to: `fixture:${m.mainJigs[amr.mainJigId].fixtureId}` }); break;
    // 셀 안 품질 확인 · 현장 보정 · 재확인 (P11, docs/15 2절)
    case 'check': K.qde.cellCheck(cell, p); break;
    case 'fix': K.qde.fix(cell, p, arg); break;
    case 'recheck': K.qde.recheck(cell, p); break;
    case 'inspect': K.qde.inspect(cell, p); break;   // C07 최종 검사 → QDE 판단 → OCS
    case 'rework': {
      for (const d of p.defects) {
        if (d.code !== arg || !d.detected || d.fixed) continue;
        d.tries = (d.tries ?? 0) + 1;
        if (!d.persistent && K.rand('rework') < cfg.rework.success) d.fixed = true;
        else d.detected = false;   // 재작업 실패 — 재검사에서 다시 찾아야 함
      }
      if (K.rand('rework') < cfg.rework.sideEffect) addDefect(K, p, cfg.rework.sideEffectCode, { side: true, sev: 'minor' });
      break;
    }
    case 'reworked': p.reworkCount++; m.stats.reworks++; p.qc = 'reworked'; K.log('REWORKED', { wo: p.woId, count: p.reworkCount, at: cell.id }); break;
    case 'quarantine': K.fleet.finishProduct(amr, p, 'SCRAPPED'); break;
    case 'ship': K.fleet.finishProduct(amr, p, 'SHIPPED'); K.material?.shipped(); break;
    default: throw new Error(`알 수 없는 효과: ${effect}`);
  }
}
