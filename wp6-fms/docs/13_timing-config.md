# 13. 공정시간 외부 설정 구조 (`config/timing/`) — v3

표기: **[확정]** v3 지시서 · **[가정]** / `DEMO_PLACEHOLDER` 임시값 · **[검증]** 향후 확인
v3 지시서 3절과 8절 산출물 8입니다. 실측 사이클타임은 추후 제공 예정이며, **지금 값은 어떤 것도 실제 제조 사양으로 확정하지 않습니다** [확정].

## 1. 현재 시간 값의 위치 (v2.x) — 흩어져 있음

| 분류 | 현재 위치 | 예 |
|---|---|---|
| 작업 단계별 시간 | `cells/sequences.js` 코드 안 숫자·식 | C01-2 12 s · 용접 1점 2.2/2.4 s · 실링 0.3 m/s · 힌지 7 s · 볼트 3 s · 툴 교환 4 s |
| 셀 사이클타임 | 없음 (단계 합의 결과) | — |
| 로봇 이동시간 | 단계 시간 안의 비율 (`operations/motion-plan.js` 키프레임 0~1) | 집기·놓기 키 0.15·0.27·… |
| AMR 이동·도킹 | `config/policies.js` `amr` · `traffic` | 1.2 m/s · 셀 안 0.8 m/s · 정렬 3 s · 해제 2 s |
| 지그 교체 | `policies.jcs.swapS` | 90 s |
| 검사 | `sequences.js` C07 | 스캔 10 s · 재검 6 s |
| 재작업 | `policies.defects[].reworkS` + C08 툴 교환 | 8~25 s |
| 설비 정지·복구 | `policies.faults` · `ops.maintS` · `amrOps` | MTBF 6~14 h · MTTR 60~180 s · 정비 120 s |
| 편차·순간 정지 | `policies.timing` | cv 4~10 % · 순간 정지 3~8 % · 5~35 s |

→ 값마다 출처 표시가 없고, 실측값으로 바꾸려면 코드를 고쳐야 합니다.

## 2. 설계

### 2.1 파일 구성
```
config/timing/
  schema.js      키 목록 · 단위 · 허용 범위 · 설명 (코드가 참조할 수 있는 키는 여기 있는 것뿐)
  default.js     DEMO_PLACEHOLDER 기본값 (지금 값을 그대로 옮김)
  site.js        실측·사양값 (처음엔 비어 있음) — tools/import-timing.mjs가 CSV에서 생성
  index.js       default ← site 병합 + 검증 + 출처 집계 → 커널이 읽는 TIMING
data-in/timing.csv   현장에서 받는 표 (엑셀로 편집) — key, value, unit, source, ref, date, note
```
- 브라우저·Node가 같은 동기 import를 쓰도록 **실측 데이터도 JS 모듈로 변환**해 둡니다(CSV → `site.js`). 커널 생성이 동기라 fetch가 필요 없고, 재현성 해시에 값이 그대로 반영됩니다.
- `site.js`가 있으면 그 키는 site 값, 없으면 default 값. 키 단위 병합.

### 2.2 값 형식
```js
'C03.step.weldPerPoint': { v: 2.4, unit: 's', src: 'DEMO_PLACEHOLDER', note: '본용접 1점 (로봇 2대 분담 전)' }
'C03.step.weldPerPoint': { v: 2.1, unit: 's', src: 'MEASURED', ref: '2026-11 라인 측정 #12', date: '2026-11-20' }
```
`src` ∈ `DEMO_PLACEHOLDER` · `VENDOR_SPEC`(설비 사양서) · `MEASURED`(실측) · `DERIVED`(다른 값에서 계산).

### 2.3 키 체계 (v3 지시서 3절 항목 → 키)

