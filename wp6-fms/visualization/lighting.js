// 조명·환경 (P8) — 실내 환경광(RoomEnvironment, PBR 반사) + 톤 매핑 + 부드러운 그림자 (docs/07 4절).
// 셀 상세 보기에서는 그림자 범위를 그 셀로 좁혀 같은 그림자 맵으로 더 선명하게 그린다.
// 주소 매개변수 ?gfx=low: 환경광·그림자 끔, 픽셀 비율 1 (내장 GPU가 약할 때)
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const GFX = new URLSearchParams(location.search).get('gfx') === 'low' ? 'low' : 'high';

// whole: 전체 그림자 범위 { x, z, hw, hd } (세계 좌표 반폭) · sunDir: 해 방향(정규화 전)
export function setupLighting(renderer, scene, { whole, sunDir = [18, 40, 22], sunDist = 50 } = {}) {
  const low = GFX === 'low';
  renderer.setPixelRatio(low ? 1 : Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (!low) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.4;
    pmrem.dispose();
  }
  const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x2a3442, low ? 1.2 : 0.5);
  const sun = new THREE.DirectionalLight(0xfff3e4, low ? 1.6 : 1.8);
  const fill = new THREE.DirectionalLight(0x9fb8ff, 0.35);   // 반대편 보조광 (그림자 없음) — 로봇 뒷면이 까맣게 뭉개지지 않게
  const dir = new THREE.Vector3(...sunDir).normalize();
  sun.castShadow = !low; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  fill.position.set(-dir.x, dir.y * 0.6, -dir.z).multiplyScalar(sunDist);
  scene.add(hemi, sun, sun.target, fill);

  // 그림자 범위를 (x, z) 중심 반폭 (hw, hd)로 — 해는 그 중심을 비춘다
  function aim(x, z, hw, hd) {
    sun.target.position.set(x, 0, z); sun.target.updateMatrixWorld();
    sun.position.set(x + dir.x * sunDist, dir.y * sunDist, z + dir.z * sunDist);
    Object.assign(sun.shadow.camera, { left: -hw, right: hw, top: hd, bottom: -hd, near: 1, far: sunDist * 2.2 });
    sun.shadow.camera.updateProjectionMatrix();
  }
  const w = whole ?? { x: 0, z: 0, hw: 40, hd: 25 };
  aim(w.x, w.z, w.hw, w.hd);
  return {
    sun, hemi, fill,
    // 셀 상세: 그 셀 주변만 (그림자 해상도 약 4배), null이면 전체
    focus(p) { if (p) aim(p.x, p.z, 8, 8); else aim(w.x, w.z, w.hw, w.hd); },
  };
}
