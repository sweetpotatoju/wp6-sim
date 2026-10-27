# 01. 기존 프로젝트 코드 분석 보고서

분석 기준: `main` 브랜치 `3fd8abf` (2026-10-19). 줄 번호는 이 커밋 기준입니다.

## 1. 실행 방식·빌드 환경

| 항목 | 내용 | 근거 |
|---|---|---|
| 런타임 | 브라우저 ES 모듈, **번들러 없음**. `index.html`의 importmap이 `three`를 `./vendor/three/three.module.js`로 연결 | `index.html:8-10` |
| 서버 | `npm start` → `node server.mjs` → `server/app-server.mjs` (정적 파일 + Claude 프록시 + 영상·에피소드 저장 API), 포트 8765 | `server.mjs`, `server/app-server.mjs:295` |
| 공개 경로 | **화이트리스트 `['index.html', 'css/', 'js/', 'vendor/', 'assets/']`** — 다른 폴더는 서빙하지 않음 | `server/app-server.mjs:16` |
| 데스크톱 | Electron (`npm run app`), `electron/main.mjs`가 같은 서버를 띄우고 `/index.html` 로드 | `electron/main.mjs:109` |
| 웹 배포 | GitHub Pages, `main` 루트를 그대로 서비스 (`.nojekyll`) | `README.md:17-21` |
| 테스트 | `npm test` = `node tests/*.mjs` 27개를 순서대로 실행. 시뮬레이션을 **헤드리스(Node)** 로 돌려 검증 | `package.json`, `tests/integration.mjs:12-14` |
| 의존성 | 실행 의존성은 `@anthropic-ai/sdk`, `aedes`, `mqtt`뿐. three.js는 `vendor/`에 복사본 | `package.json` |
| 3D 자산 | `blender/build_assets.py`(Blender 5.x)로 생성한 `assets/blender/*.glb` 15개 | `blender/build_assets.py:1-3` |

## 2. 시뮬레이션 시간 진행 구조

**결론: 이벤트 큐 기반 DES가 아니라 고정 시간 간격(time-stepped) 시뮬레이션입니다.**

```js
// js/main.js:1091-1100 — 화면 프레임마다
let left = rdt * speed;                 // 화면 경과 시간 × 배속
while (left > 1e-6) {
  const h = Math.min(0.1, left);        // 최대 0.1초씩 쪼개서
  sim.step(h); agent.update(h);         // 시뮬레이션과 에이전트를 같은 dt로 진행
  left -= h;
}
view.update(rdt, running, speed);       // 3D는 그 뒤 상태를 읽어 그린다
```

- `Simulation.step(dt)`(`js/sim.js:872`)는 매 스텝 **적재장 → 셀(역순) → 투입** 순서로 갱신한 뒤 컨베이어/AMR, 정비 인력, 차량, 출하·입고, 드론, 5G, ERP, CCTV, 오케스트레이터, 에너지, KPI를 모두 갱신합니다.
- 셀을 역순(하류 → 상류)으로 갱신하는 것은 한 스텝 안에서 빈자리가 앞으로 전파되게 하려는 것으로, **경로가 비순환(DAG)이라는 가정**에 기대고 있습니다.
- 시드 RNG `mulberry32`(`js/sim.js:17`)로 결정론적입니다. 같은 시드·같은 dt 순서면 같은 결과가 나옵니다.
- 일시정지 = `sim.step`을 부르지 않음, 배속 = 한 프레임에 더 많은 스텝. 이벤트 시각은 최대 0.1초 오차를 가집니다.

## 3. 셀의 작업 시작·완료 처리 (`updateStation`, `js/sim.js:1082`)

1. 명령(비상정지·보호정지 등)·고장·정비 상태면 그 상태로 멈춤.
2. 부품 재고 0이면 `NOPARTS`.
3. 들어오는 연결(`st.ins`) 맨 앞에 도착한 물건을 받음 → `gateDecide()`로 제품 판별.
4. 사이클 시간 = `기준 사이클 × 모드 배율 × 속도 × VLA 배율 × (1 + 편차·정규분포)`.
5. 매 스텝 `progress += dt / cycleTime`. 이때 고장 확률(`hazard`) 판정.
6. `progress ≥ 1`이면 `completeCycle()`(`js/sim.js:1149`): 부품 재고 −1, 마모, 불량 확률 판정, 검사 셀이면 불량 검출, 제품에 `assembled / fastened / packed` 같은 **플래그만** 붙임.
7. 제품에 맞는 출구(`outFor`)에 빈자리가 있으면 내보내고, 없으면 `BLOCKED`.

