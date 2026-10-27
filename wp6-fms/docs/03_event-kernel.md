# 03. 이벤트 커널 설계 (`kernel/`)

표기: **[확정]** v2 지시서 · **[가정]** 설계 선택 · **[검증]** 향후 검증

## 1. 확정 요구사항
이벤트 큐, 시뮬레이션 시계, 제품별 작업 상태, 셀별 가용 자원, 작업 시작·완료, AMR 배차·도킹·이송, 검사 OK/NG 분기, 재작업·재검사, 설비 이상·정지·복구, 일시정지·재개·배속, 시드 재현성, 렌더링 없이 실행 [확정]. 기존 `step(dt)`·헤드리스 규약은 유용한 범위에서 참고 [확정].

## 2. 시계와 이벤트 큐

| 항목 | 설계 | 이유 |
|---|---|---|
| 시각 단위 | **정수 밀리초** (`now: number`, ms) | 프레임을 어떻게 나눠 진행해도 이벤트 시각이 똑같음 (부동소수 누적 오차 제거) |
| 큐 | 이진 힙, 정렬 키 `(t, prio, seq)` | 같은 시각이면 우선순위 → 예약 순번 → 결정론 |
| 이벤트 형태 | **plain data** `{ id, t, prio, seq, type, payload }` — 함수(클로저) 저장 금지 | 스냅샷·복제·저장 가능. 처리기는 `type → handler` 등록표에서 찾음 |
| 예약 API | `schedule(t, type, payload, prio)` → id · `cancel(id)` · `reschedule(id, t)` | 중단·재개·속도 변경 |
| 진행 | `advanceTo(tTarget)`: `t ≤ tTarget`인 이벤트를 차례로 처리 후 `now = tTarget` | |
| 호환 | `step(dtSec) = advanceTo(now + round(dtSec × 1000))` | 기존 프레임 루프 규약 |
| 폭주 방지 | 한 번의 `advanceTo`에서 이벤트 ⚑ 20,000개 초과 시 중단·경고 | 같은 시각 무한 재예약 버그 검출 |

### 2.1 일시정지·재개·배속 (`app/loop.js`)
```js
if (running) kernel.advanceTo(kernel.now + Math.round(rdt * 1000 * speed));
view.render(kernel.now);   // 화면은 항상 kernel.now만 봄
```
- 일시정지 = `advanceTo`를 부르지 않음 → `now` 고정 → 모든 로봇·AMR·툴·효과가 정지 [확정].
- 배속 1·2·5·10·20× [가정]. 화면 프레임 상한(`rdt ≤ 0.1초`)은 기존과 같음.

## 3. 모델 상태 (`kernel/model.js`) — 모두 plain data, ID로 참조

| 객체 | 주요 필드 |
|---|---|
| `cells[id]` | `state, woId, amrId, opInstId, recipeId, health, faultCode, stoppedBy, counters{busy,blocked,starved,down,stopped}` |
| `robots[id]` | `cellId, state(IDLE/RUN/HOLD/FAULT), toolId, stepRef` (자세는 저장하지 않음 — 렌더 시 계산) |
| `amrs[id]` | `state, node, motion{segments[]}, soc, mainJigId, reservedCell, toId, fault` |
| `mainJigs[id]` | `amrId(탑재 대상), fixtureId` |
| `fixtures[id]` | `type(FX-HOOD/FX-DOOR), mainJigId, clamps[{id, state}], nests[{id, partId}]` |
| `products[id]` | `woId, type, stage, parts{partId: location}, welds{tack[], main[]}, seal{...}, hem{...}, mounts[], defects[], reworkCount, history[]` |
| `parts[id]` | `type, location` (`rack:C01-RK-OUT/3` · `gripper:R01-1` · `fixture:FX-HOOD-2/nest:OUTER` · `rack:C09-SHIP/4`) |
| `wos[id]` | `productType, lotId, seq, state, productId, amrId, times{}` |
| `lots[id]` | `productType, qty, done, scrapped, state` (IMG-5 생산지시 표 1행 = 1로트) |
| `opInsts[id]` | [04번 문서](04_cell-operation-robot-motion.md) 4절 |
| `log[]` | 이벤트 로그 (시각·종류·대상·내용) — 타임라인·재현 검증 |

**위치는 저장된 "소속(location)"과 "이동 구간"으로만 표현**합니다. 화면은 이것으로 좌표를 계산하므로 AMR·지그·제품 위치가 어긋날 수 없습니다(지시서 15절 "AMR과 제품의 위치 일치").

## 4. 이벤트 종류

