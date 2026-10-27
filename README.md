# WP6 유연생산 10-Cell 3D 시뮬레이터

jin-3d 프로젝트에서 독립시킨 WP6 시뮬레이터입니다. 본문 설명·설계 문서는 [wp6-fms/README.md](wp6-fms/README.md) · [wp6-fms/docs/](wp6-fms/docs/README.md).

## 실행
```bash
npm start                 # = node wp6-fms/server.mjs → http://127.0.0.1:8766/wp6-fms/  (포트: WP6_PORT=9000 npm start)
                          # 시연 모드(자동 투어): http://127.0.0.1:8766/wp6-fms/?tour=1
npm test                  # = node wp6-fms/tests/run.mjs (전체 테스트)
```
Node.js 18 이상. VS Code에서는 실행 및 디버그(F5) → "WP6 서버 (8766)".

## 폴더
| 폴더 | 내용 |
|---|---|
| `wp6-fms/` | 시뮬레이터 (커널·물류·셀·OCS·Agent·3D·UI·테스트·문서·Blender 스크립트) |
| `vendor/three/` | three.js r186 (원본 프로젝트에서 복사, 읽기 전용 · MIT 라이선스 `vendor/three/LICENSE`). 쓰지 않는 `addons/postprocessing`·`addons/shaders`는 저장소에서 제외 · 줄바꿈 변환 금지(`.gitattributes`) |
| `assets/blender/` | 원본 프로젝트의 로봇·AMR 등 GLB 5개 (읽기 전용) |
| `wp6-standalone.json` | 복사 출처(원본 커밋)와 공유 파일 체크섬 — `guard` 테스트가 변경 여부 확인 |

공유 파일을 바꿔야 하면 체크섬 목록도 함께 갱신하세요. 원본에서 다시 가져오기: 원본 폴더에서 `node wp6-fms/tools/export-standalone.mjs <이 폴더> --sync`.
