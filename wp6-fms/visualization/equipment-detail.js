// 셀 설비 디테일 (B-4) — 박스 형상을 실제 설비처럼 (절차적, 특정 제조사 장비 아님 · 치수는 config/cells.js 가정값).
// 움직이지 않는 부품뿐이라 셀 빌드 때 재질별로 합쳐져(mergeStatic) 드로우콜이 크게 늘지 않는다.
// + 셀마다 HMI 단말(상태 화면, 캔버스 텍스처) · 정비 쪽 안전문(인터록) — factory-view가 붙인다.
import * as THREE from 'three';
import { MAT, std, put, box, cyl, floorBox } from './kit.js';

const M = {
  panel: std(0xd3d8dd, { roughness: 0.45, metalness: 0.2 }), panelDark: std(0x5b6772, { roughness: 0.5, metalness: 0.3 }),
  seam: std(0x8a939c, { roughness: 0.6 }), vent: std(0x3a4048, { roughness: 0.7 }), plate: std(0xb8c0c8, { metalness: 0.6, roughness: 0.3 }),
  hoseBlue: std(0x2f6fb5, { roughness: 0.4 }), hoseRed: std(0xc23b3b, { roughness: 0.4 }), cable: std(0x1c1f24, { roughness: 0.6 }),
  drum: std(0x2b3f63, { metalness: 0.3, roughness: 0.5 }), gauge: std(0xf2f2f2, { roughness: 0.3 }), copper: std(0xb87333, { metalness: 0.7, roughness: 0.35 }),
  screen: new THREE.MeshBasicMaterial({ color: 0x0d2a4a, toneMapped: false }), green: std(0x111111, { emissive: 0x30ff70, emissiveIntensity: 1.2 }),
  door: std(0xf2c230, { roughness: 0.5 }), doorMesh: std(0x9aa3ad, { transparent: true, opacity: 0.45, roughness: 0.4 }),
};

// 제어반 공통: 몸체 + 문짝 이음선 + 손잡이 + 아래 환기구 + 명판 + (선택) 작은 HMI 창
function cabinetBody(g, w, h, d, mat = M.panel, { doors = 2, hmi = true } = {}) {
  floorBox(w, h, d, mat, 0, 0, g);
  floorBox(w + 0.04, 0.06, d + 0.04, M.seam, 0, 0, g, h);                  // 윗 덮개
  for (let i = 1; i < doors; i++) floorBox(0.012, h - 0.12, 0.01, M.seam, -w / 2 + (i * w) / doors, d / 2 + 0.005, g, 0.06);
  for (let i = 0; i < doors; i++) floorBox(0.03, 0.18, 0.04, M.cable, -w / 2 + ((i + 0.5) * w) / doors + w / doors / 2 - 0.08, d / 2 + 0.02, g, h * 0.5);
  for (let k = 0; k < 4; k++) floorBox(w * 0.5, 0.02, 0.012, M.vent, 0, d / 2 + 0.006, g, 0.15 + k * 0.05);
  floorBox(w * 0.3, 0.08, 0.01, M.plate, -w * 0.2, d / 2 + 0.006, g, h - 0.25);
  if (hmi) { put(box(w * 0.42, h * 0.16, 0.03, M.cable), w * 0.15, h * 0.72, d / 2 + 0.015, g); put(new THREE.Mesh(new THREE.PlaneGeometry(w * 0.36, h * 0.12), M.screen), w * 0.15, h * 0.72, d / 2 + 0.032, g); put(box(0.05, 0.05, 0.02, M.green), -w * 0.3, h * 0.82, d / 2 + 0.01, g); }
}
const hose = (g, a, b, r, mat) => {   // 두 점을 잇는 호스 (직선 원통)
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), m = cyl(r, r, A.distanceTo(B), mat, 8);
  m.position.copy(A).add(B).multiplyScalar(0.5); m.lookAt(B); m.rotateX(Math.PI / 2); g.add(m); return m;
};