| 분류 | 이벤트 | 처리 |
|---|---|---|
| 생산 | `LOT_START`, `WO_RELEASE`, `WO_COMPLETE`, `WO_SCRAP` | OCS 계획 → 투입 |
| 물류 | `AMR_ASSIGN`, `AMR_SEG_END`(구간 끝 도착), `AMR_DOCKED`, `AMR_UNDOCKED`, `AMR_CHARGE_START/END`, `FIXTURE_SWAP_END`, `AMR_FAULT`, `AMR_RECOVER` | 05번 문서 |
| 셀 | `CELL_READY`, `OP_START`, `OP_STEP_END`, `OP_END`, `CELL_RELEASE` | 셀 상태기계 |
| 품질 | `INSPECT_RESULT`, `ROUTE_DECIDE`, `REWORK_DONE` | 라우팅 정책 |
| 이상 | `EQUIP_FAULT`, `EQUIP_REPAIRED`, `EQUIP_WARN`(예: 용접 전류 편차) | 고장 모델 |
| 운영 | `OCS_CMD`(정지·재개·속도·보류·재배차·레시피), `SCENARIO_INJECT` | OCS 게이트 통과 후에만 예약 |

## 5. 라우팅 (`kernel/routing.js`)

```
기본:  C01 → C02 → C03 → C04 → C05 → C06 → C07
C07:   OK → C09 · NG → 정책 판정 → C08 또는 최종 불량(C08 격리)
C08:   재작업 완료 → C07 (재검사 우선)
C10:   제품 경로에 없음 — 빈 AMR만
```
- 경로는 `config/policies.js`의 표(`from → [{ to, when }]`)로 정의하고, 커널은 표만 해석합니다(셀 ID 하드코딩 없음).
- 다음 셀 이동은 **도착 셀 슬롯을 먼저 예약**한 뒤 시작합니다. 예약 실패 시 제품·AMR은 현재 셀에 머물고 셀은 `BLOCKED`(실제 라인과 같음).

## 6. 설비 이상·정지·복구 (`kernel/faults.js`)

| 항목 | 설계 |
|---|---|
| 랜덤 고장 | 설비별 MTBF(지수분포, 고장 전용 난수 흐름), MTTR 범위 [가정] |
| 경고형 이상 | 예: C03 `WELD_CURRENT` — 경고 발생 후 OCS 조치가 없으면 ⚑ 60초 뒤 결함률 상승·고장 전이 [가정] |
| 시나리오 주입 | 지정 시각에 지정 설비 이상 (결정론) |
| 셀 정지 처리 | 진행 중 작업 인스턴스 `SUSPENDED`, 남은 시간 저장, 단계 이벤트 취소 → 로봇 그 자세로 정지 [이미지 IMG-6] |
| 복구 | `EQUIP_REPAIRED` 후 OCS 재개 명령이 있어야 재개 (자동 재개 안 함) [가정] |

## 7. 재현성

| 항목 | 설계 |
|---|---|
| RNG | `mulberry32` 직접 구현. **목적별 난수 흐름 분리**: `duration · defect · fault · inspect · amr` 각각 `seed`에서 파생 |
| 이유 | 시나리오 하나를 바꿔도 다른 무작위 결과가 밀리지 않음 → 대안 비교가 공정해짐(공통 난수) |
| 금지 | `Math.random`, `Date.now`, 객체 키 순서에 기대는 처리 (배열·정렬된 ID 순회) |
| 검증 | 같은 시드·같은 입력 → 이벤트 로그 해시 같음. 진행 간격 1ms / 16ms / 100ms / 한 번에 → 같음 |

## 8. 스냅샷 (`kernel/snapshot.js`)
- `snapshot() = structuredClone({ now, rngStates, model, queue })`, `restore(s)`.
- 용도: 재시작(초기 스냅샷), Agent 대안 비교(현재 상태 복제 후 전방 실행), 디버깅 저장.

## 9. 헤드리스 실행
```js
import { createSim } from '../kernel/index.js';
const sim = createSim({ seed: 7, scenario: 'normal' });
sim.advanceTo(8 * 3600 * 1000);       // 8시간
console.log(sim.kpi());
```

## 10. 향후 검증사항
- [검증] 8시간 × 시드 5 실행 시간이 Node에서 ⚑ 5초 이내인지(트윈 비교 가능 성능)
- [검증] 정수 ms 시각과 경로 시간 계산(실수)의 반올림 규칙이 모든 셀에서 일관된지
- [검증] Little 법칙(WIP = 처리율 × 리드타임) 오차 < 5%