**공정은 "시간 지연 + 확률 판정"이고, 셀 내부 작업 단계(집기 → 적재 → 클램프 → 용접점 1…n)는 모델링되어 있지 않습니다.**

## 4. 제품 상태와 셀 간 이동

- 제품(`item`)은 `{ id, product, defect, defectBy, carrier, sorted/assembled/... 플래그 }`인 토큰입니다.
- 셀 간 연결(`conveyors`)은 `lineEdges()`(`js/line.js:129`)가 만든 간선이며, 각 간선은 경로 좌표·속도·간격을 가진 1차원 대기열입니다(`{ item, s }`, `s` = 경로상 거리).
- 셀의 출구는 `st.outs[제품]`(제품별) 또는 `st.outs['*']`(공통)로만 갈라집니다. **검사 결과(OK/NG)로 갈라지는 출구는 없습니다.**
- 검사 불량은 `completeCycle`에서 제거되거나(컨베이어) `scrap` 표시 후 빈 AMR로 적재장까지 갑니다(`js/sim.js:1160-1172`). **재작업 후 재검사 루프는 존재하지 않습니다.**

## 5. 로봇 모델과 애니메이션 (`js/factory.js`)

### 5.1 관절 계층 — **있음**
| 로봇 | 구조 | 근거 |
|---|---|---|
| 6축 팔 (기본 도형) | `root → turret(J1, y회전) → shoulder(J2, x) → elbow(J3, x) → wrist(J4, x) → wrist2(J5, z) → flange(J6, y) → tip` | `makeArm`, `js/factory.js:150-176` |
| 6축 팔 (Blender) | 같은 계층에 `arm6.glb`의 관절별 마디 `Seg_Base … Seg_Flange`를 붙임. 각 마디 원점 = 관절 회전 중심 | `makeArmBlender`, `js/factory.js:133-149`, `blender/build_assets.py:387-391` |
| 관절 정의 | J1~J6 이름·단위·가동 범위 (`ARM_JOINTS`) — 텔레메트리 표시용, **동작 중 한계 검사는 하지 않음** | `js/factory.js:190-197` |
| 갠트리 | X(브리지)·Y(캐리지)·Z(승강) 계층 | `blender/build_assets.py:462-466` |
| AMMR·휴머노이드·사족보행 | 승강·머리·양팔 / 허리·어깨·팔꿈치·고관절·무릎 빈 객체 | `blender/build_assets.py:284-286, 432-434` |

### 5.2 동작 생성 — **단순**
| 방식 | 사용처 | 시간 기준 | 평가 |
|---|---|---|---|
| 사인파 흔들기 `anim(busy, t)` | 일반 셀 로봇 전부 | **화면 시계** (`this.time += rdt`, 일시정지 중에도 증가) | 작업물 위치와 무관. 일시정지 중에도 셀이 BUSY면 계속 움직임 |
| 키프레임 + IK 보간 `animVLA` | 피지컬AI 단계 VLA 셀 | 시뮬레이션 진행률 `st.progress` | 선반 위 → 집기 → 작업 위치 → 삽입 9개 키를 보간. 시뮬레이션과 동기화됨 |
| 역기구학 `armIK(s, x, y, z)` | VLA·팔레타이저 | — | **2링크 평면 + 베이스 회전, 툴은 항상 아래를 향함**(J4 = π − J2 − J3). J5·J6은 자유. 용접건처럼 툴 자세(방향)를 맞추는 6자유도 IK는 없음 |
| 설비 연출 | CNC 헤드 승강, 프레스 램, 스파크 | 진행률 `p` 일부 + 화면 시계 일부 | 진행률 기반은 동기화, 스파크 등은 화면 시계 |

**결론:** 관절 구조는 재사용할 수 있지만, 용접점 추종·실링 경로 추종·툴 자세 제어를 하려면 **6자유도 IK와 경로 기반 동작 생성 모듈을 새로 만들어야 합니다.**

## 6. 3D 객체 생성·씬 관리

