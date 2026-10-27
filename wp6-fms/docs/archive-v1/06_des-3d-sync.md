# 06. DES와 3D 동작 동기화 설계

## 1. 목표

- 3D 화면의 모든 공정 동작(로봇 자세, 툴 상태, 비드 길이, 헴 각도, AMR 위치)이 **시뮬레이션 시각의 함수**여야 합니다.
- 일시정지·배속 변경·재시작 후에도 화면과 공정 상태가 어긋나지 않아야 합니다.
- 기존 코드의 문제 — 일반 로봇 애니메이션이 화면 시계(`FactoryView.time`)로 움직여 일시정지 중에도 계속 움직임 — 를 WP6에서는 구조적으로 막습니다.

## 2. 역할 구분

| 계층 | 책임 | 하지 않는 일 |
|---|---|---|
| **DES 커널·모델** (`des/`) | 시계, 이벤트 큐, 자원 점유(셀·지그·AMR·충전기·버퍼), 공정 시작·종료, 고장·정비, 결함, 라우팅, KPI | 로봇 자세·좌표 계산 |
| **Cell Operation Layer** (`ops/`) | 작업(Operation) 인스턴스와 단계 타임라인, 단계별 시작·종료 조건, 지그·툴 상태, 제품 상태 변화 적용, 완료 이벤트 발행 | 화면 그리기 |
| **3D 뷰** (`view/`) | 시각 `t`에서 타임라인을 **샘플링**해 포즈·효과를 그림 | 상태 변경, 자체 시계로 공정 진행 |

## 3. 시간 진행 — 이벤트 큐 커널

```js
// des/kernel.js (개념)
class Kernel {
  now = 0;
  queue = new MinHeap();                 // (t, seq) 순서: 같은 시각은 예약 순서대로 → 결정론
  schedule(t, type, payload) → id
  cancel(id); reschedule(id, t)
  advanceTo(target) {                    // target까지 이벤트를 시각 순서대로 처리
    while (queue.peek()?.t <= target) { const e = queue.pop(); this.now = e.t; dispatch(e); }
    this.now = target;
  }
  step(dt) { this.advanceTo(this.now + dt); }   // 기존 main.js 루프와 같은 인터페이스
}
```

- 프레임 루프: `if (running) kernel.advanceTo(kernel.now + rdt × speed)` → `view.render(kernel.now)`.
- 이벤트 시각은 정확한 값(부동소수)이고, 기존 엔진의 0.1초 반올림 오차가 없습니다.
- **연속 이동(AMR)**은 이벤트 사이에 매 스텝 적분하지 않고, 이동 계획을 "구간 목록(시작 시각·시작점·끝점·속도)"으로 저장해 위치를 `f(t)`로 계산합니다. 구간 끝이 도착 이벤트입니다.
- 결정론: RNG는 커널 하나(`mulberry32(seed)`), 같은 시각 이벤트는 예약 순번으로 정렬합니다. 테스트에서 같은 시드 두 번 실행의 이벤트 로그 해시가 같아야 합니다.

## 4. Cell Operation Layer

### 4.1 데이터 구조

```js
// 작업 템플릿 (config/operations.js) — 05번 문서의 표를 그대로 데이터로
{ opId: 'OP-C03-03', cellId: 'C03', type: 'spotWeld', resource: ['R03-1', 'R03-2'],
  start: { after: ['OP-C03-02'] }, duration: (ctx) => ctx.recipe.mainWelds.length * 1.8,
  motion: { kind: 'pointSequence', points: (ctx) => ctx.recipe.mainWelds, approach: 0.15, dwell: 0.3 },
  tool: { kind: 'spotGun', states: ['open', 'squeeze', 'weld', 'open'] },
  effects: [{ at: 'dwell', fx: 'weldSpark' }],
  productChange: (p, i) => { p.welds.main[i] = rollWeld(p, i); },   // 점 i 완료 시
  done: 'cell.opDone' }

// 실행 인스턴스 (모델 상태 — plain data)
{ instId, opId, cellId, productId, jigId, robot: 'R03-1',
  t0, t1,                                  // 계획 시작·종료 시각 (시뮬레이션 초)
  steps: [{ k: 'approach', i: 0, t0, t1, from, to }, { k: 'dwell', i: 0, t0, t1 }, ...],
  speed: 1.0, suspendedAt: null, remaining: null, state: 'RUN' | 'SUSPENDED' | 'DONE' | 'ABORTED' }
```

### 4.2 실행 흐름

