# 02. 재사용 가능한 모듈 목록

분류 기준:
- **I (Import)** — 기존 파일을 수정하지 않고 신규 코드에서 그대로 import/로드합니다.
- **C (Copy)** — export되지 않았거나 부수 의존이 커서 import할 수 없는 작은 코드를 출처를 밝혀 복사합니다. 복사본 첫 줄에 `// 출처: js/factory.js:133-176 (3fd8abf)`처럼 남깁니다.
- **P (Pattern)** — 코드를 가져오지 않고 설계 패턴만 따릅니다.
- **X (재사용 안 함)** — 이유를 함께 적습니다.

## 1. 렌더링·자산

| 대상 | 분류 | 사용 방법 | 비고 |
|---|---|---|---|
| `vendor/three/three.module.js`, `addons/*` (OrbitControls, CSS2DRenderer, GLTFLoader, EffectComposer·UnrealBloomPass·OutputPass, RoomEnvironment) | I | WP6 `index.html` importmap에서 `../vendor/three/...`로 연결 | 같은 three.js 버전 공유 |
| `assets/blender/arm6.glb` | I | 6축 팔 관절별 마디(`Seg_*`) | 용접·실링·해밍·장착 로봇 공용 |
| `assets/blender/amr.glb` | I | 운반 AMR 차체 | 메인지그 리프트는 WP6에서 추가 |
| `assets/blender/gantry.glb` | I | C01 키팅 갠트리(선택), C09 출하 | 부품별 분리 내보내기라 길이 조절 가능 |
| `assets/blender/primitives.glb` | I (선택) | 기본 도형 다듬기(`blenderize`) | 2.2MB. 성능 확인 후 결정 |
| `assets/blender/parts.glb`, `maint.glb` | I (선택) | 볼트·공구 등 소품 | 필요한 노드만 사용 |
| `js/blender.js` `cloneAsset`, `blenderize`, `primKey` | C | WP6 전용 로더로 복사. 필요한 GLB만 로드하도록 목록을 바꿈 | 원본은 15개 GLB 전체를 로드함 |
| `makeArm` / `makeArmBlender` 관절 계층 (`js/factory.js:133-176`) | C | `wp6-fms/js/view/kit/arm.js` | 관절 정의 `ARM_JOINTS`도 함께. 가동 범위 검사 추가 |
| `armIK` (`js/factory.js:179-186`) | C → 확장 | 2링크 해석해를 초기값으로 쓰고, 툴 자세까지 맞추는 수치 IK를 추가 | 신규 IK는 [06번 문서 4.3](06_des-3d-sync.md) |
| `makeStackLight`, `makeSparks`/`stepSparks` (`js/factory.js:108-130, 199-226`) | C | 셀 상태등, 용접 스파크 | 스파크는 시뮬레이션 시간 기준으로 바꿈 |
| 재질·조명·바닥 텍스처·블룸 설정 (`js/main.js` 렌더러 초기화, `js/factory.js` `MAT`) | C | 기존 화면과 같은 질감 | 값만 복사 |
| `FactoryView` | X | — | 3,200줄, 기존 `Simulation`·건물·6셀에 결합 |
| `RobotTelemetry`, `robotcam.js` | X (1차) | — | 기존 로봇 구조 전제. WP6 2차 이후 검토 |

## 2. 시뮬레이션·기하

