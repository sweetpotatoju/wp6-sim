# 04. 기존 코드와 신규 코드의 의존성 설계

## 1. 의존 방향

```
              ┌────────────────────── 기존 jin-3d (수정 없음) ──────────────────────┐
              │  vendor/three/*      assets/blender/{arm6,amr,gantry,...}.glb      │
              │  js/line.js (pathLength · pointAt · toWorld)                        │
              └───────▲───────────────────────▲───────────────────────▲────────────┘
                      │ import                │ GLTF 로드              │ import
┌─────────────────────┼───────────────────────┼───────────────────────┼─────────────┐
│ wp6-fms             │                       │                       │             │
│   view/*  ──────────┘          view/assets.js ┘              des/* (기하만) ┘        │
│     ▲ 읽기 전용                                                                    │
│     │                                                                              │
│   ops/operation-layer  ◀── 일정·완료 이벤트 ──▶  des/kernel · des/model            │
│     ▲                                              ▲        ▲                      │
│     │                                              │        │                      │
│   ui/*  ── 명령 ──▶  ocs/ocs + ocs/gate ── 실행 ──┘   amr/fleet                    │
│                          ▲                                                         │
│                          └── 제안 ── agent/* ◀── 관찰(읽기) ── des/model           │
└────────────────────────────────────────────────────────────────────────────────────┘
```

## 2. 규칙

| # | 규칙 | 이유 |
|---|---|---|
| R1 | 기존 → WP6 방향 의존 금지. 기존 파일은 `wp6-fms`를 모릅니다 | 기존 기능 무손상 |
| R2 | WP6 → 기존 import는 **목록에 있는 순수 모듈만**: `vendor/three/*`, `js/line.js`. `js/sim.js`, `js/factory.js`, `js/main.js` 등은 import 금지 | 부수 효과·결합 차단. `sim.js` import는 13개 모듈을 함께 로드함 |
| R3 | 기존 GLB는 **읽기만**. 같은 이름으로 덮어쓰지 않고, WP6 모델은 `wp6-fms/assets/`에 생성 | 기존 화면 보호 |
| R4 | `des/`, `ops/`, `amr/`, `ocs/`, `agent/`는 DOM·three.js를 import하지 않음 | Node 헤드리스 테스트·트윈 비교 |
| R5 | `view/`는 모델을 **읽기만** 합니다. 상태 변경은 OCS 명령으로만 | 전체 화면과 셀 상세가 같은 상태 공유(요구사항 9) |
| R6 | 모든 상태 변경 경로(수동 UI, Agent 자동 제안, 시나리오 주입)는 `ocs/gate`를 통과 | 자동 모드 검증(요구사항 8) |
| R7 | 모델 상태는 직렬화 가능한 plain data (클래스 인스턴스·함수 참조 금지, ID로 참조) | 스냅샷 복제 → 트윈 전방 실행, 재시작, 저장 |
| R8 | 시드·설정이 같으면 결과가 같아야 함 (`Math.random` 금지, 커널 RNG만) | 재현·비교·테스트 |

## 3. 기존 파일 경로 참조

WP6 브라우저 코드는 상대 경로로 기존 파일을 참조합니다.

```html
<!-- wp6-fms/index.html -->
<script type="importmap">
  { "imports": { "three": "../vendor/three/three.module.js", "three/addons/": "../vendor/three/addons/" } }
</script>
```

```js
// wp6-fms/js/des/geom.js
export { pathLength, pointAt, toWorld } from '../../../js/line.js';
```

`js/line.js`가 바뀌어 이 세 함수의 시그니처가 달라질 위험에 대비해 `tests/geom.mjs`에서 값 검증을 합니다. 실패하면 복사본으로 바꿉니다.

## 4. 서버·배포 영향

| 환경 | 방식 | 기존 파일 수정 |
|---|---|---|
| 로컬 브라우저 | `node wp6-fms/server.mjs` (포트 8766, 저장소 루트 기준 화이트리스트 서빙) | 없음 |
| 대안 | 기존 `server/app-server.mjs`의 `PUBLIC`에 `'wp6-fms/'` 추가 → 8765 한 서버로 둘 다 | 1줄 |
| GitHub Pages | 자동 배포 (`/wp6-fms/`) | 없음 |
| Electron | 1차 범위 밖. 필요하면 WP6 전용 창 또는 메뉴 추가 | 필요 시 결정 |

## 5. 기존 코드 변경 시 영향 감지

- WP6 테스트에 `tests/compat.mjs`를 두어 import하는 기존 함수와 로드하는 GLB 노드 이름(`Seg_Base … Seg_Flange`, AMR `LED` 재질 등)이 있는지 확인합니다.
- 기존 쪽은 WP6를 모르므로 기존 `npm test`에는 영향이 없습니다.
