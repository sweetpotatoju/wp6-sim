// AS-IS 현행 라인 3D 씬 (docs/20) — 고정 순서 후드 조립 라인. 라인 모델(asis/line.js)을 읽기만 하고 시각 t로 그린다.
// To-Be(FactoryView)와 같은 시각 규칙: 같은 건물(main.js가 buildBuilding을 AS-IS 표지로 한 번 더 만듦) · 같은 에폭시 바닥 ·
// 같은 셀 바닥판·노란 펜스·상태등·HMI·흰 라벨 · 같은 설비 모델(buildEquipment) · 같은 메인지그 + 변형지그 · 같은 로봇·툴·지게차.
// 다른 점만 보이게: 지그가 AMR이 아니라 고정 받침대 위 · 공정 사이를 롤러 컨베이어로 이송 · 작업자 투입 · 지게차 랙 보충·팔레트 반출.
// 배치·치수는 모두 시연용 가정. 모드 전환 때 root.visible 로만 바꾼다 (CSS2D 라벨도 부모가 숨으면 같이 숨음).
import * as THREE from 'three';
import { ASIS_STATIONS as S, ASIS_ORDER, ASIS_BUILDING as B, ASIS_RACKS, SUB_CART, ASIS_PALLET, CONVEYOR_Y, STAND_H } from '../config/asis.js';
import { MAIN_JIG } from '../config/jigs.js';
import { baseYaw } from '../operations/motion-plan.js';
import { planAll, solveRobot, productPose, productLook, operatorPose, forkliftPoses, OPERATORS, palletSlot, supplyRoute, shipRoute, transferSegments, subDelivering, subPartsOn, pickAt } from '../asis/motion.js';
import { workU } from '../asis/line.js';
import { MAT, std, put, box, cyl, floorBox, flat, label, stackLight, tuneShadows, mergeStatic, objectsIn, mesh } from './kit.js';
import { makeArm, makeTool } from './robot.js';
import { buildEquipment } from './equipment.js';
import { makeHmi } from './equipment-detail.js';
import { makeProduct, styleProduct, setWelds, setBead, maskParts, unmask, makeMainJig, makeFixture, setClamps } from './carriers.js';
import { makeForklift } from './building.js';

export const ASIS_STATE_KO = { BUSY: '작업 중', XFER: '이송 중', BLOCKED: '막힘', STARVED: '대기', WAIT_MAT: '부품·팔레트 대기', DOWN: '설비 정지' };
const LIGHT = { BUSY: 'BUSY', XFER: 'BUSY', BLOCKED: 'BLOCKED', STARVED: 'IDLE', WAIT_MAT: 'MAINT', DOWN: 'FAULT' };
const HMI_COL = { BUSY: '#3ddc84', XFER: '#4fa3ff', BLOCKED: '#ffc65a', WAIT_MAT: '#ff6b6b', DOWN: '#ff6b6b' };

const M = {
  pad: std(0x9aa6b2, { roughness: 0.9 }),          // To-Be 셀 바닥판과 같은 색
  stand: std(0x6d7782, { roughness: 0.5 }),        // 고정 받침대 (AMR 대신)
  alu: std(0xb8c0c8, { metalness: 0.6, roughness: 0.35 }), part: std(0xc3cad2, { metalness: 0.5, roughness: 0.4 }),
  skin: std(0xe0b48f), suit: std(0x2c4a72), helmet: std(0xf5f5f0), pallet: std(0x2f6fb5, { roughness: 0.5 }),
  spark: new THREE.MeshBasicMaterial({ color: 0xffe27a }),
};