1. 셀 상태기계가 시작 조건(지그 착좌, 선행 Op 완료, 자원 비어 있음)을 확인하고 Operation Layer에 작업 시작을 요청합니다.
2. Operation Layer가 레시피(변종)로 **단계 타임라인을 전개**하고 `t0, t1`을 확정합니다. 시간 편차(확률)는 이때 한 번 뽑습니다.
3. 상태가 바뀌는 지점(용접점 i 완료, 비드 구간 완료 등)마다 커널 이벤트를 예약합니다. 이벤트가 처리될 때 `productChange`가 제품 상태를 바꿉니다.
4. 마지막 단계 종료 이벤트 → `cell.opDone` → 셀 상태기계가 다음 Op 또는 출하 요청으로 진행합니다.

### 4.3 3D 샘플링

```js
// view: 매 프레임
const t = kernel.now;
for (const inst of model.activeOps) {
  const s = findStep(inst, t);                     // t0 ≤ t < t1 인 단계
  const u = clamp((t - s.t0) / (s.t1 - s.t0));      // 단계 진행률
  const target = motion.sample(inst, s, u);         // TCP 목표 위치 + 툴 방향
  arm.setJoints(ik.solve(arm, target, prevJoints)); // 6자유도 수치 IK (이전 해를 초기값)
  tools.apply(inst, s, u); fx.apply(inst, s, u, t);
}
productView.draw(model.products);                   // 비드 길이·헴 각도·장착 부품 = 제품 상태에서 계산
```

- **IK**: 기존 `armIK`(2링크 + 베이스 회전, 툴 하향 고정)를 초기 추정에 쓰고, 감쇠 최소제곱(DLS) 반복 3~5회로 툴 축 방향까지 맞춥니다. 관절 한계(`ARM_JOINTS`)를 넘는 해는 경고를 기록합니다(도달 불가 검출). 계산 결과는 **표시용**이며 DES 시간에는 영향을 주지 않습니다.
- **연속 효과의 일관성**: 실러 비드 길이 = `seal.length`(이벤트로 갱신) + 현재 단계 진행률 × 구간 길이. 이렇게 하면 일시정지 중에도 비드가 노즐 끝과 정확히 맞습니다.
- **입자 효과**(스파크)만 화면 시간으로 움직이되, 생성 여부는 `t`가 통전 단계 안인지로 정합니다. 일시정지면 생성하지 않습니다.

## 5. 일시정지·배속·재시작·중단

| 상황 | 처리 | 화면 결과 |
|---|---|---|
| 일시정지 | `advanceTo` 호출 안 함 → `now` 고정 | 모든 자세·비드·AMR이 그 자리에 멈춤 (스파크 생성 중지) |
| 배속 변경 | 프레임당 진행량만 바뀜 | 같은 시각이면 같은 자세. 고배속에서는 중간 단계를 건너뛰어 보일 수 있으나 상태는 정확 |
| 재시작 | 모델을 초기 스냅샷(시드·설정)으로 재생성 | 처음과 완전히 같은 진행 |
| 셀 속도 오버라이드 (예: 75%) | 진행 중 인스턴스의 남은 단계를 `t1' = now + 남은 시간 / speed`로 다시 계산하고 이벤트를 재예약 | 자세가 연속적으로 이어지며 느려짐 |
| 고장·보호정지 (작업 중단) | 인스턴스 `SUSPENDED`, `remaining` 저장, 단계 이벤트 취소 | 로봇이 그 자세로 정지 |
| 재개 | `remaining`으로 단계를 `now`부터 다시 전개, 재예약 | 멈춘 자세에서 이어서 진행 |
| 작업 중단 후 폐기(ABORT) | 인스턴스 `ABORTED`, 제품에 미완료 단계 기록 | 로봇 홈 복귀 동작(별도 짧은 단계) |

## 6. 전체 화면과 셀 상세 화면

- 둘 다 같은 `model`·`kernel.now`를 읽습니다. 셀 상세는 카메라를 셀로 옮기고(OrbitControls target 보간), 같은 3D 객체를 그대로 보여 주며, 패널에 해당 셀의 Op 간트(계획 `t0~t1` vs 현재 `t`), 툴·지그·센서 상태를 표시합니다.
- 별도 씬을 만들지 않으므로 상태 불일치가 생길 수 없습니다. 성능을 위해 포커스 밖 셀은 IK 계산 빈도를 낮출 수 있습니다(포즈는 다음 프레임에 `t`로 다시 계산되므로 누적 오차 없음).

## 7. 검증 (`tests/sync.mjs`)

1. 같은 시드로 0 → 600초를 (a) 0.1초 간격, (b) 0.016초 간격, (c) 600초 한 번에 진행 → 세 경우의 이벤트 로그·KPI가 같아야 함.
2. 임의 시각 `t`에서 `motion.sample` 결과가 진행 경로와 무관하게 같아야 함 (일시정지 일관성).
3. 속도 오버라이드·중단·재개 후 Op 완료 시각 = 수식 기대값.
