# 01. 기존 코드 분석 및 재사용 설계

표기: **[확정]** v2 지시서 요구 · **[이미지]** 구성도 근거(00번 문서) · **[가정]** 시연용 가정 · **[검증]** 향후 검증

분석 기준 커밋: `3fd8abf`. 상세 분석 원문은 [archive-v1/01_existing-code-analysis.md](archive-v1/01_existing-code-analysis.md)에 있습니다.

## 1. 확정 요구사항
- 기존 프로젝트 파일 수정 0줄. `wp6-fms/`에서만 개발 [확정]
- 기존 GLB·공통 자산은 읽기 전용으로 재사용, 기존 Blender 스크립트 미수정 [확정]
- WP6 전용 서버, 기본 포트 8766, 환경변수로 변경 [확정]
- 기존 6셀·도어트림·e-axle 규칙을 신규 커널에 복사하지 않음 [확정]
- 계산과 렌더링 분리, 같은 시드·같은 입력이면 같은 결과 [확정]

## 2. 기존 코드 분석 요약

| 항목 | 기존 구현 | WP6 판단 |
|---|---|---|
| 시간 진행 | 화면 프레임마다 최대 0.1초씩 `sim.step(h)` (고정 간격), `js/main.js:1091-1100` | 이벤트 큐 커널 신규. `step(dt)` 인터페이스만 맞춤 |
| 셀 상한 | `MAX_STATIONS = 8` (`js/line.js:39`) | 사용 안 함 |
| 제품·경로 | 도어트림·e-axle 2종, 비순환 경로, `js/line.js:59-112`, `js/sim.js:402-404` | 데이터 기반 제품·레시피 신규 |
| 검사 NG | 폐기 처리, 재작업 루프 없음 (`js/sim.js:1160-1172`) | C07 → C08 → C07 루프 신규 |
| 6축 로봇 | 관절 계층 `turret(J1·y) → shoulder(J2·x) → elbow(J3·x) → wrist(J4·x) → wrist2(J5·z) → flange(J6·y) → tip`, `js/factory.js:133-176` | 계층 사양을 따라 WP6에서 재구성, `arm6.glb` 마디 재사용 |
| 로봇 동작 | 사인파(화면 시계) / 키프레임 + 2링크 IK(툴 하향 고정), `js/factory.js:179-186, 2857-2885` | 작업 단계 기반 TCP 경로 + 6자유도 IK 신규 |
| 애니메이션 시계 | 일반 로봇은 화면 시계 → 일시정지 중에도 움직임 | 모든 동작을 시뮬레이션 시각의 함수로 |
| OCS | 없음. 비슷한 것: `Orchestrator`(인시던트 기록), `CommandCenter`(명령 ACK), `gate.js`(5단계 검증) | 신규 OCS. 명령 수명주기·5단계 검증 패턴만 참고 |
| 서버 | 공개 경로 화이트리스트 `index.html, css/, js/, vendor/, assets/` (`server/app-server.mjs:16`) | WP6 전용 서버 |
| 모듈 시스템 | 번들러 없는 브라우저 ES 모듈 + importmap, Node 헤드리스 테스트 | 같은 방식 |

### 2.1 v1 분석 정정
v1에서는 기존 6축 팔의 손목이 표준 구면 손목과 달라 수치 IK가 필요하다고 적었습니다. 다시 확인하니 **J4(x)·J5(z)·J6(y) 세 축이 한 점(손목 중심)에서 서로 직교**하므로 **구면 손목**입니다. 따라서 **해석적 6자유도 IK**(손목 중심 위치 → J1~J3, 자세 → J4~J6)를 쓸 수 있습니다([04번 문서 4절](04_cell-operation-robot-motion.md)).

## 3. 재사용 설계

| 대상 | 방식 | 내용 | 근거 |
|---|---|---|---|
| `vendor/three/` (three.js + OrbitControls·CSS2DRenderer·GLTFLoader·EffectComposer·UnrealBloomPass·OutputPass·RoomEnvironment) | **읽기 전용 참조** | WP6 `index.html` importmap `"three": "../vendor/three/three.module.js"` | [확정] |
| `assets/blender/arm6.glb` | 읽기 전용 로드 | 6축 로봇 마디 `Seg_Base … Seg_Flange` (각 마디 원점 = 관절 중심) | [확정] |
| `assets/blender/amr.glb` | 읽기 전용 로드 | AMR 차체, 재질 `LED` | [확정] |
| `assets/blender/gantry.glb` | 읽기 전용 로드 (선택) | C07 측정 프레임·C09 출하 보조에 쓸 수 있음 | [가정] |
| `assets/blender/primitives.glb`, `parts.glb` | 읽기 전용 로드 (선택) | 볼트·소품, 기본 도형 다듬기 | [가정] |
| 관절 치수·가동 범위 (`js/factory.js:133-197`의 수치: 베이스 0.4 · 어깨 0.42 · 상완 1.1 · 전완 0.9 · 플랜지 0.13 · 툴 0.17 m, J1~J6 범위) | **사양 참조 후 WP6에서 재작성** | 코드 복사 없이 수치만 `config/robots.js`에 기록 (출처 주석) | [확정] "무분별 복사 금지" |
| `mulberry32` 시드 RNG | 공개 알고리즘을 WP6에서 직접 작성 | 목적별 난수 흐름 분리([03번 문서](03_event-kernel.md)) | — |
| 경로 보간(`pathLength`, `pointAt`) | WP6에서 직접 작성 (수 줄) | `js/line.js` import 안 함 → WP6 서버가 `js/`를 공개할 필요 없음 | — |
| 명령 수명주기(전송 → ACK → 실행 → 완료/거부), 5단계 실행 검증, 인시던트 스윔레인, 관찰-판단-실행 Agent, 트윈 비교 | 패턴만 참고 | 코드 import·복사 없음 | — |
| `Simulation`, `FactoryView`, `main.js`, `line.js` 라인 규칙, `ZONE_*` | **재사용 안 함** | 6셀·2제품·비순환·건물 좌표 결합 | [확정] |