// 작업자 (기본 도형): 다리 2 · 몸통 · 팔 2 · 머리 · 안전모. carry: 'panel' | 'box'
function makeOperator() {
  const g = new THREE.Group();
  const legs = [-0.1, 0.1].map((x) => { const hip = put(new THREE.Group(), x, 0.85, 0, g); put(box(0.13, 0.85, 0.15, M.suit), 0, -0.425, 0, hip); return hip; });
  put(box(0.42, 0.62, 0.24, M.suit), 0, 1.17, 0, g);
  const arms = [-0.27, 0.27].map((x) => { const sh = put(new THREE.Group(), x, 1.43, 0, g); put(box(0.1, 0.6, 0.12, M.suit), 0, -0.3, 0, sh); return sh; });
  put(mesh(new THREE.SphereGeometry(0.12, 14, 10), M.skin), 0, 1.62, 0, g);
  put(mesh(new THREE.SphereGeometry(0.135, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.helmet), 0, 1.66, 0, g);
  const panel = put(box(1.3, 0.03, 0.9, MAT.panel), 0, 1.05, 0.55, g); panel.rotation.x = -1.2; panel.visible = false;
  const crate = put(box(0.8, 0.3, 0.42, std(0x2f6fb5, { roughness: 0.6 })), 0, 0.95, 0.3, g); crate.visible = false;   // 부품 상자 — 팔까지 합친 폭(0.64 m)보다 넓어 뒤에서도 양옆이 보임
  for (const x of [-0.24, 0, 0.24]) put(box(0.14, 0.07, 0.3, M.part), x, 0.18, 0, crate);
  g.userData = { legs, arms, panel, crate };
  return g;
}
function poseOperator(g, o, tSec) {
  const u = g.userData, sw = o.walking ? Math.sin(o.phase ?? tSec * 6) * 0.5 : 0;
  u.legs[0].rotation.x = sw; u.legs[1].rotation.x = -sw;
  const armX = o.carry ? -1.1 : o.work ? -0.7 + 0.15 * Math.sin(tSec * 3) : 0;
  u.arms[0].rotation.x = o.carry || o.work ? armX : -sw * 0.6; u.arms[1].rotation.x = o.carry || o.work ? armX : sw * 0.6;
  u.panel.visible = o.carry === 'panel'; u.crate.visible = o.carry === 'box';
}

export class AsisView {
  constructor(scene, assets) {
    this.root = new THREE.Group(); this.root.userData.kind = 'asis'; this.root.visible = false; scene.add(this.root);
    this.assets = assets; this.st = {}; this.products = {}; this.pickables = [];
    this.buildFloor();
    for (const id of ASIS_ORDER) this.buildStation(S[id]);
    this.buildMaterial();
    this.buildTransfer();
    this.ops = OPERATORS.map((op) => { const g = makeOperator(); g.userData.kind = 'operator'; this.root.add(g); return { op, g }; });
    this.fork = { supply: makeForklift('supply'), ship: makeForklift('ship') };
    for (const f of Object.values(this.fork)) { f.userData.kind = 'forklift'; this.root.add(f); }
    { const f = this.fork.ship, mk = (full) => { const g = put(new THREE.Group(), 0, 0.3, 1.3, f); floorBox(1.0, 0.14, 1.3, M.pallet, 0, 0, g); if (full) for (let i = 0; i < 6; i++) floorBox(0.95, 0.85, 0.04, MAT.panel, 0, -0.5 + i * 0.2, g, 0.14); g.visible = false; return g; };
      f.userData.load.visible = false; f.userData.load = { visible: false }; this.shipLoad = { empty: mk(false), full: mk(true) }; }
    tuneShadows(this.root);
  }

  // To-Be와 같은 에폭시 바닥(1.2 m 줄눈) · 지게차 통로(밝은 회색 — 주황 테두리는 건물 쪽) · 라인 이송 띠
  buildFloor() {
    const R = this.root;
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g2 = cv.getContext('2d'); g2.fillStyle = '#8d969f'; g2.fillRect(0, 0, 64, 64); g2.fillStyle = '#838c95'; g2.fillRect(0, 0, 64, 1); g2.fillRect(0, 0, 1, 64);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(B.w / 1.2, B.d / 1.2); tex.anisotropy = 4;
    flat(B.w, B.d, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }), 0, 0, 0, R);
    const first = S[ASIS_ORDER[0]], last = S[ASIS_ORDER.at(-1)], x0 = first.x - first.w / 2, x1 = last.x + last.w / 2;
    flat(x1 - x0, 1.6, MAT.aisle, (x0 + x1) / 2, 0, 0.003, R);   // 공정 간 이송 띠 (셀 바닥판 사이로 보임)
    for (const z of [B.lanes.supplyZ, B.lanes.shipZ]) flat(B.w - 6, 1.7, MAT.aisle, 0, z, 0.004, R);
    label('부품 공급 통로 (지게차)', 'lane-label big', 4, 0.05, B.lanes.supplyZ - 1.4, R);
    label('완성품 출하 통로 (지게차)', 'lane-label big', 4, 0.05, B.lanes.shipZ + 1.4, R);
  }

  buildStation(s) {
    const g = put(new THREE.Group(), s.x, 0, s.z, this.root), W = s.w, D = s.d;
    g.userData.kind = 'cell';
    const pad = flat(W, D, M.pad, 0, 0, 0.006, g); pad.userData.cellId = s.id; this.pickables.push(pad);
    // 펜스 (To-Be와 같은 노란 기둥 + 망): 이 라인은 공정 진행 방향(동·서)이 열려 있고 북·남 면만 막음
    const fg = put(new THREE.Group(), 0, 0, 0, g), H = 1.6;
    for (const side of s.fence) {
      const z = side === 'N' ? -D / 2 : D / 2;
      floorBox(W, 0.06, 0.04, MAT.fence, 0, z, fg, H - 0.06); floorBox(W, H - 0.1, 0.04, MAT.fenceMesh, 0, z, fg);
      for (const x of [-W / 2, W / 2]) floorBox(0.08, H, 0.08, MAT.fence, x, z, fg);
    }
    const tb = s.table;
    if (s.kind === 'convey') {   // 롤러 컨베이어
      const L = W - 0.6;
      for (const zz of [-0.62, 0.62]) floorBox(L, 0.12, 0.08, M.alu, 0, zz, fg, CONVEYOR_Y - 0.16);
      for (const x of [-L / 2 + 0.1, 0, L / 2 - 0.1]) for (const zz of [-0.62, 0.62]) floorBox(0.08, CONVEYOR_Y - 0.16, 0.08, M.alu, x, zz, fg);
      for (let x = -L / 2 + 0.15; x < L / 2; x += 0.25) { const r = cyl(0.04, 0.04, 1.2, MAT.steel, 10); r.rotation.x = Math.PI / 2; r.position.set(x, CONVEYOR_Y - 0.05, 0); fg.add(r); }
    } else if (s.kind === 'sub') {   // 서브 조립 소형 작업대
      floorBox(1.2, tb.y - 0.12, 0.8, M.stand, tb.lx, tb.lz, fg); floorBox(1.2, 0.12, 0.8, MAT.jig, tb.lx, tb.lz, fg, tb.y - 0.12);
    } else if (s.kind !== 'hem') {   // 고정 받침대 (AMR 상판 높이) — 지그는 아래에서 따로 (클램프가 움직임)
      floorBox(MAIN_JIG.w + 0.1, STAND_H, MAIN_JIG.d + 0.1, M.stand, tb.lx, tb.lz, fg);
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) floorBox(0.12, 0.02, 0.12, MAT.yellow, tb.lx + x * (MAIN_JIG.w / 2 - 0.05), tb.lz + z * (MAIN_JIG.d / 2 - 0.05), fg, STAND_H);
    }
    if (s.kind === 'inspect') { for (const x of [-1.3, 1.3]) floorBox(0.08, 2.5, 0.08, M.alu, x, -1.2, fg); floorBox(2.7, 0.08, 0.3, M.alu, 0, -1.2, fg, 2.5); floorBox(2.4, 0.05, 0.2, new THREE.MeshBasicMaterial({ color: 0xf4f8ff }), 0, -1.2, fg, 2.42); }
    mergeStatic(fg);
    // 메인지그 + 변형지그 (To-Be AMR 위와 같은 지그 — 여기서는 고정 받침대 위)
    let fixture = null;
    if (!['convey', 'sub', 'hem'].includes(s.kind)) {
      const holder = put(new THREE.Group(), tb.lx, STAND_H - 0.9, tb.lz, g), jig = makeMainJig();   // makeMainJig은 AMR 상판 0.9 m 기준
      holder.add(jig); fixture = makeFixture('HOOD'); jig.add(fixture);
    }
    // 설비 (To-Be 설비 모델 재사용) — 움직이는 부위(프레스 헤드·해밍 지그·모니터 화면)는 parts
    const equip = {};
    for (const e of s.equip) {
      const b = buildEquipment(e); b.group.position.set(e.lx, 0, e.lz); b.group.rotation.y = e.rot ?? 0; g.add(b.group);
      mergeStatic(b.group, objectsIn(b.parts)); (equip[e.kind] ??= []).push(b);
      if (e.kind === 'hemPress') {   // 프레스를 돌려 놓았으면 해밍 지그·램 판은 제품 방향(라인 방향)으로 되돌림
        for (const [k, j] of Object.entries(b.parts.hemJigs ?? {})) { j.visible = k === 'HOOD'; j.rotation.y = -(e.rot ?? 0); }
        if (b.parts.head) b.parts.head.rotation.y = -(e.rot ?? 0);
      }
    }
    let subPart = null;
    if (s.kind === 'sub') { subPart = put(new THREE.Group(), tb.lx, tb.y, tb.lz, g); put(box(0.7, 0.04, 0.12, M.part), 0, 0.03, -0.1, subPart); put(box(0.7, 0.04, 0.12, M.part), 0, 0.03, 0.1, subPart); put(box(0.12, 0.08, 0.36, M.part), 0, 0.06, 0, subPart); }
    const robots = s.robots.map((r) => {
      const base = put(new THREE.Group(), r.lx, 0, r.lz, g); base.rotation.y = baseYaw(r, r.face);
      floorBox(0.7, r.pedestal, 0.7, MAT.dark, 0, 0, base);
      const arm = makeArm(this.assets.arm6, r.scale); arm.root.position.y = r.pedestal; base.add(arm.root);
      arm.tip.add(makeTool(r.tool));
      const spark = put(mesh(new THREE.SphereGeometry(0.05, 8, 6), M.spark, false), 0, 0, 0, g); spark.visible = false;
      return { cfg: r, arm, base, q: null, spark };
    });
    const light = put(stackLight(), W / 2 - 0.3, 0, -D / 2 + 0.3, g);
    const hmi = put(makeHmi(), -W / 2 + 0.35, 0, D / 2 - 0.35, g);
    const south = ASIS_ORDER.indexOf(s.id) % 2 === 1;   // 라벨을 북·남 번갈아 (이웃 공정 라벨이 겹치지 않게)
    const lab = label('', 'cell-label', s.x, south ? 0.3 : 2.6, s.z + (south ? D / 2 + 0.6 : -D / 2), this.root);
    // 설비 정지 경보 (To-Be 설비 이상 표시와 같은 붉은 반투명 영역 + 표지)
    const alarm = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, 2.8, D - 0.2), new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.18, depthWrite: false }));
    alarm.position.y = 1.4; alarm.visible = false; g.add(alarm);
    const alarmSign = label('⛔ 설비 정지', 'alarm-sign', s.x, 2.2, s.z, this.root); alarmSign.visible = false;
    this.st[s.id] = { s, g, robots, light, lab, hmi, equip, fixture, subPart, alarm, alarmSign, html: '' };
  }

  // 공정 간 이송 롤러 컨베이어 — 앞 공정 지그 끝에서 다음 공정 지그까지 (제품이 그 위로 미끄러져 감, 높이가 다르면 경사)
  buildTransfer() {
    const g = put(new THREE.Group(), 0, 0, 0, this.root);
    for (const s of transferSegments()) {
      const L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0); if (L < 0.2) continue;
      const seg = put(new THREE.Group(), (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2, s.z, g); seg.rotation.z = Math.atan2(s.y1 - s.y0, s.x1 - s.x0);
      for (const zz of [-0.68, 0.68]) put(box(L, 0.1, 0.06, M.alu), 0, -0.07, zz, seg);
      for (let x = -L / 2 + 0.12; x < L / 2; x += 0.25) { const r = cyl(0.04, 0.04, 1.3, MAT.steel, 10); r.rotation.x = Math.PI / 2; r.position.set(x, -0.04, 0); seg.add(r); }
      const nLeg = Math.max(2, Math.ceil(L / 1.6));
      for (let i = 0; i < nLeg; i++) { const x = s.x0 + 0.1 + ((s.x1 - s.x0 - 0.2) * i) / (nLeg - 1), y = s.y0 + ((s.y1 - s.y0) * (x - s.x0)) / (s.x1 - s.x0) - 0.12; for (const zz of [-0.68, 0.68]) floorBox(0.06, y, 0.06, M.alu, x, s.z + zz, g); }
    }
    mergeStatic(g);
  }

  // 부품 랙(To-Be 패널 카트·부품 랙 모델) · 서브 조립품 대차 · 완성품 팔레트
  buildMaterial() {
    const R = this.root;
    this.racks = {};
    for (const [key, r] of Object.entries(ASIS_RACKS)) {
      const e = r.kind === 'rack' ? { kind: 'panelRack', w: 1.8, d: 1.4, h: 1.0, color: 0x2f9e57 } : { kind: 'partRack', w: 1.6, d: 1.2, h: 0.9, color: 0x2f6fb5 };
      const b = buildEquipment(e); b.group.position.set(r.x, 0, r.z); R.add(b.group);
      const lab = label('', 'lane-label big', r.x + (r.z > 0 ? -1.6 : 0), 1.2, r.z + (r.z > 0 ? 0.9 : -0.9), R);
      this.racks[key] = { items: b.parts.items ?? [], lab, html: '' };
    }
    const c = put(new THREE.Group(), SUB_CART.x, 0, SUB_CART.z, R);
    floorBox(0.9, 0.6, 0.7, M.alu, 0, 0, c, 0.15);
    for (const [x, z] of [[-0.4, -0.3], [0.4, -0.3], [-0.4, 0.3], [0.4, 0.3]]) put(cyl(0.07, 0.07, 0.05, MAT.black, 10), x, 0.07, z, c).rotation.z = Math.PI / 2;
    this.cart = c; this.cartItems = [];
    this.pallet = null;   // 팔레트·대차 칸은 라인 모델의 용량으로 (update에서 처음·바뀔 때 만듦)
  }
  // 서브 조립품 대차 칸 (n칸)
  ensureCart(n) {
    if (this.cartItems.length === n) return;
    for (const p of this.cartItems) this.cart.remove(p);
    this.cartItems = Array.from({ length: n }, (_, i) => floorBox(0.7, 0.08, 0.25, M.part, 0, -0.17 * (n - 1) + i * 0.34, this.cart, 0.76));
  }
  // 완성품 팔레트 (제품을 세워 적재, cap칸) — To-Be 출하 랙과 같은 색
  ensurePallet(cap) {
    if (this.pallet?.items.length === cap) return;
    if (this.pallet) this.root.remove(this.pallet.g);
    const ps = S[ASIS_PALLET.station], z0 = ASIS_PALLET.slotZ0, z1 = z0 + (cap - 1) * ASIS_PALLET.pitch;
    const pg = put(new THREE.Group(), ps.x + ASIS_PALLET.lx, 0, ps.z, this.root);
    floorBox(1.9, ASIS_PALLET.baseY, z1 - z0 + 0.6, M.pallet, 0, (z0 + z1) / 2, pg);
    for (const x of [-0.95, 0.95]) for (const z of [z0 - 0.3, z1 + 0.3]) floorBox(0.07, 1.5, 0.07, M.pallet, x, z, pg);
    for (const x of [-0.95, 0.95]) floorBox(0.07, 0.07, z1 - z0 + 0.6, M.pallet, x, (z0 + z1) / 2, pg, 1.5);
    this.pallet = { g: pg, items: Array.from({ length: cap }, (_, i) => { const sl = palletSlot(i); const p = put(box(1.5, 1.2, 0.05, MAT.panel), 0, sl[1], sl[2], pg); p.visible = false; return p; }) };
    tuneShadows(pg);
  }

  update(line, t) {
    const m = line.model, tSec = t / 1000, plans = planAll(m, t);
    for (const [id, v] of Object.entries(this.st)) {
      const s = m.st[id], pl = plans[id];
      for (const rb of v.robots) {
        const tg = pl.robots[rb.cfg.id], sol = solveRobot(rb.cfg, tg, rb.q);
        if (sol.ok || !rb.q) rb.q = sol.q;
        rb.arm.pose(...rb.q);
        rb.spark.visible = !!tg.fire && Math.floor(tSec * 20) % 2 === 0;
        if (rb.spark.visible) rb.spark.position.set(...tg.p);
      }
      const P = v.equip.hemPress?.[0]?.parts;
      if (P?.head) P.head.position.y = P.headDown + (P.headUp - P.headDown) * pl.press;
      if (v.fixture) {
        const wu = workU(s, t), held = s.job && ['BUSY', 'BLOCKED', 'WAIT_MAT', 'DOWN'].includes(s.state);
        const closed = !held ? false : v.s.kind === 'load' ? wu == null || wu >= 0.62 : v.s.kind === 'unload' ? wu == null ? s.state !== 'BLOCKED' : wu < 0.15 : true;
        setClamps(v.fixture, closed ? 0 : 1);
      }
      if (v.subPart) v.subPart.visible = subPartsOn(s, workU(s, t));
      v.light.userData.set(LIGHT[s.state] ?? 'IDLE', tSec);
      const u = s.state === 'BUSY' ? workU(s, t) : null, ko = ASIS_STATE_KO[s.state] ?? s.state;
      v.hmi.userData.draw(id, ko, HMI_COL[s.state] ?? '#4fa3ff', s.job && s.job !== 'SUB' ? s.job : `처리 ${s.done}대`);
      const html = `<b>${id}</b>${v.s.name}<small>${ko} · 처리 ${s.done}</small>${u != null ? `<small class="step">작업 ${Math.round(u * 100)}% · ${Math.max(0, (s.t1 - t) / 1000).toFixed(0)}s</small>` : `<small>To-Be ${v.s.tobe.join('·')}</small>`}`;
      if (html !== v.html) { v.lab.element.innerHTML = html; v.html = html; v.lab.element.classList.toggle('alert', s.state === 'WAIT_MAT' || s.state === 'DOWN'); }
      v.alarm.visible = v.alarmSign.visible = s.state === 'DOWN';
      if (v.alarm.visible) v.alarm.material.opacity = 0.12 + 0.12 * (Math.floor(tSec * 2) % 2);
    }
    for (const [key, r] of Object.entries(this.racks)) {   // To-Be처럼 남은 양에 비례해 적재물 표시
      const sid = ASIS_RACKS[key].station, ss = m.st[sid], su = workU(ss, t);
      const n = m.racks[key].stock + (ss.state === 'BUSY' && su != null && su < pickAt(sid, ss) ? 1 : 0), cap = m.racks[key].cap;   // 작업 시작 때 꺼낸 것으로 계산되지만 작업자가 집을 때까지는 랙에 보임
      r.items.forEach((p, i) => (p.visible = i < Math.ceil((Math.min(n, cap) / cap) * r.items.length)));
      const html = `${m.racks[key].label} ${n}${m.racks[key].pending ? ' ⟳' : ''}`;
      if (html !== r.html) { r.lab.element.textContent = html; r.html = html; }
    }
    this.ensureCart(m.run.subBuf); this.ensurePallet(m.pallet.cap);
    const fd = m.st[ASIS_ORDER[0]], onCart = m.subBuf - (subDelivering(fd, workU(fd, t)) ? 1 : 0);
    this.cartItems.forEach((p, i) => (p.visible = i < onCart));
    this.pallet.g.visible = true;   // 지게차가 빈 팔레트로 바꿔 놓는 순간(왕복 절반) 내용물이 비워짐 (라인 모델 pallet.n)
    this.pallet.items.forEach((p, i) => (p.visible = i < m.pallet.n));
    const live = new Set();
    for (const p of Object.values(m.products)) {
      const pose = productPose(m, p, t, plans); if (!pose) continue;
      live.add(p.id);
      let g = this.products[p.id];
      if (!g) { g = this.products[p.id] = makeProduct('HOOD'); g.userData.kind = 'product'; this.root.add(g); tuneShadows(g); }
      g.position.set(pose.x, pose.y, pose.z); g.rotation.set(pose.tilt, 0, 0);
      const lk = productLook(m, p, t, plans);
      if (lk.mask) maskParts(g, lk.mask);
      else { unmask(g); styleProduct(g, { stage: lk.stage, qc: null }, lk.fold); }
      setWelds(g, lk.welds); setBead(g, lk.fold >= 1 ? 'none' : lk.bead);
    }
    for (const [id, g] of Object.entries(this.products)) if (!live.has(id)) { this.root.remove(g); delete this.products[id]; }
    for (const { op, g } of this.ops) { const o = operatorPose(m, op, t); g.position.set(o.x, 0, o.z); g.rotation.y = o.heading; poseOperator(g, o, tSec); }
    const fp = forkliftPoses(m, t);
    for (const [k, f] of Object.entries(this.fork)) { const p = fp[k]; f.position.set(p.x, 0, p.z); f.rotation.y = p.heading; f.userData.load.visible = p.loaded; }
    const su = fp.ship.u;   // 출하 지게차: 갈 때 빈 팔레트 → 현장에서 바꿔 놓음 → 가득 찬 팔레트를 싣고 후진
    this.shipLoad.empty.visible = su != null && su < 0.5; this.shipLoad.full.visible = su != null && su >= 0.5;
  }

  // 건물의 지게차 통로 표시(buildBuilding opts.forklifts)용 경로 — 랙마다 + 팔레트
  static forkliftLanes(m) {
    return [...Object.keys(ASIS_RACKS).map((k) => ({ route: supplyRoute(k) })), { route: shipRoute(m) }];
  }

  focusOf(id) {
    const s = S[id];
    return { pos: new THREE.Vector3(s.x, 7.5, s.z + s.d / 2 + 6.5), target: new THREE.Vector3(s.x, 0.8, s.z) };
  }
  workPoint(id) {   // 작업 추적: 그 공정 로봇 툴 끝 평균 (없으면 null)
    const v = this.st[id]; if (!v?.robots.length) return null;
    const p = new THREE.Vector3();
    for (const rb of v.robots) p.add(rb.arm.tip.getWorldPosition(new THREE.Vector3()));
    return p.divideScalar(v.robots.length);
  }
}
