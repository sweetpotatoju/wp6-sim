# 03. 신규 WP6 폴더 구조

## 1. 트리

```
wp6-fms/
├─ index.html                 # WP6 진입점. importmap → ../vendor/three/
├─ server.mjs                 # WP6 전용 정적 서버 (Node 내장 모듈만, 포트 8766)
├─ README.md                  # 실행 방법·범위·구현 수준 표기
├─ css/
│  └─ wp6.css
├─ js/
│  ├─ main.js                 # 부트스트랩: 커널·모델·뷰·UI 생성, 프레임 루프
│  ├─ config/                 # ★ WP6 데이터 — 기존 ZONE_* 와 완전 분리
│  │  ├─ layout.js            # 건물 크기, 셀 좌표, AMR 경로망(노드·간선), 도킹점
│  │  ├─ cells.js             # C01~C10 설비·로봇·툴·지그 위치 정의
│  │  ├─ products.js          # 제품 변종 · 레시피(용접점·실링 경로·해밍 구간·장착 부품)
│  │  ├─ operations.js        # 셀별 작업 시퀀스 템플릿 (Operation ID·단계·시간)
│  │  ├─ policies.js          # 재작업·검사·배차·충전·인계 정책 값
│  │  └─ scenarios.js         # 시연 시나리오 정의
│  ├─ des/                    # 렌더링 무관 · 헤드리스 실행 가능
│  │  ├─ kernel.js            # 이벤트 큐(힙)·시계·시드 RNG·예약/취소/재예약
│  │  ├─ model.js             # WP6 시뮬레이션 모델: 셀·제품·지그·AMR·버퍼 상태 (plain data)
│  │  ├─ cell.js              # 셀 상태기계 (IDLE·WAIT_AMR·LOADING·BUSY·UNLOADING·BLOCKED·DOWN·MAINT·HOLD)
│  │  ├─ routing.js           # 기본 경로, 검사 OK/NG 분기, 재작업 루프, 폐기
│  │  ├─ defects.js           # 결함 생성·검출·재작업 가능 판정 (확률 모델)
│  │  └─ kpi.js               # 생산량·UPH·가동률·OEE·WIP·재작업률·AMR 이용률
│  ├─ ops/                    # Cell Operation Layer
│  │  ├─ operation-layer.js   # 작업 인스턴스 생성·단계 타임라인·완료 이벤트
│  │  └─ motion.js            # 단계별 동작 정의 → 시각 t의 목표점·툴 상태 계산
│  ├─ amr/
│  │  ├─ fleet.js             # AMR 자원: 상태기계·배차·도킹·인계·충전
│  │  └─ traffic.js           # 경로망 최단 경로 + 구간 예약 (충돌·교착 방지)
│  ├─ ocs/
│  │  ├─ ocs.js               # 생산계획 → 작업지시(WO) → 공정지시·운반지시, 실행 상태
│  │  └─ gate.js              # 실행 조건 검증 (해석→대상→안전→실행 가능성→영향)
│  ├─ agent/
│  │  ├─ agent.js             # 규칙 기반: 감지 → 분석 → 대안 생성 → OCS 제안
│  │  ├─ rules.js             # 탐지 규칙 (설비 이상·NG 급증·AMR 이상·병목·재작업 포화)
│  │  └─ twin.js              # 대안 비교: 같은 시드로 헤드리스 전방 실행
│  ├─ view/
│  │  ├─ scene.js             # renderer·카메라·OrbitControls·블룸·라벨, 셀 포커스 이동
│  │  ├─ assets.js            # 필요한 GLB만 로드 (../assets/blender/ + wp6-fms/assets/)
│  │  ├─ kit/
│  │  │  ├─ arm.js            # 6축 관절 계층(출처: js/factory.js) + 가동 범위
│  │  │  ├─ ik.js             # 6자유도 수치 IK (위치 + 툴 방향)
│  │  │  ├─ tools.js          # 엔드이펙터: 진공 그리퍼·용접건·실링 노즐·해밍 롤러·체결 툴·비전
│  │  │  └─ fx.js             # 스파크·실링 비드·상태등·스캔 빔
│  │  ├─ cells/
│  │  │  ├─ c01-kitting.js … c10-amr-depot.js   # 셀별 3D 빌더 + 시각 t 샘플러
│  │  ├─ amr-view.js
│  │  ├─ product-view.js      # 패널·부품·비드·헴 상태를 제품 상태에서 그림
│  │  └─ jig-view.js          # 메인지그·클램프·로케이터 핀
│  └─ ui/
│     ├─ panels.js            # OCS·Agent·AMR·KPI·타임라인·시나리오 패널
│     └─ cell-detail.js       # 셀 상세: 작업 단계 간트, 툴·지그 상태, 센서
├─ assets/                    # WP6 전용 GLB (생성물)
├─ blender/
│  └─ build_wp6_assets.py     # WP6 전용 Blender 스크립트 (기존 스크립트 미수정)
├─ tests/                     # node wp6-fms/tests/xxx.mjs
│  ├─ kernel.mjs              # 이벤트 순서·결정론
│  ├─ routing.mjs             # OK/NG/재작업 한도/폐기
│  ├─ amr.mjs                 # 배차·도킹·충전·교착 없음
│  ├─ ocs.mjs                 # 게이트 거절·자동 모드 검증
│  └─ sync.mjs                # 일시정지·배속·재시작 시 상태 = f(시간)
├─ data/                      # 런타임 저장 (gitignore)
└─ docs/                      # 이 문서들
```