// e.kind별 디테일 빌더 — true를 돌려주면 처리됨 (equipment.js의 기본 형상 대신)
export function buildDetail(e, g) {
  switch (e.kind) {
    case 'cabinet': cabinetBody(g, e.w, e.h, e.d); return true;
    case 'weldCtrl': {   // 용접 컨트롤러: 제어반 + 옆 변압기(냉각핀) + 위 케이블 덕트 + 냉각수 호스
      cabinetBody(g, e.w * 0.62, e.h, e.d, M.panelDark, { doors: 1 });
      const tx = e.w * 0.31 + 0.02;
      floorBox(e.w * 0.36, e.h * 0.55, e.d * 0.8, M.panelDark, tx + e.w * 0.18 - 0.02, 0, g);
      for (let k = 0; k < 7; k++) floorBox(0.012, e.h * 0.45, e.d * 0.82, M.vent, tx + 0.04 + k * 0.045, 0, g, 0.05);
      put(cyl(0.05, 0.05, 0.12, M.copper, 10), tx + e.w * 0.18, e.h * 0.58, 0, g);
      floorBox(0.18, 0.12, 0.18, M.cable, -e.w * 0.15, 0, g, e.h + 0.06);
      hose(g, [e.w * 0.1, e.h * 0.3, e.d / 2], [e.w * 0.1, e.h * 0.3, e.d / 2 + 0.35], 0.025, M.hoseBlue);
      hose(g, [e.w * 0.2, e.h * 0.3, e.d / 2], [e.w * 0.2, e.h * 0.3, e.d / 2 + 0.35], 0.025, M.hoseRed);
      return true;
    }
    case 'sealerPump': {   // 실러 펌프 스테이션: 200 L 드럼 + 펌프 승강 프레임 + 압력계 + 공급 호스 + 제어함
      const dr = Math.min(e.w, e.d) * 0.38;
      put(cyl(dr, dr, 0.9, M.drum, 24), -e.w * 0.18, 0.45, 0, g);
      for (const y of [0.25, 0.65]) put(cyl(dr + 0.01, dr + 0.01, 0.03, M.seam, 24), -e.w * 0.18, y, 0, g);
      for (const sx of [-1, 1]) floorBox(0.06, e.h + 0.4, 0.06, MAT.steel, -e.w * 0.18 + sx * (dr + 0.1), 0, g);
      put(box(dr * 2 + 0.3, 0.1, 0.12, MAT.steel), -e.w * 0.18, e.h + 0.35, 0, g);
      put(cyl(0.09, 0.09, 0.5, MAT.blue, 14), -e.w * 0.18, e.h + 0.05, 0, g);
      put(cyl(0.06, 0.06, 0.02, M.gauge, 16), -e.w * 0.18 + 0.15, e.h + 0.1, 0.09, g).rotation.x = Math.PI / 2;
      cabinetBody(put(new THREE.Group(), e.w * 0.32, 0, 0, g), e.w * 0.32, e.h * 0.7, e.d * 0.6, M.panel, { doors: 1 });
      hose(g, [-e.w * 0.18, e.h - 0.1, 0], [e.w * 0.5, e.h * 0.4, -e.d * 0.2], 0.03, M.cable);
      return true;
    }
    case 'tipDresser': {   // 팁 드레서: 받침 + 모터 + 커터 원판
      floorBox(0.16, e.h - 0.2, 0.16, MAT.steel, 0, 0, g);
      floorBox(e.w, 0.2, e.d, MAT.dark, 0, 0, g, e.h - 0.2);
      put(cyl(0.12, 0.12, 0.05, M.plate, 20), 0, e.h + 0.03, 0, g);
      put(cyl(0.07, 0.07, 0.16, M.panelDark, 14), e.w * 0.3, e.h - 0.1, 0, g).rotation.z = Math.PI / 2;
      return true;
    }
    case 'nozzleClean': {   // 노즐 클리닝: 받침 + 세척 컵 + 폐액 통
      floorBox(0.14, e.h - 0.15, 0.14, MAT.steel, 0, 0, g);
      put(cyl(0.13, 0.09, 0.15, MAT.dark, 18), 0, e.h - 0.07, 0, g);
      put(cyl(0.1, 0.1, 0.25, std(0x2b2f36), 16), 0.18, 0.125, 0, g);
      return true;
    }
    case 'fumeHood': {   // 흄 집진: 기둥 2 + 후드 + 위로 올라가는 덕트
      for (const sx of [-1, 1]) floorBox(0.1, e.h, 0.1, MAT.grey, (sx * e.w) / 2, 0, g);
      put(new THREE.Mesh(new THREE.CylinderGeometry(e.d * 0.3, e.w * 0.45, 0.45, 4, 1, true), MAT.grey), 0, e.h + 0.1, 0, g).rotation.y = Math.PI / 4;
      put(cyl(0.22, 0.22, 2.2, MAT.grey, 14), 0, e.h + 1.4, 0, g);
      return true;
    }
    case 'toolStand': {   // 툴 거치대: 받침대 + 툴 거치 둥지 + 감지 센서
      floorBox(e.w, e.h - 0.1, e.d * 0.6, MAT.dark, 0, 0, g);
      floorBox(e.w, 0.1, e.d, M.plate, 0, 0, g, e.h - 0.1);
      for (const x of [-0.25, 0.25]) { put(cyl(0.07, 0.05, 0.14, MAT.yellow, 14), x, e.h + 0.07, 0, g); put(box(0.04, 0.04, 0.04, M.green), x + 0.1, e.h + 0.02, e.d / 2 - 0.05, g); }
      return true;
    }
    case 'labeler': {   // 라벨러: 본체 + 라벨 롤 + 프린터 헤드
      cabinetBody(g, e.w, e.h, e.d, M.panel, { doors: 1, hmi: false });
      put(cyl(0.12, 0.12, 0.1, std(0xf2f2f2), 18), 0, e.h + 0.14, 0, g).rotation.x = Math.PI / 2;
      floorBox(e.w * 0.8, 0.1, 0.12, MAT.dark, 0, e.d / 2, g, e.h - 0.1);
      return true;
    }
    case 'charger': {   // 충전기 2대: 본체 + 상태 창 + 충전 케이블 + 바닥 충전 패드
      for (const x of [-0.85, 0.85]) {
        const s = put(new THREE.Group(), x, 0, 0, g); cabinetBody(s, 0.55, e.h, e.d, M.panel, { doors: 1 });
        hose(g, [x + 0.2, 0.9, e.d / 2], [x + 0.2, 0.08, e.d / 2 + 0.6], 0.025, M.cable);
        put(box(0.7, 0.02, 0.5, std(0x2f2f2f)), x, 0.01, e.d / 2 + 0.6, g);
      }
      return true;
    }
    case 'locator': {   // 서보 로케이터: 베이스 + 서보 실린더 3 + 위치 결정 핀
      floorBox(e.w, 0.15, e.d + 0.1, MAT.dark, 0, 0, g);
      for (const x of [-0.6, 0, 0.6]) { floorBox(0.14, e.h - 0.25, 0.14, MAT.steel, x, 0, g, 0.15); put(cyl(0.05, 0.05, 0.12, MAT.blue, 12), x, e.h - 0.05, 0, g); put(cyl(0.02, 0.012, 0.08, M.plate, 8), x, e.h + 0.05, 0, g); }
      return true;
    }
  }
  return false;
}