- `FactoryView`(`js/factory.js:1439`) 하나가 건물·구역·셀·로봇·차량·인력·드론·트럭·CCTV·라벨·화면을 모두 만들고 매 프레임 갱신합니다(3,200줄).
- 셀 3D는 `BUILDERS[st.type](g, st, sim)`(`js/factory.js:1432`)로 유형별로 만들고, `placeRobots`(`js/factory.js:974`)가 로봇을 정해진 슬롯에 놓습니다.
- `setup(sim)`(`js/factory.js:2015`)이 시뮬레이션 상태를 받아 씬을 다시 구성하고, `update()`가 `sim`을 **읽기만** 해서 그립니다(렌더 → 시뮬레이션 쓰기 없음). 이 단방향 구조는 좋은 패턴입니다.
- 헬퍼(`mesh`, `box`, `cyl`, `makeArm`, `armIK`, `makeStackLight`, `makeSparks` 등)는 **모듈 내부 함수라 export되어 있지 않습니다.** 외부에서 import하려면 기존 파일에 `export`를 추가해야 합니다.
- Blender 자산 로더(`js/blender.js`)는 DOM 의존이 적고 `loadBlenderAssets(base, ext)`로 경로를 받을 수 있지만, **15개 GLB 전체(약 7.6MB)를 한 번에 로드**합니다.

## 7. AMR 이동·배차·도킹 구조

- 운반 AMR은 범용 이동체 `Mover`(`js/sim.js:196`)의 `'carrier'` 종류입니다. `Mover`는 `{ go, via } / { wait } / { until } / { do }` **단계 목록을 순서대로 실행**하는 구조로 재사용 가치가 큽니다.
- 배차: 투입 스테이션에 빈 AMR이 없으면 대기열에서 가장 가까운 AMR을 부르고, `amrStage`만큼 미리 불러 둡니다(`updateCarriers`, `js/sim.js:622`).
- 라인 위 AMR은 **독립 이동체가 아니라 대상물 위치에 붙어 다닙니다**(`syncLineCarriers`). 즉 셀 간 이동은 컨베이어 대기열 모델 위에 AMR 모양을 씌운 것입니다. 셀 도킹도 "셀 중앙에 정차"로 표현될 뿐 인계 동작은 없습니다.
- 경로: 통로 2개(`AISLE = { F: 9, B: -9 }`)와 좌우 세로 통로를 쓰는 고정 라우팅(`route`, `js/sim.js:168`), AMR 전용 차로 상수(`AMR_LANES`, `js/line.js:94`)가 모두 현재 건물 좌표에 하드코딩되어 있습니다.
- 배터리: AGV는 소모·충전 모델이 있으나, 운반 AMR의 셀 간 운반 구간은 위 구조 때문에 일반 경로 계획과 다릅니다.

## 8. OCS·Agent의 실제 역할

**"OCS"라는 이름의 모듈은 없습니다.** 가장 가까운 것은 다음 세 가지입니다.

| 모듈 | 실제 역할 | 근거 |
|---|---|---|
| `Orchestrator` (77줄) | 인시던트를 `현장 감지 → 셀 자체 조치 → 상위 보고 → 판단 → 명령 → 조치 → 완료` 스윔레인으로 **기록**. P1~P5 우선순위 | `js/orchestrator.js` |
| `CommandCenter` | 비상정지·보호정지·감속·사이클 정지·투입 정지·재보정·예방정비 명령을 **전송 → ACK → 실행 → 완료**로 처리. 안전 규칙(`availability()`)으로 거부 | `js/commands.js` |
| 지시 게이트 | 대화 지시를 **해석 → 대상 → 안전 → 실행 가능성 → 영향** 5단계로 검증 후 수행/거절 | `js/gate.js` |
| `FactoryAgent` | 관찰 → 판단 → 실행 규칙 루프: 예지정비, 품질 보정, 투입 속도 동기화, WIP 제어, 자재 배차, 충전, 절전. 쿨다운(`ready()`)으로 반복 방지 | `js/agent.js` |
| `HybridAgent` | 반사 계층 + 도메인 에이전트(정비·품질·흐름, 제안만) + 메인 조정자(충돌 판정 후 승인). 디지털트윈으로 단일/혼합형 비교 | `js/multiagent.js` |

에이전트는 **작업지시(Work Order) 개념 없이** 시뮬레이션 변수(`releaseInterval`, `speedMul` 등)를 직접 바꿉니다. 실행 전 검증은 대화 지시(`gate.js`)와 명령(`commands.js`)에만 있고, 자동 판단 경로는 검증을 거치지 않는 부분이 있습니다.