> v1에서 계획했던 "헬퍼 약 300줄 복사"는 v2 원칙("무분별하게 복사하지 마세요")에 맞춰 **수치·사양 참조 + WP6 재작성**으로 바꿨습니다.

## 4. 폴더 구성 (지시서 13절 모듈명 기준)

```
wp6-fms/
├─ index.html                 # 진입점 (importmap → ../vendor/three/)
├─ server.mjs                 # WP6 전용 정적 서버 (Node 내장 모듈만, PORT = env WP6_PORT ?? 8766)
├─ app/        main.js · loop.js · store.js        # 부트스트랩, 프레임 루프, 화면 상태(선택 셀·카메라 모드)
├─ kernel/     events.js · clock.js · rng.js · model.js · routing.js · faults.js · kpi.js · snapshot.js
├─ config/     layout.js · products.js · recipes.js · jigs.js · robots.js · policies.js
├─ cells/      c01-kitting.js … c10-depot.js · cell-machine.js   # 셀 상태기계 + 셀별 작업 시퀀스 (DOM 없음)
├─ equipment/  kinematics.js · ik.js · tools.js · fixtures.js     # 로봇 기구학·IK·툴·클램프 논리 (DOM 없음)
├─ logistics/  fleet.js · traffic.js · charging.js · jig-swap.js # AMR·메인지그·변형지그 물류 (DOM 없음)
├─ operations/ operation-layer.js · motion-plan.js                # Cell Operation Layer (DOM 없음)
├─ ocs/        ocs.js · gate.js · commands.js                     # ★ 지시서 목록 외 추가 — OCS를 독립 모듈로
├─ agent/      agent.js · rules.js · twin.js                      # ★ 지시서 목록 외 추가 — Operation Agent
├─ visualization/ scene.js · camera.js · assets.js · robot-view.js · amr-view.js · jig-view.js · product-view.js · fx.js · cells/*.js
├─ ui/         overview.js · cell-detail.js · dashboard.js · scenario.js · timeline.js · wp6.css
├─ scenarios/  normal.js · recipe-change.js · amr-delay.js · equipment-fault.js · ng-rework.js
├─ data/       (런타임 로그·내보내기, .gitignore)
├─ assets/     WP6 전용 GLB · blender-src/build_wp6_assets.py (WP6 전용 Blender 스크립트)
├─ references/ wp6_10cell_process_layout.png
├─ tests/      run.mjs · *.mjs (헤드리스)
└─ docs/
```

- `ocs/`, `agent/`는 지시서 13절 목록에 없지만, OCS와 Agent의 책임 분리(11절)를 폴더 경계로 지키려고 추가했습니다. `operations/` 아래에 두는 것도 가능합니다([10번 문서](10_changes-open-items.md) Q12).
- **DOM·three.js 금지 폴더**: `kernel, config, cells, equipment, logistics, operations, ocs, agent, scenarios` → Node에서 그대로 실행됩니다.

## 5. 의존 규칙

| # | 규칙 |
|---|---|
| D1 | 기존 → WP6 의존 없음 (기존 파일은 WP6를 모름) |
| D2 | WP6 → 기존은 `vendor/three/*`(import)와 `assets/blender/*.glb`(로드)만. `js/*` import 없음 |
| D3 | `visualization/`, `ui/`는 모델을 **읽기만** 함. 상태 변경은 `ocs/`를 거친 명령으로만 |
| D4 | 수동 UI·Agent·시나리오의 모든 운영 변경이 `ocs/gate.js`를 통과 |
| D5 | 모델 상태와 이벤트 큐는 직렬화 가능한 plain data (함수·클래스 인스턴스 참조 금지) |
| D6 | `Math.random`, `Date.now` 사용 금지 (커널 RNG·시계만) |

## 6. 서버·데이터 분리

| 항목 | 기존 | WP6 |
|---|---|---|
| 서버 | `server.mjs` → 8765 | `wp6-fms/server.mjs` → `WP6_PORT` 또는 8766 |
| 공개 경로 | 기존 화이트리스트 | `/wp6-fms/**`, `/vendor/three/**`, `/assets/blender/{arm6,amr,gantry,parts,primitives}.glb` (GET만) |
| 저장소 키 | `jin3d.*` | `wp6.*` |
| 런타임 저장 | `data/` | `wp6-fms/data/` |
| ID | `SORT`, `DT_ASSY` … | `C01`~`C10`, `R03-1`, `AMR-07`, `MJ-07`, `FX-HOOD-2`, `WO-0001` |
| 테스트 | `npm test` | `node wp6-fms/tests/run.mjs` (`npm test`에 넣지 않음) |

## 7. 향후 검증사항
- [검증] P1 완료 시 `git status`에 `wp6-fms/` 외 변경이 없는지, 기존 `npm test`·`npm start` 정상 여부
- [검증] `arm6.glb` 노드 이름·원점이 기존 문서와 같은지 (`tests/compat.mjs`)
- [검증] GitHub Pages에서 `/wp6-fms/`가 상대 경로로 열리는지
- [검증] Electron 패키징에 `wp6-fms/`가 포함되는 문제(실행 영향 없음, 용량 증가) — 제외하려면 `package.json` 수정이 필요해 현 원칙상 보류