// HMI 단말 (셀 앞 모서리, 통로 쪽을 봄): 받침 + 화면(캔버스 — 셀 ID·상태·WO, 상태가 바뀔 때만 다시 그림)
export function makeHmi() {
  const g = new THREE.Group();
  floorBox(0.1, 1.15, 0.1, MAT.dark, 0, 0, g);
  const frame = put(box(0.5, 0.36, 0.06, M.cable), 0, 1.35, 0, g); frame.rotation.x = -0.25;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const face = put(new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.3), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })), 0, 1.35, 0.035, g); face.rotation.x = -0.25;
  let last = '';
  g.userData.draw = (id, stateKo, color, line2) => {
    const key = `${stateKo}|${line2}`; if (key === last) return; last = key;
    const c = cv.getContext('2d');
    c.fillStyle = '#0d1b2e'; c.fillRect(0, 0, 256, 160);
    c.fillStyle = color; c.fillRect(0, 0, 256, 34);
    c.fillStyle = '#06121f'; c.font = '700 24px "Segoe UI", "Malgun Gothic", sans-serif'; c.fillText(id, 10, 25);
    c.fillStyle = '#e4ecf7'; c.font = '700 30px "Malgun Gothic", "Segoe UI", sans-serif'; c.fillText(stateKo, 10, 80);
    c.fillStyle = '#8fa3bf'; c.font = '20px "Malgun Gothic", "Segoe UI", sans-serif'; c.fillText(line2 ?? '', 10, 120);
    tex.needsUpdate = true;
  };
  return g;
}

// 안전문 (정비 쪽 펜스, 폭 1.0 m): 노란 문틀 + 망 문짝 + 손잡이 + 인터록 스위치 (녹색 = 닫힘)
export function makeSafetyDoor(w = 1.0, h = 1.6) {
  const g = new THREE.Group();
  for (const sx of [-1, 1]) floorBox(0.07, h + 0.05, 0.07, M.door, (sx * w) / 2, 0, g);
  floorBox(w, 0.07, 0.07, M.door, 0, 0, g, h);
  floorBox(w - 0.1, h - 0.15, 0.03, M.doorMesh, 0, 0.02, g, 0.08);
  floorBox(0.04, 0.25, 0.06, M.cable, w / 2 - 0.12, 0.05, g, h * 0.5);
  floorBox(0.1, 0.14, 0.08, std(0xc23b3b), w / 2 + 0.1, 0, g, h * 0.55);
  put(box(0.04, 0.04, 0.02, M.green), w / 2 + 0.1, h * 0.55 + 0.1, 0.05, g);
  return g;
}
