// 셀별 작업 단계 — docs/02 5절의 단계표를 데이터로 만든다. DOM·three.js 없음.
// P2: 단계 이름·시간·효과만. P4에서 각 단계에 로봇 동작 계획(관절 경유점·TCP 경로)을 붙이고, 시간은 그 계획에서 계산한다.
// 반환값은 plain data라 작업 인스턴스에 그대로 저장된다. effect는 단계가 끝날 때 커널이 적용하는 효과 키.
// 시간은 config/timing/ 키(ctx.T = cfg.time)로만 읽는다 (P10) — 지금 값은 모두 DEMO_PLACEHOLDER.

const S = (id, name, sec, effect = null) => ({ id, name, sec, effect });
// 셀 안 품질 확인 단계 (P11, docs/15 2절) — 로봇은 앞 단계가 끝난 자세로 대기(hold), 효과 'check'가 QDE 셀 판단을 부른다
const CHK = (id, name, sec) => ({ id, name, sec, effect: 'check', hold: true });

// 이번 작업의 레시피 종류 — 'normal'(정상 생산) · 'return'(원공정 복귀 재작업) · 'recheck'(재작업 뒤 재검사) · 'rework'(C08)
// 셀 총 사이클(Cxx.cycle.<제품>) 축척은 정상 생산 레시피에만 적용한다 (cells/cell-machine.js). buildSteps의 분기도 이 함수를 쓴다.
export function recipeKind(cellId, p) {
  if (cellId === 'C08') return 'rework';
  if (cellId === 'C06' && p.disposition?.kind === 'RETURN' && p.disposition.to === 'C06') return 'return';
  if (cellId === 'C07' && p.reworkCount > 0 && p.qc === 'reworked') return 'recheck';
  return 'normal';
}

