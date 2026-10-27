// 6축 로봇 — 기존 arm6.glb의 관절별 마디(Seg_*)를 읽기 전용으로 재사용하고, 관절 계층은 WP6에서 구성한다.
// 계층 치수는 config/cells.js ARM (기존 모델 수치). GLB를 못 불러오면 같은 치수의 기본 도형으로 그린다.
// P3: 기본 자세로 배치만. P4에서 pose()에 IK 결과를 넣어 작업 동작을 재생한다.
import * as THREE from 'three';
import { ARM } from '../config/cells.js';
import { MAT, mesh, put, box, cyl } from './kit.js';
import { cloneModel } from './models.js';

const SEGS = ['Seg_Base', 'Seg_Turret', 'Seg_Shoulder', 'Seg_Elbow', 'Seg_Wrist', 'Seg_Wrist2', 'Seg_Flange'];

export function makeArm(armAsset, s) {
  const root = new THREE.Group();
  const seg = (i, parent, fallback) => {
    const src = armAsset?.getObjectByName(SEGS[i]);
    if (src) { const o = src.clone(true); o.position.set(0, 0, 0); o.scale.setScalar(s); o.traverse((x) => { if (x.isMesh) { x.castShadow = true; x.receiveShadow = true; } }); parent.add(o); }
    else fallback?.(parent);
  };
  seg(0, root, (p) => put(cyl(0.34 * s, 0.42 * s, 0.4 * s, MAT.dark), 0, 0.2 * s, 0, p));
  const turret = put(new THREE.Group(), 0, ARM.base * s, 0, root);
  seg(1, turret, (p) => put(cyl(0.27 * s, 0.3 * s, 0.35 * s, MAT.white), 0, 0.17 * s, 0, p));
  const shoulder = put(new THREE.Group(), 0, ARM.shoulder * s, 0, turret);
  seg(2, shoulder, (p) => { put(mesh(new THREE.SphereGeometry(0.2 * s, 16, 12), MAT.white), 0, 0, 0, p); put(box(0.22 * s, ARM.upper * s, 0.24 * s, MAT.white), 0, ARM.upper * s / 2, 0, p); });
  const elbow = put(new THREE.Group(), 0, ARM.upper * s, 0, shoulder);
  seg(3, elbow, (p) => { put(mesh(new THREE.SphereGeometry(0.16 * s, 16, 12), MAT.dark), 0, 0, 0, p); put(box(0.17 * s, ARM.fore * s, 0.17 * s, MAT.white), 0, ARM.fore * s / 2, 0, p); });
  const wrist = put(new THREE.Group(), 0, ARM.fore * s, 0, elbow);
  seg(4, wrist, (p) => put(mesh(new THREE.SphereGeometry(0.1 * s, 12, 10), MAT.dark), 0, 0, 0, p));
  const wrist2 = put(new THREE.Group(), 0, 0, 0, wrist);
  seg(5, wrist2);
  const flange = put(new THREE.Group(), 0, ARM.flange * s, 0, wrist2);
  seg(6, flange, (p) => put(cyl(0.05 * s, 0.09 * s, 0.26 * s, MAT.steel), 0, 0, 0, p));
  const tip = put(new THREE.Group(), 0, ARM.tip * s, 0, flange);
  const pose = (j1, j2, j3, j4, j5 = 0, j6 = 0) => { turret.rotation.y = j1; shoulder.rotation.x = j2; elbow.rotation.x = j3; wrist.rotation.x = j4; wrist2.rotation.z = j5; flange.rotation.y = j6; };
  return { root, tip, pose, joints: { turret, shoulder, elbow, wrist, wrist2, flange }, fromGlb: !!armAsset };
}

// 엔드이펙터 — WP6 Blender GLB(tool.<kind>, 노드 TCP 포함), 없으면 기본 도형 (키는 docs/07 3.1)
export function makeTool(kind) {
  const glb = cloneModel(`tool.${kind}`);
  if (glb) return glb;
  const g = new THREE.Group();
  switch (kind) {
    case 'vacuum': {   // 진공 패널 그리퍼: 프레임 + 흡착 패드
      put(box(0.7, 0.05, 0.08, MAT.steel), 0, 0.12, 0, g); put(box(0.08, 0.05, 0.5, MAT.steel), 0, 0.12, 0, g);
      for (const [x, z] of [[-0.32, 0], [0.32, 0], [0, -0.22], [0, 0.22]]) put(cyl(0.05, 0.035, 0.08, MAT.black, 12), x, 0.07, z, g);
      put(cyl(0.04, 0.04, 0.12, MAT.dark), 0, 0.05, 0, g);
      break;
    }
    case 'finger': put(box(0.16, 0.08, 0.12, MAT.dark), 0, 0.04, 0, g); put(box(0.03, 0.14, 0.05, MAT.steel), -0.05, 0.15, 0, g); put(box(0.03, 0.14, 0.05, MAT.steel), 0.05, 0.15, 0, g); break;
    case 'spotgun': {  // 서보 스폿 용접건 (C형)
      put(box(0.16, 0.18, 0.2, MAT.yellow), 0, 0.09, 0, g);
      put(box(0.06, 0.06, 0.42, MAT.yellow), 0, 0.2, 0.2, g); put(box(0.06, 0.3, 0.06, MAT.yellow), 0, 0.33, 0.4, g);
      put(cyl(0.015, 0.015, 0.12, MAT.orange, 8), 0, 0.2, 0.4, g);
      break;
    }
    case 'nozzle': put(cyl(0.06, 0.06, 0.18, MAT.steel), 0, 0.09, 0, g); put(cyl(0.012, 0.03, 0.16, MAT.dark, 10), 0, 0.26, 0.03, g); break;
    case 'pusher': put(box(0.12, 0.2, 0.12, MAT.dark), 0, 0.1, 0, g); put(box(0.22, 0.04, 0.06, MAT.orange), 0, 0.22, 0, g); break;
    case 'measure': put(box(0.18, 0.12, 0.14, MAT.cabinet), 0, 0.06, 0, g); put(box(0.02, 0.02, 0.1, MAT.red), 0, 0.13, 0.04, g); break;
    case 'camera': put(box(0.16, 0.12, 0.2, MAT.dark), 0, 0.06, 0, g); put(cyl(0.035, 0.035, 0.04, MAT.blue, 12), 0, 0.14, 0.04, g); break;
    case 'nutrunner': put(cyl(0.05, 0.05, 0.3, MAT.dark), 0, 0.15, 0, g); put(cyl(0.025, 0.025, 0.08, MAT.steel, 10), 0, 0.34, 0, g); break;
    case 'hemroller': {   // 해밍 롤러 (C05 롤러 해밍 · C08 터치업) — GLB 없음, 기본 형상
      put(box(0.12, 0.18, 0.12, MAT.dark), 0, 0.09, 0, g); put(box(0.04, 0.12, 0.08, MAT.steel), 0, 0.22, 0, g);
      const roll = put(new THREE.Group(), 0, 0.27, 0, g); roll.name = 'ROLLER';
      const c = cyl(0.03, 0.03, 0.05, MAT.steel, 16); c.rotation.z = Math.PI / 2; roll.add(c);
      const tcp = put(new THREE.Group(), 0, 0.3, 0, g); tcp.name = 'TCP';
      break;
    }
  }
  return g;
}