## 9. UI 상태 관리·이벤트 연결

- 전역 상태는 `js/main.js`의 모듈 변수(`sim`, `agent`, `view`, `modeKey`, `speed`, `running`, `currentLine` …)입니다. 상태 저장소나 이벤트 버스는 없습니다.
- 패널은 0.25~1.5초 주기로 `sim`을 읽어 HTML 문자열을 다시 그리고(`setHTML`), 클릭은 `data-*` 속성 위임으로 처리합니다.
- 라인 설정은 `localStorage`의 `jin3d.lines.v6` 키에 저장합니다(`js/main.js:133`).
- 시뮬레이션 → 3D는 `sim.emit()` 이벤트(예: `reject`)와 매 프레임 상태 읽기를 함께 씁니다.

## 10. 6셀 하드코딩 목록

| 위치 | 하드코딩 내용 |
|---|---|
| `js/line.js:59-112` | `ZONE_CELLS`(6셀 좌표·유형), `ZONE_ROUTES`(2제품 경로), `ZONE_MIXES`, `ZONE_AMR`(16대), `AMR_LANES`, `ZONE_RECIPES` |
| `js/line.js:39` | **`MAX_STATIONS = 8`** — 10셀 라인은 검증(`normalizeLine`)에서 오류 |
| `js/line.js:197-207` | Zone 레이아웃은 6셀 구성·순서·유형 고정 |
| `js/line.js:260-276` | 배치 좌표(x −26 ~ +29 직선, U자 두 줄)가 현재 건물 크기에 맞춰짐 |
| `js/sim.js:402-404` | `releasedBy / mixBase / fgBy = { doortrim, eaxle }` — 제품 2종 고정 |
| `js/sim.js:1018-1040` | 분류·포장 게이트 결정이 `sort / pack` 유형과 도어트림·e-axle에 고정 |
| `js/sim.js:127, 141-156` | 통로 `AISLE`, 위치 `LOC`, 충전소 좌표 |
| `js/sim.js:1160-1172` | 검사 불량 = 폐기(재작업 없음) |
| `js/sim.js:872-` | 생성자·`step()`이 입고·출하·드론·CCTV·5G·ERP·VLA·AIOS·보안·관제를 항상 함께 구동 |
| `js/factory.js` | `zone`/`ZONE_*`/`doortrim`/`eaxle` 참조 76곳, 건물·구역·물류존 좌표 |
| `js/main.js` | 같은 참조 24곳, 라인 슬롯 `zone / custom` |

**평가:** 6셀 구조가 데이터(`line.js`)에만 있는 것이 아니라 엔진(`sim.js`)과 뷰(`factory.js`)의 분기 로직에 퍼져 있습니다. 10셀 + 재작업 루프 + 메인지그 물류를 기존 엔진에 넣으려면 엔진 핵심(라우팅, 셀 갱신 순서, 검사 처리, AMR 모델)을 바꿔야 하고, 이는 기존 27개 테스트와 기능에 영향을 줍니다.

## 11. 신규 폴더에서 재사용하는 방식 — 검토 결과

| 방식 | 가능 여부 | 비고 |
|---|---|---|
| A. 기존 `Simulation`을 그대로 import해 10셀로 구성 | **불가** | `MAX_STATIONS = 8`, 재작업 루프 없음, 13개 하위 시스템 동반 |
| B. 기존 `Simulation`을 감싸는 WP6 어댑터 | **비권장** | 어댑터가 라우팅·검사·AMR을 대신해야 해서 사실상 재구현. 내부 필드에 의존해 기존 코드 변경 시 쉽게 깨짐 |
| C. 순수 모듈만 import + 패턴 재사용 + WP6 전용 커널 신규 | **권장** | 기존 코드 수정 0줄. 규약(시드 RNG, `step(dt)`, 헤드리스, 상태 이름)을 맞춰 익숙한 구조 유지 |
| D. 기존 파일에 `export`만 추가해 헬퍼 공유 | 선택 | 동작 변화는 없으나 기존 파일을 수정함 → [10번 문서 Q4](10_open-questions.md) |

자세한 분류는 [02. 재사용 가능 모듈 목록](02_reusable-modules.md)에 있습니다.