export function buildSteps(cellId, ctx) {
  const r = ctx.recipe, p = ctx.product, T = ctx.T;
  switch (cellId) {
    case 'C01': return [
      S('C01-1', 'AMR 도착·위치 확인·레시피 로드', T['C01.arrive']),
      S('C01-2', '외판 피킹 → 변형지그 안착 (R01-1)', T['C01.pickOuter']),
      S('C01-3', '내판 안착 (R01-1) ∥ 서브파트·보강재 LH/RH 적재 (R01-2)', T['C01.innerSub']),   // 로봇 2대 병렬
      S('C01-4', '레일 클램프 예비 잠금', T['C01.preclamp'], 'kitted'),
      CHK('C01-CHK', '작업 결과 확인 (부품 누락·오적재)', T['C01.check']),
    ];
    case 'C02': return [
      S('C02-1', '도착·레시피 로드', T['C02.arrive']),
      S('C02-2', '1차 측정', T['C02.measure']),
      S('C02-3', '보정 (로케이터·푸셔)', T['C02.correct']),
      S('C02-4', '재측정', T['C02.remeasure'], 'locate'),
      S('C02-5', '본 클램프', T['C02.clamp'], 'clamped'),
      CHK('C02-CHK', '작업 결과 확인 (위치·안착 · 치수)', T['C02.check']),
    ];
    case 'C03': return [   // 지시서 8절 7단계
      S('C03-1', '제품 도착 및 위치 확인', T['C03.arrive']),
      S('C03-2', '용접 시작 위치 이동', T['C03.toStart']),
      S('C03-3', '용접건 접근 및 자세 정렬', T['C03.approach']),
      S('C03-4', `가접 작업 (${r.tackWelds}점, 로봇 2대 분담)`, (r.tackWelds * T['C03.tackPerPoint']) / 2),
      S('C03-5', `본용접 경로 수행 (${r.mainWelds}점)`, (r.mainWelds * T['C03.mainPerPoint']) / 2, 'weld'),
      S('C03-6', '작업 결과 확인 (용접점·전류·가압)', T['C03.verify'], 'check'),
      S('C03-7', '로봇 복귀 및 제품 배출', T['C03.exit'], 'welded'),
    ];
    case 'C04': {
      const inner = r.sealInner.reduce((a, b) => a + b, 0);
      return [
        S('C04-1', '도착·레시피 로드', T['C04.arrive']),
        S('C04-2', '노즐 접근', T['C04.approach']),
        S('C04-3', `둘레 실링 (${r.sealPerimeter} m)`, r.sealPerimeter / T['C04.sealSpeed']),
        S('C04-4', `내부 실링 ${r.sealInner.length}줄`, inner / T['C04.sealSpeed'], 'seal'),
        S('C04-5', '비드 검사 (연속성·폭 확인)', (r.sealPerimeter + inner) / T['C04.beadInspectSpeed'], 'check'),
        S('C04-6', '복귀·배출', T['C04.exit'], 'sealed'),
      ];
    }
    case 'C05': return [   // 결정된 이재 시퀀스 (D-Q1)
      S('C05-1', 'AMR 및 메인지그 도킹 확인', T['C05.dock']),
      S('C05-2', '로봇이 제품 파지', T['C05.pick'], 'pickFromJig'),
      S('C05-3', '해밍 전용 지그로 이재', T['C05.toHemJig'], 'onHemJig'),
      S('C05-4', '제품 위치 고정', T['C05.fix']),
      ctx.hemEquip === 'roller'   // 롤러: 접근 + 둘레 2패스(예비 → 최종) + 복귀 — 시간은 헴 길이와 이송 속도에서 계산
        ? S('C05-5', '롤러 해밍 (예비 → 최종 2패스)', T['C05.rollerBase'] + (2 * r.hemLength) / (ctx.rollerSpeed ?? T['C05.rollerSpeed']), 'hem')
        : S('C05-5', '해밍 설비 작동 (예비 → 최종)', T['C05.pressBase'] + T['C05.pressPerRef'] * (r.hemLength / T['C05.pressRefLen']), 'hem'),
      S('C05-6', '로봇이 제품 회수', T['C05.retrieve'], 'pickFromHemJig'),
      S('C05-7', '메인지그 재안착', T['C05.reseat'], 'onJig'),
      CHK('C05-CHK', '작업 결과 확인 (해밍 형상·틈새)', T['C05.check']),
    ];
    case 'C06': if (recipeKind('C06', p) === 'return') {   // 원공정 복귀 (P12): 재작업 레시피만 — 정상 공정을 반복하지 않음
      const codes = p.defects.filter((d) => d.detected && !d.fixed && d.cell === 'C06').map((d) => d.code);
      return [
        S('C06-1', '복귀 도착·재작업 레시피 로드', T['C06.arrive']),
        ...codes.map((c) => S(`C06-RT-${c}`, `원공정 재작업 — ${c === 'M2' ? '힌지 재장착' : '재체결'} (${c})`, T[`rework.${c}.C06`] ?? T['rework.default'], `rework:${c}`)),   // 로봇 재작업 동작 있음
        { ...S('C06-RCHK', '재작업 결과 확인 (힌지 위치·토크)', T['check.recheck']), hold: true },
        { ...S('C06-RTD', '재검사 요청 (C07)', T['C08.reworkReq'], 'reworked'), hold: true },
      ];
    } else return [
      S('C06-1', '도착·레시피 로드', T['C06.arrive']),
      S('C06-2', `힌지 피킹·정렬·장착 (${r.hinges}개)`, r.hinges * T['C06.hingePer']),
      S('C06-3', '툴 교환 (너트러너)', T['C06.toolChange']),
      S('C06-4', `볼트 체결 (${r.hinges * r.boltsPerHinge}개)`, r.hinges * r.boltsPerHinge * T['C06.boltPer'], 'mount'),
      S('C06-5', '툴 복귀·배출', T['C06.exit'], 'mounted'),
      CHK('C06-CHK', '작업 결과 확인 (힌지 위치·토크)', T['C06.check']),
    ];
    case 'C07': return recipeKind('C07', p) === 'recheck' ? [
      S('C07-1', '재검사 도착·위치 확인', T['C07.rearrive']),
      S('C07-2', '재검사 스캔 (결함 부위 + 전체)', T['C07.rescan']),
      S('C07-3', '판정 표시', T['C07.judge'], 'inspect'),
    ] : [
      S('C07-1', '도착·위치 확인', T['C07.arrive']),
      S('C07-2', '측정 헤드 하강·스캔', T['C07.scan']),
      S('C07-3', '판정 표시', T['C07.judge'], 'inspect'),
    ];
    case 'C08': {
      // 툴 체인저: 기본 툴(스폿건)이 아닌 보수는 툴 교환 2회(가져오기·돌려놓기)만큼 시간이 더 든다
      const TC = 2 * T['C08.toolChange'];
      if (p.qc === 'scrap') return [
        S('C08-1', '도착·최종 불량 확인', T['C08.arrive']),
        S('C08-X', '격리 대차로 이송 (진공 그리퍼 교환 포함)', T['C08.scrapMove'] + TC, 'quarantine'),
      ];
      const steps = [S('C08-1', '도착·결함 목록 수신', T['C08.arrive'])];
      for (const d of p.defects.filter((x) => x.detected && !x.fixed)) {
        steps.push(S(`C08-R-${d.code}`, `재작업 ${d.code} (${ctx.defectLabel(d.code)})${d.code === 'W1' ? '' : ' · 툴 교환'}`, ctx.reworkSec(d.code) + (d.code === 'W1' ? 0 : TC), `rework:${d.code}`));
      }
      steps.push({ ...S('C08-CHK', '재작업 결과 재확인', T['C08.check'], 'recheck'), hold: true });
      steps.push(S('C08-3', '재검사 요청', T['C08.reworkReq'], 'reworked'));
      return steps;
    }
    case 'C09': return [
      S('C09-1', '도착', T['C09.arrive']),
      S('C09-2', '클램프 전부 OPEN', T['C09.unclamp']),
      S('C09-3', '언로딩 → 출하 랙', T['C09.unload'], 'ship'),
    ];
  }
  return [];
}
