// 셀별 작업 가능 범위 — Capability Matrix (docs/11 4절, 산출물 3). DOM 없음. 모두 시연용 가정(DEMO_PLACEHOLDER).
// 레시피: { code, sev, modes, time(timing 키), tools(셀 로봇이 가진 툴이어야 함 — R2), zones(위치 제한), accessibleBefore(제품 단계 — R3), reverify }
//   modes: 'inCell'(그 셀 작업 중 현장 보정) · 'rework'(C08 재작업) · 'return'(C07에서 원공정 복귀) · 'rescan'(재스캔)
//   accessibleBefore: 이 단계 '전'까지만 작업 부위에 접근 가능 (예: 겹침부 용접은 해밍 뒤 접근 불가). null이면 항상
export const STAGE_ORDER = ['RELEASED', 'KITTED', 'LOCATED', 'WELDED', 'SEALED', 'HEMMED_ON_HEMJIG', 'HEMMED', 'MOUNTED', 'INSPECTED'];

const R = (code, o) => ({ code, sev: ['minor', 'major'], modes: ['inCell'], tools: [], accessibleBefore: null, reverify: [code], src: 'DEMO_PLACEHOLDER', ...o });
export const CAPABILITY = {
  C01: [R('K1', { sev: ['minor'], time: 'fix.K1', tools: ['vacuum', 'finger'], accessibleBefore: 'LOCATED', label: '부품 재적재' })],
  C02: [R('D1', { sev: ['minor'], time: 'fix.D1', tools: ['pusher', 'measure'], accessibleBefore: 'WELDED', label: '재보정·재측정' })],
  C03: [R('W1', { modes: ['inCell', 'return'], time: 'fix.W1', returnTime: 'rework.W1.C03', tools: ['spotgun'], accessibleBefore: 'HEMMED', reverify: ['W1', 'S1'], label: '재타점' })],
  C04: [
    R('S1', { modes: ['inCell', 'return'], zones: ['inner'], time: 'fix.S1', returnTime: 'rework.S1.C04', tools: ['nozzle'], accessibleBefore: 'MOUNTED', label: '내부 줄 재도포' }),
    R('S1', { modes: ['inCell', 'return'], zones: ['perimeter'], time: 'fix.S1', returnTime: 'rework.S1.C04', tools: ['nozzle'], accessibleBefore: 'HEMMED', label: '둘레 재도포 (헴 전만)' }),
    R('S2', { sev: ['minor'], time: 'fix.S2', tools: ['nozzle'], accessibleBefore: 'HEMMED', label: '실러 닦아 내기' }),
  ],
  C05: [],   // 재해밍 금지 (소성 변형 반복)
  C06: [
    R('M1', { sev: ['minor'], modes: ['inCell', 'return'], time: 'fix.M1', returnTime: 'rework.M1.C06', tools: ['nutrunner'], label: '재체결' }),
    R('M2', { sev: ['major'], modes: ['inCell', 'return'], time: 'fix.M2', returnTime: 'rework.M2.C06', tools: ['finger', 'nutrunner'], reverify: ['M2', 'M1'], label: '힌지 재장착' }),
  ],
  C07: [R('U1', { sev: ['minor'], modes: ['rescan'], time: 'C07.rescan', tools: [], label: '재스캔' })],
  C08: [
    R('W1', { sev: ['minor'], modes: ['rework'], time: 'rework.W1', tools: ['spotgun'], zones: null, label: '스폿 재용접 (노출 부위)' }),
    R('S1', { sev: ['minor'], modes: ['rework'], time: 'rework.S1', tools: ['nozzle'], label: '보수 실링' }),
    R('S2', { sev: ['minor'], modes: ['rework'], time: 'rework.S2', tools: ['nozzle'], label: '실러 닦아 내기' }),
    R('H1', { sev: ['minor'], modes: ['rework'], time: 'rework.H1', tools: ['hemroller'], label: '헴 터치업 롤러' }),
    R('M1', { sev: ['minor'], modes: ['rework'], time: 'rework.M1', tools: ['nutrunner'], label: '재체결' }),
    R('V1', { sev: ['minor'], modes: ['rework'], time: 'rework.V1', tools: ['hemroller'], label: '외관 연마·터치업' }),
  ],
  C09: [],
};
export const recipesOf = (cell, code, mode) => (CAPABILITY[cell] ?? []).filter((r) => r.code === code && r.modes.includes(mode));