## 2. 실행 방법 (예정)

```bash
node wp6-fms/server.mjs           # → http://localhost:8766/wp6-fms/
node wp6-fms/tests/run-all.mjs    # 헤드리스 테스트
```

- WP6 서버는 저장소 루트를 기준으로 **`wp6-fms/`, `vendor/three/`, `assets/blender/`(읽기), `js/line.js`** 만 공개합니다.
- GitHub Pages에서는 `https://<배포 주소>/wp6-fms/`로 바로 열립니다(상대 경로만 사용).
- 루트 `package.json`의 `scripts`는 바꾸지 않습니다. 원하면 나중에 `"wp6": "node wp6-fms/server.mjs"` 한 줄 추가를 검토합니다([10번 문서 Q4](10_open-questions.md)).

## 3. 데이터 분리 규칙 (요구사항 8)

| 항목 | 기존 | WP6 |
|---|---|---|
| 라인·셀 정의 | `js/line.js` `ZONE_*`, `DEFAULT_LINE` | `wp6-fms/js/config/*` |
| 브라우저 저장소 키 | `jin3d.*` | `wp6.*` 접두사만 사용 |
| 서버 저장 경로 | `data/` | `wp6-fms/data/` |
| 셀·설비 ID | `SORT`, `DT_ASSY` …, 설비 UID | `C01`~`C10`, `WP6-` 접두사 UID |
| 3D 자산 | `assets/blender/` (읽기 전용으로 참조만) | 새 모델은 `wp6-fms/assets/`에만 생성 |
| 테스트 | `tests/` (`npm test`) | `wp6-fms/tests/` (`npm test`에 포함하지 않음) |

## 4. 기존 프로젝트에 미치는 영향

- 기존 파일 수정: **없음**.
- `npm test`, `npm start`, Electron 앱 동작: **영향 없음**(WP6는 별도 서버·별도 테스트).
- 주의: Electron 패키징(`npm run package`)의 `--ignore` 목록에 `wp6-fms`가 없어 맥 앱에 폴더가 **함께 포함됩니다**. 실행에는 영향이 없지만 용량이 늘어납니다. 제외하려면 `package.json` 수정이 필요합니다([10번 문서 Q4](10_open-questions.md)).
