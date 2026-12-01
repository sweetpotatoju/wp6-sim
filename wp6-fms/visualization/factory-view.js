// 공장 3D 뷰 — 모델을 읽기만 하고(docs/04 의존 규칙 D3), 모든 움직임은 시뮬레이션 시각 t의 함수로 그린다.
// P3: 배치(셀·설비·로봇) + AMR 이동·도킹 + 지그·제품 탑재 관계 + 셀 상태 표시 + 설비 동작(프레스 헤드·검사 카메라).
// P4: C01~C05 로봇 작업 동작 (cell-motion.js — 동작 계획 + 해석적 IK), 운반 부품, 용접 자국·스파크, 실링 비드 진행.
import * as THREE from 'three';
import { BUILDING, AISLE, CELLS, AUX, POCKETS, QH_SLOTS, frameOf, frameToWorld } from '../config/layout.js';
import { QUALITY } from '../config/quality.js';
import { FORKLIFTS, forkliftPose } from '../config/building.js';
import { makeForklift } from './building.js';
import { makeHmi, makeSafetyDoor } from './equipment-detail.js';

// 보류·격리 구역 바닥: 빨간 빗금 (P14-A)
function hatchMat() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'); g.fillStyle = '#b98a8a'; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#c62828'; g.lineWidth = 8;
  for (let i = -64; i < 128; i += 22) { g.beginPath(); g.moveTo(i, 64); g.lineTo(i + 64, 0); g.stroke(); }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(6, 5);
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
}
import { CELL_EQUIP } from '../config/cells.js';
import { baseOf } from '../config/parallel.js';
import { network } from '../logistics/network.js';
import { amrPose } from '../logistics/motion.js';
import { productPose } from '../logistics/placement.js';
import { MAT, put, flat, label, floorBox, box, stackLight, tuneShadows, mergeStatic, objectsIn } from './kit.js';
import { makeArm, makeTool } from './robot.js';
import { buildEquipment } from './equipment.js';
import { makeAmr, makeMainJig, makeFixture, makeProduct, styleProduct, setClamps, setWelds, setBead, maskParts, unmask, showHinges } from './carriers.js';
import { CellMotion } from './cell-motion.js';
import { baseYaw, homeQ, stepProgress, planJcs, rollerPhase } from '../operations/motion-plan.js';
import { recipeGeometry } from '../operations/recipe-geometry.js';
import { carrierOf, hemJigPose } from '../logistics/placement.js';
import { PRODUCT_Y } from '../config/cells.js';

const STAGE_ORDER = ['RELEASED', 'KITTED', 'LOCATED', 'WELDED', 'SEALED', 'HEMMED_ON_HEMJIG', 'HEMMED', 'MOUNTED', 'INSPECTED', 'SHIPPED', 'SCRAPPED'];
const PNAME = { HOOD: '후드', DOOR: '도어' };
const STATE_KO = { IDLE: '대기', BUSY: '작업 중', DONE: '배출 대기', BLOCKED: '막힘', FAULT: '설비 이상', STOPPED: '정지 중', MAINT: '정비 중', WAIT_MAT: '자재·랙 대기' };

