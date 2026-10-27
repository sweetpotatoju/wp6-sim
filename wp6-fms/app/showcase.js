// 모델 검수 페이지 (models.html) — WP6 GLB를 한 화면에 늘어놓고 상호작용 부위(클램프·헴 플랜지·툴 TCP)를 확인한다.
// P3.5 기본 형상과 P8 고품질 모델 교체 시 같은 화면으로 회귀 확인 (docs/07 5절). 지금 GLB: Blender --quality high (P8).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { loadWp6Models, cloneModel, node } from '../visualization/models.js';
import { makeMainJig, makeFixture, makeProduct, styleProduct, setClamps } from '../visualization/carriers.js';
import { makeTool } from '../visualization/robot.js';
import { label, MAT } from '../visualization/kit.js';
import { DECK_Y } from '../logistics/placement.js';
import { TOOLS } from '../config/jigs.js';
import { setupLighting } from '../visualization/lighting.js';

const host = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true });

host.append(renderer.domElement);
const labels = new CSS2DRenderer(); labels.domElement.style.cssText = 'position:absolute;inset:0;pointer-events:none'; host.append(labels.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1a2433);
const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
camera.position.set(0.5, 4.6, 7.4);
const controls = new OrbitControls(camera, renderer.domElement); controls.target.set(0.5, 0.8, 0);
setupLighting(renderer, scene, { whole: { x: 0.5, z: 0, hw: 6, hd: 6 }, sunDir: [4, 8, 6], sunDist: 12 });   // 메인 화면과 같은 조명 (P8)
const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 20), MAT.floor); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
function resize() { const w = host.clientWidth, h = host.clientHeight; renderer.setSize(w, h); labels.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

const r = await loadWp6Models();
document.getElementById('info').textContent = `WP6 모델 (Blender 생성 GLB) ${r.loaded}/${r.total} — 없는 모델은 기본 도형`;

// 1) 메인지그 + 변형지그 + 제품: 해밍 전(플랜지 선 상태) · 예비 해밍(50%) · 최종 해밍(100%) · 도어
const stack = (x, type, fold, stage, open, text) => {
  const g = new THREE.Group(); g.position.set(x, -DECK_Y, 0); scene.add(g);   // 메인지그 원점이 AMR 상판 높이라 바닥으로 내림
  const mj = makeMainJig(); g.add(mj);
  const fx = makeFixture(type); mj.add(fx); setClamps(fx, open);
  const p = makeProduct(type); p.position.y = 0.17; fx.add(p);
  styleProduct(p, { stage, qc: null, type }, fold);
  label(text, 'lane-label big', x, 1.0, 1.1, scene);
};
stack(-3.0, 'HOOD', 0, 'SEALED', 0, '후드 · 실링 후 (헴 플랜지 90°, 클램프 닫힘)');
stack(-1.0, 'HOOD', 0.5, 'SEALED', 0, '예비 해밍 (50%)');
stack(1.0, 'HOOD', 1, 'MOUNTED', 0, '해밍 후 + 힌지 장착');
stack(3.0, 'DOOR', 0, 'KITTED', 1, '도어 · 키팅 (클램프 열림)');

// 2) 엔드이펙터: 원점 = 로봇 플랜지 면, 툴 축 +Y. 빨간 점 = TCP 노드
const toolKeys = Object.keys(TOOLS), toolX = (i) => 0.5 + (i - (toolKeys.length - 1) / 2) * 0.72;   // 9종 (P8: 해밍 롤러 GLB 추가)
toolKeys.forEach((k, i) => {
  const t = makeTool(k); t.rotation.x = Math.PI; t.position.set(toolX(i), 0.9, 2.6); scene.add(t);
  const tcp = node(t, 'TCP');
  if (tcp) { const dot = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2020 })); tcp.add(dot); }
  label(`${k}${tcp ? '' : ' (TCP 없음)'}`, 'lane-label big', toolX(i), 1.15, 2.6, scene);
});

// 3) C05 해밍 프레스 + 해밍 전용 지그
const press = cloneModel('eq.hempress');
if (press) {
  press.position.set(0.5, 0, -3.2); scene.add(press);
  const jig = cloneModel('eq.hemjig.hood'); if (jig) { jig.position.copy(node(press, 'TABLE').position); press.add(jig); }
  label('해밍 프레스 + 해밍 전용 지그(후드)', 'lane-label big', 0.5, 3.4, -3.2, scene);
}

renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); labels.render(scene, camera); });