| 지시서 항목 | 키 | 비고 |
|---|---|---|
| 셀별 사이클타임 | `Cxx.cycle.target` | **목표값(검증용)**. 시뮬레이션은 단계 합으로 돌고, 목표와 ±10 % 넘게 다르면 경고 |
| 작업 단계별 소요시간 | `Cxx.step.<단계 키>` | 식이 필요한 단계는 매개변수로: `C03.step.weldPerPoint` · `C04.step.sealSpeed` (m/s) · `C06.step.boltPerUnit` |
| 로봇 이동시간 | `Cxx.motion.<동작 키>` (선택) | 주면 단계 시간 = 이동 + 작업 합으로 계산(`DERIVED`), 안 주면 단계 시간 안 비율 (현재 방식) |
| AMR 이동·도킹시간 | `amr.speed.lane` · `amr.speed.cell` · `amr.dock.align` · `amr.dock.unlock` | 거리는 경로망에서 → 시간 = 거리/속도 + 도킹 |
| 지그 교체시간 | `jcs.swap` | |
| 검사시간 | `C07.step.scan` · `C07.step.rescan` · `Cxx.check.<항목>` (셀 안 확인, 11번 4절) | |
| 재작업시간 | `rework.<결함>.<셀>` · `C08.toolChange` | Capability Matrix 레시피와 같은 키 |
| 설비 정지·복구시간 | `fault.<셀>.mtbfH` · `fault.mttr.min/max` · `ops.maint` · `amr.inspect` · `charge.fullMin` | |
| 편차 | `Cxx.cv` · `step.cv` · `minorStop.<셀>.p` · `minorStop.dur` | 실측 분포가 오면 cv를 실측 표준편차/평균으로 |

### 2.4 검증 (도구·테스트)
- `tools/import-timing.mjs data-in/timing.csv` — 모르는 키 · 단위 불일치 · 범위 밖 · 중복을 표로 보고하고 `site.js` 생성.
- 테스트 `timing`: ① 커널·셀·물류 코드에 시간 숫자가 직접 없음 (모두 `TIMING` 참조) ② 모든 스키마 키에 default 값 ③ 단계 합 vs `cycle.target` 차이 보고 ④ site 값을 넣으면 해시가 바뀌고 같은 값이면 같은 해시.

## 3. 실측값이 없을 때 KPI 표시 [확정]
- `TIMING` 병합 결과에서 **출처 집계**: 전체 키 중 `MEASURED`/`VENDOR_SPEC` 개수, 그리고 **시뮬레이션 가동 시간 가중 비율**(바쁜 시간 중 DEMO 값으로 만들어진 몫).
- KPI 객체에 `basis: { measured: 0, total: 64, demoShare: 1.0 }` 를 붙이고, 화면·리포트·채팅 답에 표시:

| demoShare | 표시 |
|---|---|
| > 0 | **"시연용 추정 (실측 x/y 항목)"** 배지 — 운영 현황 · 대시보드 · SC-6 비교표 · 채팅 KPI 답 |
| 0 | "실측 기준" |

- README·문서의 수치(예: UPH 38.6, SC-6 표)도 "DEMO_PLACEHOLDER 기준 추정"으로 표기를 바꿉니다.

### 3.1 선택형 프로필 · ASSUMED 출처 (What-if Phase 1 — [17번](17_whatif-phase1-2.md))
- 출처에 `ASSUMED`(근거 자료 없이 정한 가정값) 추가 — `DEMO_PLACEHOLDER`(시연용 임시값)와 구분.
- `config/timing/profiles.js`: HOOD ASSY 사양 재배분 B안(680초)·C안(630초, 잠정). `site.js`와 달리 기본 실행에 섞이지 않고 overrides(`timingProfile`)·`?timing=`으로만 적용.
- 프로필이 있으면 KPI `basis.profile`·`basis.byProduct`로 제품별 표시 (예: `HOOD C안 630초 (잠정) · 실측 아님 · DOOR 시연용`).
- 셀 총 사이클 축척은 정상 생산 레시피에만 (`recipeKind`) — 재검사·원공정 복귀·C08 재작업은 제외.

## 4. 이행 방법 (코드 변경 범위)
1. 현재 숫자를 **값 그대로** `default.js`로 옮김 → 재현 해시 불변 확인 (동작 변화 0).
2. `sequences.js`·`policies.js`·`fleet.js`가 `TIMING` 키를 읽도록 교체.
3. KPI `basis` · 화면 배지.
4. CSV 가져오기 도구 · `timing` 테스트.

## 5. 향후 검증사항
- [검증] 현장에서 받을 데이터 형식(엑셀 열 구성, 단계 정의가 우리 단계 키와 1:1인지) — 받으면 키 매핑표 작성
- [검증] 사이클타임이 셀 단위만 오는 경우: 단계 비율은 DEMO로 두고 합만 맞추는 `DERIVED` 규칙 적용
