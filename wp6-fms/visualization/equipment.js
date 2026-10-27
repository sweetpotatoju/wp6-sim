// 셀 설비 (P3 절차적 모델) — config/cells.js의 kind별. 움직이는 부위는 parts로 돌려준다 (예: 프레스 헤드, 검사 카메라).
// 형상은 구성도의 설비 모습을 참고한 일반형 (특정 제조사 장비 아님).
import * as THREE from 'three';
import { MAT, std, put, box, cyl, floorBox, mesh } from './kit.js';
import { cloneModel, node } from './models.js';
import { buildDetail } from './equipment-detail.js';

function rack(e, g, slotsN = 6, vertical = false) {
  const mat = std(e.color ?? 0x2f6fb5, { roughness: 0.5 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) floorBox(0.06, e.h, 0.06, mat, (sx * (e.w - 0.06)) / 2, (sz * (e.d - 0.06)) / 2, g);
  const slots = [];
  for (let i = 0; i < slotsN; i++) {
    const y = 0.25 + (i * (e.h - 0.35)) / Math.max(1, slotsN - 1);
    put(box(e.w, 0.04, 0.06, mat), 0, y, -e.d / 2 + 0.03, g); put(box(e.w, 0.04, 0.06, mat), 0, y, e.d / 2 - 0.03, g);
    slots.push(y);
  }
  // 적재물 표시 (판재) — 채움 수는 update에서
  const items = slots.map((y) => {
    const p = vertical ? box(0.05, e.h * 0.8, e.d * 0.85, MAT.panel) : box(e.w * 0.85, 0.03, e.d * 0.8, MAT.panel);
    if (vertical) p.position.set(0, e.h * 0.45, 0); else p.position.set(0, y + 0.04, 0);
    g.add(p); return p;
  });
  if (vertical) items.forEach((p, i) => { p.position.x = -e.w / 2 + 0.15 + (i * (e.w - 0.3)) / Math.max(1, items.length - 1); });
  return { items };
}

export function buildEquipment(e) {
  const g = new THREE.Group(), parts = {};
  if (buildDetail(e, g)) {   // B-4 설비 디테일 — 성능(B-8): 큰 몸체만 그림자, 호스·이음선·명판 같은 작은 부품은 그림자 없음
    g.traverse((o) => { if (!o.isMesh) return; o.userData.equip = e.kind; const gm = o.geometry; if (!gm.boundingSphere) gm.computeBoundingSphere(); if (gm.boundingSphere.radius < 0.45) o.castShadow = false; });
    return { group: g, parts };
  }
  switch (e.kind) {
    case 'panelRack': Object.assign(parts, rack(e, g, 7)); break;
    case 'partRack': Object.assign(parts, rack(e, g, 4)); break;
    case 'quarantineRack': case 'shipRack': {   // 선반형 (높이 목록 e.shelves, 없으면 대차 윗면 하나) — 쌓인 제품 수는 update에서
      const mat = std(e.color ?? 0x2f6fb5, { roughness: 0.5 }), ys = e.shelves ?? [e.h];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) floorBox(0.06, e.h, 0.06, mat, (sx * (e.w - 0.06)) / 2, (sz * (e.d - 0.06)) / 2, g);
      parts.items = ys.map((y) => {
        put(box(e.w, 0.04, e.d, mat), 0, y - 0.02, 0, g);
        const p = put(box(e.w * 0.82, 0.05, e.d * 0.8, MAT.panel), 0, y + 0.03, 0, g); p.visible = false;
        return p;
      });
      if (e.kind === 'quarantineRack') for (const sx of [-1, 1]) put(cyl(0.12, 0.12, 0.06, MAT.dark), sx * (e.w / 2 - 0.2), 0.12, 0, g);
      break;
    }
    case 'jcsGantry': {   // 문형 갠트리: 기둥 4 + 레일 2 (로컬 x 방향) + 브리지(x 이동) + 리프터(y 승강) + 지그 그립 프레임
      const W = e.w, D = e.d, H = e.h, steel = std(0xc9ced4, { metalness: 0.4 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) floorBox(0.18, H, 0.18, steel, sx * W / 2, sz * D / 2, g);
      for (const sz of [-1, 1]) put(box(W + 0.2, 0.2, 0.2, steel), 0, H, sz * D / 2, g);
      const bridge = put(new THREE.Group(), 0, H, 0, g);
      put(box(0.3, 0.25, D + 0.2, std(0xf2c230)), 0, 0.05, 0, bridge);
      const lifter = put(new THREE.Group(), 0, 0, 0, g);
      put(box(1.55, 0.08, 1.25, MAT.dark), 0, 0.22, 0, lifter);
      for (const [x, z] of [[-0.7, -0.55], [0.7, -0.55], [-0.7, 0.55], [0.7, 0.55]]) put(box(0.06, 0.2, 0.06, MAT.orange), x, 0.1, z, lifter);
      const rod = put(cyl(0.06, 0.06, 1, MAT.steel), 0, 0, 0, g);
      parts.bridge = bridge; parts.lifter = lifter; parts.rod = rod; parts.H = H;
      break;
    }
    case 'fixtureStack': floorBox(e.w, e.h, e.d, std(0x6d7782), 0, 0, g); parts.stack = []; break;
    case 'fixtureRack': Object.assign(parts, rack(e, g, 3)); break;
    case 'cabinet': case 'weldCtrl': case 'sealerPump': {
      floorBox(e.w, e.h, e.d, e.kind === 'weldCtrl' ? std(0x5b6772) : MAT.cabinet, 0, 0, g);
      put(box(e.w * 0.6, e.h * 0.25, 0.02, MAT.dark), 0, e.h * 0.7, e.d / 2 + 0.01, g);
      if (e.kind === 'sealerPump') put(cyl(0.3, 0.3, 0.8, MAT.blue), -e.w * 0.2, e.h + 0.4, 0, g);
      break;
    }
    case 'locator': for (const x of [-0.6, 0, 0.6]) floorBox(0.12, e.h, 0.12, MAT.steel, x, 0, g); floorBox(e.w, 0.15, e.d, MAT.dark, 0, 0, g); break;
    case 'fixtureStand': floorBox(e.w, e.h, e.d, MAT.jig, 0, 0, g); break;
    case 'tipDresser': case 'nozzleClean': floorBox(0.18, e.h, 0.18, MAT.steel, 0, 0, g); put(box(e.w, 0.18, e.d, MAT.dark), 0, e.h, 0, g); break;
    case 'fumeHood': floorBox(0.1, e.h, 0.1, MAT.grey, -e.w / 2, 0, g); floorBox(0.1, e.h, 0.1, MAT.grey, e.w / 2, 0, g); put(box(e.w, 0.4, e.d, MAT.grey), 0, e.h, 0, g); break;
    case 'toolStand': floorBox(e.w, e.h, e.d, MAT.dark, 0, 0, g); for (const x of [-0.25, 0.25]) put(cyl(0.06, 0.06, 0.2, MAT.yellow), x, e.h + 0.1, 0, g); break;
    case 'labeler': floorBox(e.w, e.h, e.d, MAT.cabinet, 0, 0, g); put(box(e.w * 0.8, 0.1, 0.1, MAT.dark), 0, e.h, e.d / 2, g); break;
    case 'charger': {
      for (const x of [-0.85, 0.85]) { floorBox(0.5, e.h, e.d, MAT.cabinet, x, 0, g); put(box(0.3, 0.12, 0.05, std(0x3ddc84, { emissive: 0x1a8c4a, emissiveIntensity: 0.6 })), x, e.h * 0.75, e.d / 2 + 0.03, g); }
      break;
    }
    case 'hemPress': {   // 테이블형 해밍 프레스: 베드(해밍 전용 지그) + 기둥 + 상부 프레임 + 승강 헤드
      const press = cloneModel('eq.hempress');
      if (press) {   // WP6 GLB: HEAD 승강, TABLE 위에 제품별 해밍 지그(앤빌)
        g.add(press);
        const table = node(press, 'TABLE'), jigs = {};
        for (const t of ['hood', 'door']) { const j = cloneModel(`eq.hemjig.${t}`); if (j) { j.position.copy(table.position); j.visible = t === 'hood'; press.add(j); jigs[t.toUpperCase()] = j; } }
        parts.head = node(press, 'HEAD'); parts.headUp = parts.head.position.y; parts.headDown = 1.3; parts.hemJigs = jigs;
        break;
      }
      const W = e.w, D = e.d, H = e.h;
      floorBox(W, 0.75, D, std(0x6d7782), 0, 0, g);   // 베드
      const anvil = put(box(1.5, 0.25, 1.15, MAT.jig), 0, 0.88, 0, g);   // 해밍 전용 지그 (앤빌)
      for (const [x, z] of [[-0.6, -0.5], [0.6, -0.5], [-0.6, 0.5], [0.6, 0.5]]) put(box(0.1, 0.12, 0.1, MAT.clampR), x, 1.05, z, g);
      for (const sx of [-1, 1]) floorBox(0.3, H, D * 0.9, std(0xc9ced4), sx * (W / 2 - 0.15), 0, g);
      put(box(W, 0.6, D * 0.9, std(0xc9ced4)), 0, H - 0.3, 0, g);
      const head = put(new THREE.Group(), 0, 0, 0, g);
      put(box(1.6, 0.35, 1.25, std(0x8a939c, { metalness: 0.5 })), 0, 0, 0, head);
      put(cyl(0.12, 0.12, 0.9, MAT.steel), 0, 0.6, 0, head);
      parts.head = head; parts.headUp = H - 1.1; parts.headDown = 1.25; head.position.y = parts.headUp;
      parts.anvil = anvil;
      break;
    }
    case 'hemTable': {   // 롤러 해밍 앤빌 테이블 (hemEquip 'roller'): 베드 + 제품별 해밍 지그(앤빌) — 프레스 프레임·헤드 없음
      floorBox(e.w, e.h, e.d, std(0x6d7782), 0, 0, g);
      const jigs = {};
      for (const t of ['hood', 'door']) { const j = cloneModel(`eq.hemjig.${t}`); if (j) { j.position.y = e.h; j.visible = t === 'hood'; g.add(j); jigs[t.toUpperCase()] = j; } }
      if (!jigs.HOOD) put(box(1.5, 0.25, 1.15, MAT.jig), 0, e.h + 0.125, 0, g);
      parts.hemJigs = jigs;
      break;
    }
    case 'inspectFrame': {   // 문형 측정 프레임 + 승강 카메라 헤드 (AMR 위)
      for (const sx of [-1, 1]) floorBox(0.15, e.h, 0.15, MAT.steel, sx * e.w / 2, 0, g);
      put(box(e.w + 0.15, 0.18, 0.25, MAT.steel), 0, e.h, 0, g);
      const head = put(new THREE.Group(), 0, e.h - 0.3, 0, g);
      put(box(0.45, 0.3, 0.3, MAT.dark), 0, 0, 0, head);
      put(cyl(0.07, 0.07, 0.08, MAT.blue, 14), 0, -0.18, 0, head);
      const beam = put(mesh(new THREE.ConeGeometry(0.9, 1.2, 4, 1, true), new THREE.MeshBasicMaterial({ color: 0x40c4ff, transparent: true, opacity: 0.18, depthWrite: false }), false), 0, -0.8, 0, head);
      beam.rotation.y = Math.PI / 4; beam.visible = false;
      parts.head = head; parts.beam = beam; parts.headUp = e.h - 0.3; parts.headDown = 2.0;
      break;
    }
    case 'qzLift': {   // QZ 하역 리프트 (가정): 문형 기둥 4 + 상부 프레임 + 승강 포크 플랫폼 (AMR이 아래로 들어오면 제품을 들어 올림)
      const mat = std(0xc23b3b, { metalness: 0.4 });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) floorBox(0.12, e.h, 0.12, mat, (sx * e.w) / 2, (sz * e.d) / 2, g);
      for (const sz of [-1, 1]) put(box(e.w + 0.12, 0.14, 0.14, mat), 0, e.h, (sz * e.d) / 2, g);
      const platform = new THREE.Group(); g.add(platform);
      for (const sx of [-1, 1]) put(box(0.12, 0.06, e.d * 0.9, MAT.dark), (sx * (e.w - 0.5)) / 2, 0, 0, platform);
      put(box(e.w - 0.2, 0.08, 0.1, MAT.yellow), 0, 0, 0, platform);
      platform.position.y = 1.3;
      Object.assign(parts, { platform, y0: 1.3, rise: 0.7 });
      break;
    }
    case 'monitor': {
      floorBox(0.12, e.h - 0.5, 0.12, MAT.dark, 0, 0, g);
      const scr = put(box(e.w, 0.6, 0.06, MAT.dark), 0, e.h - 0.2, 0, g);
      const face = put(new THREE.Mesh(new THREE.PlaneGeometry(e.w * 0.9, 0.5), MAT.screenOff), 0, e.h - 0.2, 0.04, g);
      parts.screen = face; parts.frame = scr;
      break;
    }
    default: floorBox(e.w, e.h, e.d, MAT.cabinet, 0, 0, g);
  }
  g.traverse((o) => { if (o.isMesh) o.userData.equip = e.kind; });
  return { group: g, parts };
}