export class FactoryView {
  constructor(scene, assets) {
    this.scene = scene; this.assets = assets;
    this.root = new THREE.Group(); scene.add(this.root);
    this.cells = {}; this.amrs = {}; this.fixtures = {}; this.products = {}; this.pickables = [];
    this.buildFloor();
    for (const c of CELLS) this.buildCell(c);
    for (const a of AUX) this.buildCell(a);   // JCS · QHZ(품질 보류·격리, P14-A)
    for (const p of POCKETS) flat(p.w, p.d, new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.45 }), p.x, p.z, 0.014, this.root);
    label('대기 포켓', 'lane-label', POCKETS[0].x, 0.05, POCKETS[0].z, this.root); label('대기 포켓', 'lane-label', POCKETS[1].x, 0.05, POCKETS[1].z, this.root);
    this.motion = new CellMotion(this);
    this.forklifts = FORKLIFTS.map((f) => { const g = makeForklift(f.kind); g.userData.kind = 'forklift'; this.root.add(g); return { f, g }; });   // C-9
    tuneShadows(this.root);
  }

  buildFloor() {
    const R = this.root;
    // 에폭시 바닥 (1.2 m 줄눈 패턴) — P14-A
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g2 = cv.getContext('2d'); g2.fillStyle = '#8d969f'; g2.fillRect(0, 0, 64, 64); g2.fillStyle = '#838c95'; g2.fillRect(0, 0, 64, 1); g2.fillRect(0, 0, 1, 64);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(BUILDING.w / 1.2, BUILDING.d / 1.2); tex.anisotropy = 4;
    flat(BUILDING.w, BUILDING.d, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }), 0, 0, 0, R);
    flat(AISLE.eastLink.x - AISLE.westLink.x, AISLE.halfWidth * 2, MAT.aisle, (AISLE.eastLink.x + AISLE.westLink.x) / 2, 0, 0.004, R);
    flat(3.2, 17, MAT.aisle, AISLE.eastLink.x, 0, 0.004, R);
    flat(3.2, AISLE.halfWidth * 2 + 1, MAT.aisle, AISLE.westLink.x, 0, 0.004, R);
    // 경로망 차로 표시: 차로 간선은 녹색 선, 입구·연결로는 청색 선 (구성도 IMG-1.4)
    const net = network(), green = new THREE.LineBasicMaterial({ color: 0x2fbf5a }), blue = new THREE.LineBasicMaterial({ color: 0x2f7fe6 });
    const drawn = new Set();
    for (const e of net.edges) {
      if (drawn.has(e.key) || e.kind === 'cell') continue; drawn.add(e.key);
      const a = net.nodes[e.a], b = net.nodes[e.b];
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, 0.012, a.z), new THREE.Vector3(b.x, 0.012, b.z)]);
      R.add(new THREE.Line(geo, e.kind === 'lane' && !(a.kind === 'lane' && b.kind === 'lane' && a.x === b.x) ? green : blue));
      if (e.kind === 'lane' && !e.bidir && a.z === b.z) {   // 방향 화살표
        const tri = new THREE.Mesh(new THREE.CircleGeometry(0.32, 3), new THREE.MeshBasicMaterial({ color: 0x1f6fe0 }));
        tri.rotation.set(-Math.PI / 2, 0, b.x > a.x ? 0 : Math.PI); tri.position.set((a.x + b.x) / 2, 0.013, a.z);
        R.add(tri);
      }
    }
    // AMR 교차로 (차로와 입구·연결로가 만나는 곳): 노란 사각 + 정지선 (P14-A)
    const cross = new THREE.MeshBasicMaterial({ color: 0xe8b923, transparent: true, opacity: 0.35, depthWrite: false });
    const junc = new Set(net.edges.filter((e) => e.kind === 'spur' || (e.kind === 'lane' && net.nodes[e.a].x === net.nodes[e.b].x)).flatMap((e) => [e.a, e.b]).filter((id) => net.nodes[id].kind === 'lane'));
    for (const id of junc) { const n = net.nodes[id]; flat(1.5, 1.5, cross, n.x, n.z, 0.011, R); }
    for (const lane of AISLE.lanes) label(lane.label, 'lane-label', lane.dir > 0 ? -18 : 18, 0.05, lane.z * 1.7, R);
    label(AISLE.eastLink.label, 'lane-label', AISLE.eastLink.x + 1.7, 0.05, 0, R);
  }

  buildCell(c) {
    const R = this.root, g = new THREE.Group(); g.userData.kind = 'cell';
    g.position.set(c.x, 0, c.z); g.rotation.y = c.yaw; R.add(g);
    const W = c.id === 'JCS' ? c.d : c.w, D = c.id === 'JCS' ? c.w : c.d;   // 셀 기준 폭(lx)·깊이(lz)
    const padMat = c.role === 'quality' ? hatchMat() : new THREE.MeshStandardMaterial({ color: c.role === 'amr-depot' ? 0x7d9a8c : c.role === 'aux' ? 0xb59a6a : 0x9aa6b2, roughness: 0.9 });
    const pad = flat(W, D, padMat, 0, 0, 0.006, g);
    // AMR 도킹 구역 (셀별 space.dock, P14-A): 파란 테두리 + 위치 결정 마커
    const dk = c.space?.dock;
    if (dk) { const m2 = new THREE.MeshBasicMaterial({ color: 0x2f7fe6 }); for (const [w, d, x, z] of [[dk.w, 0.06, 0, -dk.d / 2], [dk.w, 0.06, 0, dk.d / 2], [0.06, dk.d, -dk.w / 2, 0], [0.06, dk.d, dk.w / 2, 0]]) put(flat(w, d, m2, 0, 0, 0.012), dk.lx + x, 0.012, dk.lz + z, g); }
    // QH 칸 표시: 설정된 칸 수만 (config/quality.js qhSlots)
    if (c.id === 'QHZ') for (const s of QH_SLOTS.slice(0, QUALITY.qhSlots)) { const m2 = new THREE.MeshBasicMaterial({ color: 0xffffff }); for (const [w, d, x, z] of [[1.8, 0.08, 0, -1.15], [1.8, 0.08, 0, 1.15], [0.08, 2.3, -0.9, 0], [0.08, 2.3, 0.9, 0]]) put(flat(w, d, m2, 0, 0, 0.013), s.lx + x, 0.013, s.lz + z, g); const p = frameToWorld(c, s.lx, s.lz - 1.3); label(s.id, 'lane-label big', p.x, 0.05, p.z, R); }
    pad.userData.cellId = c.id; this.pickables.push(pad);
    // 펜스: 뒤·옆 (앞면 = 통로 쪽 개방), 기둥 + 망
    const H = 1.6;
    const fg = put(new THREE.Group(), 0, 0, 0, g);   // 펜스는 움직이지 않음 → 재질별로 합침 (P8)
    const fence = (w, d, x, z) => { floorBox(w, 0.06, d, MAT.fence, x, z, fg, H - 0.06); floorBox(w, H - 0.1, d, MAT.fenceMesh, x, z, fg); };
    fence(W, 0.04, 0, -D / 2); fence(0.04, D, -W / 2, 0); fence(0.04, D, W / 2, 0);
    for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) floorBox(0.08, H, 0.08, MAT.fence, x, z, fg);
    mergeStatic(fg);
    put(flat(2.4, 0.5, new THREE.MeshBasicMaterial({ color: 0x1f6fe0 }), 0, D / 2 - 0.25, 0.013), 0, 0.013, D / 2 - 0.25, g);
    const light = put(stackLight(), W / 2 - 0.3, 0, -D / 2 + 0.3, g);
    // B-4: HMI 단말(앞 모서리, 통로 쪽) · 정비 쪽 안전문 (셀 공간 데이터 space.maint 첫 면)
    let hmi = null;
    if (c.role === 'process') hmi = put(makeHmi(), -W / 2 + 0.35, 0, D / 2 - 0.35, g);
    const side = c.space?.maint?.sides?.[0];
    if (side && c.role !== 'quality') { const dr = put(makeSafetyDoor(), side === 'back' ? W / 2 - 1.4 : side === 'west' ? -W / 2 : W / 2, 0, side === 'back' ? -D / 2 : -D / 2 + 1.2, g); if (side !== 'back') dr.rotation.y = Math.PI / 2; }
    // 설비·로봇
    // C05는 해밍 설비 두 구성(press · roller)을 모두 만들어 두고 설정(m.cfg.hemEquip)에 맞는 것만 보인다
    const eq = CELL_EQUIP[baseOf(c.id)] ?? { robots: [], equip: [] }, equip = {}, hemParts = [];   // 병렬 2호기(C03B)는 1호기와 같은 설비 구성
    for (const e of eq.equip) { const b = buildEquipment(e); b.cfg = e; b.group.position.set(e.lx, 0, e.lz); b.group.rotation.y = e.rot ?? 0; g.add(b.group); mergeStatic(b.group, objectsIn(b.parts)); (equip[e.kind] ??= []).push(b); if (e.hem) hemParts.push({ hem: e.hem, obj: b.group }); }
    const robots = eq.robots.map((r) => {
      // 베이스는 작업 방향(도킹한 AMR 쪽)으로 돌려 설치 — J1이 0° 근처에서 움직인다
      const base = put(new THREE.Group(), r.lx, 0, r.lz, g);
      base.rotation.y = baseYaw(r, c.dock ?? { lx: 0, lz: 0 });
      floorBox(0.7, r.pedestal, 0.7, MAT.dark, 0, 0, base);
      const arm = makeArm(this.assets.arm6, r.scale); arm.root.position.y = r.pedestal; base.add(arm.root);
      // 툴 체인저가 있는 로봇은 툴을 모두 달아 두고 쓰는 것만 보인다
      const tools = {};
      for (const kind of r.tools ?? [r.tool]) { const tl = makeTool(kind); tl.visible = kind === r.tool; arm.tip.add(tl); tools[kind] = tl; }
      arm.home = homeQ(); arm.pose(...arm.home);
      if (r.hem) hemParts.push({ hem: r.hem, obj: base });
      return { cfg: r, arm, base, tools };
    });
    // 라벨 (구성도처럼 셀 위쪽) + 정지 중 표시판 (IMG-6)
    const top = frameToWorld(c, 0, -D / 2);
    const lab = label('', `cell-label ${c.role === 'amr-depot' ? 'depot' : c.role === 'aux' ? 'aux' : ''}`, top.x, 2.6, top.z, R);
    const stopSign = label('정지 중', 'stop-sign', c.x, 3.3, c.z, R); stopSign.visible = false;
    // 설비 이상 경보 (IMG-6): 셀을 덮는 붉은 반투명 영역 + 경고 표시 — 시뮬레이션 시각으로 깜빡임
    const alarmMat = new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.18, depthWrite: false });
    const alarm = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, 2.8, D - 0.2), alarmMat); alarm.position.y = 1.4; alarm.visible = false; g.add(alarm);
    const alarmSign = label('⚠ 설비 이상', 'alarm-sign', c.x, 2.2, c.z, R); alarmSign.visible = false;
    this.cells[c.id] = { c, g, light, equip, robots, lab, stopSign, alarm, alarmSign, hemParts, hmi, html: '' };
  }

  amrView(id) {
    if (this.amrs[id]) return this.amrs[id];
    const g = makeAmr(this.assets.amr, id), jig = makeMainJig(); g.userData.kind = 'amr';
    g.add(jig); this.root.add(g); tuneShadows(g);
    const holdSign = label('⏸ 판정 대기', 'hold-sign', 0, 2.5, 0, g); holdSign.visible = false;   // 품질 보류(HOLD) 제품을 실은 AMR (P13)
    return (this.amrs[id] = { g, jig, fixtureId: null, fixture: null, holdSign });
  }

  update(m, t) {
    const tSec = t / 1000;
    if (this.hemMode !== m.cfg.hemEquip) {   // 해밍 설비 구성 (시나리오마다 다를 수 있음)
      this.hemMode = m.cfg.hemEquip;
      for (const v of Object.values(this.cells)) for (const h of v.hemParts) h.obj.visible = h.hem === this.hemMode;
    }
    const mo = this.motion.update(m, t);   // 로봇 관절·툴·운반 부품 + 제품별 표시 지시
    for (const { f, g } of this.forklifts) {   // 지게차 (C-9): 보충·반출 작업 시각에 맞춰 전용 통로를 오감
      const trip = f.kind === 'supply' ? m.material?.supply.trip : m.material?.ship.trip, p = forkliftPose(f, trip, t);
      g.position.set(p.x, 0, p.z); g.rotation.y = p.heading; g.userData.load.visible = p.loaded;
    }
    this.updateJcs(m, t);
    // AMR + 메인지그 + 변형지그 (탑재 관계 그대로)
    for (const a of Object.values(m.amrs)) {
      const v = this.amrView(a.id), p = amrPose(m, a, t);
      v.g.position.set(p.x, 0, p.z); v.g.rotation.y = p.heading;
      const fxId = m.mainJigs[a.mainJigId].fixtureId;
      if (v.fixtureId !== fxId) {
        if (v.fixture) v.jig.remove(v.fixture);
        if (v.fixtureNew) { v.jig.remove(v.fixtureNew); v.fixtureNew = null; }
        v.fixture = makeFixture(m.fixtures[fxId].type); v.jig.add(v.fixture); v.fixtureId = fxId;
      }
      // JCS 교체 중: 갠트리가 옛 지그를 들어 가고 새 지그를 내려놓는 시각에 맞춰 AMR 위 지그를 바꿔 보인다
      const jp = this.jcsPlan && this.jcsPlan.amr === a.id ? this.jcsPlan : null;
      v.fixture.visible = !jp || jp.onAmr === 'from';
      if (jp?.onAmr === 'to') { if (!v.fixtureNew) { v.fixtureNew = makeFixture(jp.to); v.jig.add(v.fixtureNew); } v.fixtureNew.visible = true; }
      else if (v.fixtureNew) v.fixtureNew.visible = false;
      // 클램프: 제품이 지그 위에 있고 키팅 이후면 닫힘, 제품이 이재 중이거나 C09 언로딩 단계부터 열림
      const prod = a.productId ? m.products[a.productId] : null, cell = m.cells[a.at], step = (cell && stepProgress(cell, t)?.id) ?? '';   // 순간 정지 중에는 앞 단계 기준
      const onJig = prod && !String(prod.at).startsWith('gripper') && !String(prod.at).startsWith('hemjig');
      setClamps(v.fixture, mo.clamps.has(a.id) ? mo.clamps.get(a.id) : onJig && prod.stage !== 'RELEASED' && !['C09-2', 'C09-3'].includes(step) ? 0 : 1);
      // LED: 정지 = 빨강 깜빡임 · 운행 제외 = 보라 · 이동 = 파랑 · 막힘 = 주황 · 충전 = 초록
      const busy = a.halt ? (Math.floor(tSec * 2) % 2 ? 0xff2020 : 0x400000) : a.excluded ? 0xb070ff : a.state === 'MOVING' ? 0x2aa8ff : a.state === 'BLOCKED' ? 0xffb020 : a.charging ? 0x3ddc84 : a.state === 'IN_CELL' ? 0x7fd0ff : 0x8899aa;
      v.g.userData.led.emissive.setHex(busy);
      const q = a.productId ? m.products[a.productId]?.qc : null;
      v.holdSign.visible = q === "hold"; if (q === "hold") v.holdSign.element.textContent = `⏸ ${a.woId.slice(3)}`;   // 짧게 (이웃 칸 표지와 겹치지 않게)
      // AMR 정지 경고 표시 (SC-3) — 차체 위
      if (a.halt && !v.sign) { v.sign = label('', 'alarm-sign', 0, 2.3, 0, v.g); }
      if (v.sign) { v.sign.visible = !!a.halt; if (a.halt) v.sign.element.textContent = `⛔ ${a.id} 정지 · ${Math.max(0, Math.round((a.halt.until - t) / 1000))}s`; }
    }
    // 제품: 진행 중인 것만 (출하·격리는 랙 수량으로 표시)
    const live = new Set();
    for (const p of Object.values(m.products)) {
      if (p.stage === 'SHIPPED' || p.stage === 'SCRAPPED') continue;
      const info = mo.products.get(p.id);
      let pose;
      if (info?.pose) pose = info.pose;                                   // 로봇이 들고 있음 (C05 이재)
      else if (info?.place === 'hemjig') pose = hemJigPose(info.cell);
      else if (info?.place === 'jig') { const a = carrierOf(m, p.id), ap = a && amrPose(m, a, t); pose = ap && { x: ap.x, y: PRODUCT_Y, z: ap.z, heading: ap.heading }; }
      else pose = productPose(m, p, t);
      if (!pose) continue;
      live.add(p.id);
      let g = this.products[p.id];
      if (!g) { g = this.products[p.id] = makeProduct(p.type); g.userData.kind = 'product'; this.root.add(g); tuneShadows(g); }
      g.position.set(pose.x, pose.y, pose.z); g.rotation.y = pose.heading;
      const fold = this.foldOf(m, p, t);
      if (info?.mask && p.stage === 'RELEASED') maskParts(g, info.mask);   // C01 적재 중: 지그에 올라간 부품만
      else { unmask(g); styleProduct(g, p, fold); if (info?.hinges) showHinges(g, info.hinges); }
      const reached = (s) => STAGE_ORDER.indexOf(p.stage) >= STAGE_ORDER.indexOf(s);
      const foldN = typeof fold === 'number' ? fold : fold.min;
      setWelds(g, info?.welds ?? (reached('WELDED') && foldN < 1 ? 'all' : 'none'));
      setBead(g, info?.seal ?? (reached('SEALED') && foldN < 1 ? 'all' : 'none'));
    }
    for (const [id, g] of Object.entries(this.products)) if (!live.has(id)) { this.root.remove(g); delete this.products[id]; }
    // 셀 상태
    for (const [id, v] of Object.entries(this.cells)) {
      const c = m.cells[id];
      if (id === 'QHZ') { this.updateQuality(m, t, v); continue; }
      if (!c) { v.light.userData.set(m.jcs.amr && m.amrs[m.jcs.amr].state === 'SWAP' ? 'BUSY' : 'IDLE', tSec); continue; }
      v.light.userData.set(c.state, tSec);
      v.stopSign.visible = c.state === 'STOPPED' || c.state === 'MAINT';
      v.stopSign.element.textContent = c.state === 'MAINT' ? '정비 중' : '정지 중';
      const alarmOn = !!c.fault || (!!c.warn && !c.maint && !m.cfg.faults.warnTypes[c.warn.code]?.silent);   // 정비 중이면 조치 진행 중 → '정비 중' 표지만
      v.alarm.visible = alarmOn; v.alarmSign.visible = alarmOn;
      if (alarmOn) { v.alarm.material.opacity = 0.12 + 0.12 * (Math.floor(tSec * 2) % 2); v.alarmSign.element.textContent = c.fault ? '⛔ 설비 고장' : `⚠ ${m.cfg.faults.warnTypes[c.warn.code]?.label ?? '설비 이상'}`; }
      const op = c.op, step = op && op.idx >= 0 ? op.steps[op.idx] : null;
      // 설비 동작: 해밍 프레스 헤드 (C05 '해밍 설비 작동' 단계), 검사 카메라 (C07 스캔 단계)
      if (v.equip.hemTable) {   // 롤러 해밍 테이블: 지금 제품 종류의 해밍 지그만
        const J = v.equip.hemTable[0].parts.hemJigs, cur = c.slot && m.amrs[c.slot].productId ? m.products[m.amrs[c.slot].productId].type : null;
        if (cur) for (const [k, j] of Object.entries(J)) j.visible = k === cur;
      }
      if (v.equip.hemPress) {
        const P = v.equip.hemPress[0].parts; let y = P.headUp;
        if (P.hemJigs) { const cur = c.slot && m.amrs[c.slot].productId ? m.products[m.amrs[c.slot].productId].type : null; if (cur) for (const [k, j] of Object.entries(P.hemJigs)) j.visible = k === cur; }
        const sp = stepProgress(c, t);   // 정지 중에는 정지한 순간의 진행률 → 헤드도 그 높이에서 멈춤
        if (sp?.id === 'C05-5') y = P.headUp + (P.headDown - P.headUp) * Math.abs(Math.sin(sp.u * Math.PI * 2));
        P.head.position.y = y;
      }
      if (v.equip.inspectFrame) {
        const P = v.equip.inspectFrame[0].parts, scan = step?.id === 'C07-2';
        let y = P.headUp;
        if (scan) { const k = Math.min(1, (t - op.stepT0) / Math.max(1, op.stepT1 - op.stepT0)); y = P.headUp + (P.headDown - P.headUp) * Math.sin(Math.PI * Math.min(1, k * 1.2)); }
        P.head.position.y = y; P.beam.visible = scan && op.remaining == null;
      }
      if (v.equip.monitor) {
        const last = [...m.log].reverse().find((e) => e.type === 'INSPECT_RESULT');
        v.equip.monitor[0].parts.screen.material = !last ? MAT.screenOff : last.qc === 'ok' ? MAT.screenOk : MAT.screenNg;
      }
      if (v.equip.shipRack) {   // 선반 5단: 지금 쓰는 출하 랙에 쌓인 수 (C-9: 다 차면 지게차가 반출하고 다른 랙으로 교대)
        const items = v.equip.shipRack[0].parts.items, S = m.material?.ship, n = S ? S.racks[S.active].n : 0;
        items.forEach((p, i) => (p.visible = i < n));
      }
      if (v.equip.panelRack && m.material) {   // C01 부품 카트: 남은 세트 수에 비례 (C-9)
        const items = v.equip.panelRack[0].parts.items, s = m.material.supply;
        items.forEach((p, i) => (p.visible = i < Math.ceil((s.stock / m.cfg.material.supply.cap) * items.length)));
      }
      if (v.equip.quarantineRack) v.equip.quarantineRack[0].parts.items.forEach((p) => (p.visible = m.stats.scrapped > 0));
      // 라벨
      const wo = c.slot ? m.amrs[c.slot].woId : null;
      const left = step ? Math.max(0, ((op.remaining ?? (op.stepT1 - t)) / 1000)).toFixed(0) : null;
      const html = `<b>${id}</b>${v.c.name}<small>${STATE_KO[c.state] ?? c.state}${wo ? ` · ${PNAME[m.wos[wo].type] ?? ''} ${wo}` : ''}</small>${step ? `<small class="step">${step.name} · ${left}s</small>` : v.c.sub ? `<small>${v.c.sub}</small>` : ''}`;
      if (html !== v.html) { v.lab.element.innerHTML = html; v.html = html; v.lab.element.classList.toggle('alert', c.state === 'FAULT' || c.state === 'STOPPED'); }
      v.lab.element.classList.toggle('minor', !!step?.minor);
      if (v.hmi) v.hmi.userData.draw(id, STATE_KO[c.state] ?? c.state, { BUSY: '#3ddc84', FAULT: '#ff6b6b', STOPPED: '#ffc65a', MAINT: '#ffc65a', BLOCKED: '#ffc65a', WAIT_MAT: '#ffc65a' }[c.state] ?? '#4fa3ff', wo ?? `처리 ${c.processed}대`);
    }
    const jv = this.cells.JCS;
    const jhtml = `<b>JCS</b>변형지그 교체<small>보조 설비 · ${m.jcs.amr ? `${m.jcs.amr} ${m.amrs[m.jcs.amr].state === 'SWAP' ? '교체 중' : '대기'}` : '비어 있음'}</small>`;
    if (jv.html !== jhtml) { jv.lab.element.innerHTML = jhtml; jv.html = jhtml; }
  }

  // QHZ 품질 보류·격리 구역 (P12): HOLD 수 · QZ 리프트 승강 · 격리 랙 적재 수 — 모델(m.qh · m.qz)이 아직 없으면 빈 상태
  updateQuality(m, t, v) {
    const qh = Object.values(m.qh ?? {}), hold = qh.filter((s) => s.amr && m.products[m.amrs[s.amr].productId]?.qc === 'hold').length, used = qh.filter((s) => s.amr).length;
    v.light.userData.set(hold ? 'BLOCKED' : used ? 'BUSY' : 'IDLE', t / 1000);
    const L = v.equip.qzLift?.[0]?.parts, u = m.qz?.unload ? Math.min(1, Math.max(0, (t - m.qz.unload.t0) / m.qz.unload.ms)) : 0;
    if (L) L.platform.position.y = L.y0 + L.rise * Math.min(1, 2 * u);   // 앞 절반: 들어 올림 → 뒤 절반: 격리 랙으로 (제품은 placement 'lift:QZ')
    const R = v.equip.quarantineRack?.[0]?.parts.items; if (R) R.forEach((p, i) => (p.visible = i < Math.min(R.length, m.stats.scrapped)));
    const html = `<b>QH·QZ</b>품질 보류·격리<small>보류 ${hold} · 대기 ${used - hold} / ${qh.length}칸 · 격리 ${m.stats.scrapped}${m.qz?.unload ? ' · 리프트 하역 중' : ''}</small>`;
    if (html !== v.html) { v.lab.element.innerHTML = html; v.html = html; v.lab.element.classList.toggle('alert', hold > 0); }
  }

  // JCS: 갠트리 브리지·리프터, 들고 있는 변형지그, 제품별 보관 스택 (모두 교체 시작 시각 기준)
  updateJcs(m, t) {
    const v = this.cells.JCS, G = v.equip.jcsGantry?.[0]?.parts;
    if (!G) return;
    const rackN = (type) => Object.values(m.fixtures).filter((f) => f.rack && f.type === type).length;
    const STACK_Y = 0.5, PITCH = 0.2;
    const stackTop = (type, placing) => STACK_Y + (rackN(type) - (placing ? 0 : 1)) * PITCH;
    const jp = (this.jcsPlan = planJcs(m, t, CELL_EQUIP.JCS.equip.find((e) => e.kind === 'jcsGantry').travel, stackTop));
    const x = jp ? jp.x : 0, y = jp ? jp.y : 2.0;
    G.bridge.position.x = x;
    G.lifter.position.set(x, y + 0.17, 0);
    G.rod.position.set(x, (y + 0.45 + G.H) / 2, 0); G.rod.scale.y = Math.max(0.05, G.H - (y + 0.45));
    if (G.carried?.userData.type !== jp?.holding) {
      if (G.carried) G.lifter.remove(G.carried);
      G.carried = null;
      if (jp?.holding) { G.carried = makeFixture(jp.holding); G.carried.position.y = -0.17; G.lifter.add(G.carried); }
    }
    for (const st of v.equip.fixtureStack ?? []) {
      const type = st.cfg.stackType;
      let n = rackN(type);
      if (jp && type === jp.from && jp.placedFrom) n++;
      if (jp && type === jp.to && jp.takenTo) n--;
      const P = st.parts;
      while (P.stack.length < n) { const f = makeFixture(type); f.position.y = STACK_Y + P.stack.length * PITCH; st.group.add(f); P.stack.push(f); }
      while (P.stack.length > n) st.group.remove(P.stack.pop());
    }
  }

  // 헴 플랜지 접힘 (0 = 선 상태, 1 = 완전히 접힘). C05 '해밍 설비 작동' 단계: 앞 절반 예비 해밍(→ 0.5), 뒤 절반 최종 해밍(→ 1)
  foldOf(m, p, t) {
    if (['HEMMED_ON_HEMJIG', 'HEMMED', 'MOUNTED', 'INSPECTED', 'SHIPPED', 'SCRAPPED'].includes(p.stage)) return 1;
    if (!String(p.at).startsWith('hemjig')) return 0;
    const sp = stepProgress(m.cells.C05, t);
    if (sp?.id !== 'C05-5') return 0;
    const k = sp.u;
    if (m.cfg.hemEquip === 'roller') {   // 롤러: 예비 패스가 지나간 곳 0.5, 최종 패스가 지나간 곳 1 (경로 위치는 동작 계획과 같은 함수)
      const { k1, k2 } = rollerPhase(k), G = recipeGeometry(p.type), ramp = (kk, s) => (kk <= 0 ? 0 : Math.max(0, Math.min(1, (kk - s) / 0.03 + 1)));
      return { min: k2 >= 1 ? 1 : k1 >= 1 ? 0.5 : 0, at: (x, z) => { const s = G.hemParam(x, z); return 0.5 * ramp(k1, s) + 0.5 * ramp(k2, s); } };
    }
    // 프레스 헤드가 내려가는 구간(각 행정의 앞 절반)에서 접힘이 진행
    return k < 0.5 ? 0.5 * Math.min(1, (k / 0.5) * 2) : 0.5 + 0.5 * Math.min(1, ((k - 0.5) / 0.5) * 2);
  }

  // 작업 추적 카메라 목표: 그 셀에서 작업 중인 로봇 툴 끝들의 평균 (세계 좌표). JCS는 갠트리 리프터. 없으면 null
  workPoint(id) {
    const v = this.cells[id];
    if (!v) return null;
    if (id === 'JCS') { const G = v.equip.jcsGantry?.[0]?.parts; return this.jcsPlan && G ? G.lifter.getWorldPosition(new THREE.Vector3()) : null; }
    const pts = v.robots.filter((rb) => rb.work && rb.tcp && rb.base.visible !== false);
    if (!pts.length) return null;
    const s = pts.reduce((a, rb) => a.add(v.g.localToWorld(new THREE.Vector3(...rb.tcp))), new THREE.Vector3());
    return s.divideScalar(pts.length);
  }

  // 셀 상세 보기용 카메라 위치
  focusOf(id) {
    const f = frameOf(id), front = frameToWorld(f, 0, (id === 'JCS' ? f.w : f.d) / 2 + 6.5);
    return { pos: new THREE.Vector3(front.x, 7.5, front.z), target: new THREE.Vector3(f.x, 0.8, f.z) };
  }
}