| 대상 | 분류 | 사용 방법 | 비고 |
|---|---|---|---|
| `js/line.js` `pathLength`, `pointAt`, `toWorld` | I | 경로 길이·보간·셀 로컬 → 월드 변환 | `line.js`는 import가 없는 순수 모듈 |
| `js/sim.js` `mulberry32` | C (6줄) | 시드 RNG | `sim.js`를 import하면 13개 모듈이 함께 로드되므로 복사 |
| `Mover`의 단계 목록 실행 구조 (`go / wait / until / do`) | P | WP6 AMR 작업 계획 표현 | 경로 계산(`route`)은 기존 건물 좌표 전용이라 재사용 안 함 |
| 셀 상태 이름 `ST_LABEL` (BUSY, STARVED, BLOCKED, DOWN, MAINT, ESTOP, PSTOP, CSTOP …) | P | WP6 셀 상태기계 상태명 | 화면 표시 일관성 |
| 고정 간격 `step(dt)` 루프 | P (확장) | WP6 커널도 `step(dt)`를 제공하되, 내부는 이벤트 큐로 처리 | [06번 문서](06_des-3d-sync.md) |
| 헤드리스 테스트 방식 (`tests/integration.mjs`) | P | `node wp6-fms/tests/*.mjs` | 같은 `check(name, ok)` 형식 |
| `Simulation`, `updateStation`, `lineEdges`, `buildStationDefs`, `normalizeLine` | X | — | 6셀·DAG·2제품 전제, `MAX_STATIONS = 8` |
| `ZONE_*` 상수 | X | — | WP6 데이터와 섞지 않음(요구사항 8) |

## 3. 운영 계층 (OCS·Agent)

| 대상 | 분류 | 사용 방법 | 비고 |
|---|---|---|---|
| `CommandCenter` 명령 수명주기 (전송 → ACK → 실행 → 완료/거부), `availability()` 안전 규칙 | P | WP6 OCS 명령 처리 | 기존 클래스는 `sim.cmd`, 기존 셀 상태에 결합 |
| 지시 게이트 5단계 (해석 → 대상 → 안전 → 실행 가능성 → 영향) | P | WP6 OCS 실행 조건 검증 게이트. **자동 모드 Agent 제안도 같은 게이트 통과** | |
| `Orchestrator` 인시던트 스윔레인·우선순위 P1~P5 | P (또는 C) | WP6 이벤트 타임라인·인시던트 기록 | 77줄, `sim.time/mode/aios`만 참조 → 복사해 단순화 가능 |
| `FactoryAgent` 관찰 → 판단 → 실행 + 쿨다운 | P | WP6 규칙 기반 Agent | 판단 기록 형식(`obs / dec / act`) 유지 |
| `HybridAgent` 제안 → 조정자 승인 구조 | P | WP6 Agent → OCS 제안 구조 | 조정자 역할을 OCS 게이트가 맡음 |
| `impact.js` 트윈 비교 (같은 시드로 현재안/후보안 헤드리스 실행) | P | 시나리오 결과 비교 | |

## 4. UI·서버

| 대상 | 분류 | 사용 방법 | 비고 |
|---|---|---|---|
| `css/style.css` 색·패널 스타일 | C (일부) | WP6 전용 `wp6.css`로 필요한 토큰만 | 전체 import 시 클래스 충돌 위험 |
| 스크롤·펼침 유지 갱신(`setHTML`) | P | 실시간 패널 | |
| `server/app-server.mjs` | X | — | 공개 경로 화이트리스트에 `wp6-fms/` 없음. WP6 전용 정적 서버를 둠 |
| Claude 연동 (`server/llm-agent.mjs`, `js/llm.js`) | X (1차) | — | 초기 Agent는 규칙 기반 |
| AAS·MQTT·ERP·5G·CCTV·드론 | X (1차) | — | WP6 범위 밖. 필요 시 2차 이후 별도 어댑터 |

## 5. 요약

- **Import 6종**: three.js(+addons), GLB 3~6개, `line.js` 기하 함수 3개.
- **Copy 약 300줄**: 6축 팔 계층·IK, 상태등, 스파크, RNG, 로더 일부, 스타일 토큰. 모두 출처 주석.
- **Pattern 9종**: 단계 목록 이동체, 상태 이름, `step(dt)`, 헤드리스 테스트, 명령 수명주기, 5단계 게이트, 인시던트 스윔레인, 관찰-판단-실행 Agent, 트윈 비교.
- **기존 파일 수정 0줄.** 기존 파일에 `export`를 추가해 Copy를 Import로 바꾸는 선택지는 [10번 문서 Q4](10_open-questions.md)에 있습니다.
