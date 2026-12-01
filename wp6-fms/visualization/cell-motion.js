// 셀 작업 동작 표시 (P4) — operations/motion-plan.js의 목표를 해석적 IK로 풀어 로봇 관절을 움직이고,
// 툴 상태(그리퍼·용접건·노즐)·용접 스파크·운반 중인 부품을 그린다. 모든 값은 시뮬레이션 시각 t의 함수 → 일시정지 시 그대로 멈춤.
import * as THREE from 'three';
import { planCell, MOTION_CELLS, robotGeom, homeQ, homePose, cellToRobot, robotToCell, carriedOrigin } from '../operations/motion-plan.js';
import { frameFromAxis, ik, fk } from '../equipment/kinematics.js';
import { frameOf } from '../config/layout.js';
import { baseOf } from '../config/parallel.js';
import { makeProduct, maskParts } from './carriers.js';
import { node } from './models.js';

const SPARK_N = 18;

export class CellMotion {
  constructor(view) {
    this.view = view; this.ghosts = {}; this.ikFails = 0;
    for (const [cid, v] of Object.entries(view.cells)) {
      for (const rb of v.robots) {
        rb.q = homeQ(); rb.dock = frameOf(cid).dock; rb.geoms = {}; rb.toolNodes = {};
        for (const [kind, tool] of Object.entries(rb.tools)) {
          rb.geoms[kind] = robotGeom(rb.cfg, kind);
          const n = { armMove: node(tool, 'ARM_MOVE'), fl: node(tool, 'FINGER_L'), fr: node(tool, 'FINGER_R'), laser: node(tool, 'Laser'), socket: node(tool, 'SOCKET'), roller: node(tool, 'ROLLER') };
          if (n.armMove) n.armMoveY = n.armMove.position.y;
          rb.toolNodes[kind] = n;
        }
        rb.active = rb.cfg.tool;
        if (rb.tools.spotgun) {
          const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SPARK_N * 3), 3));
          rb.sparks = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffd27a, size: 0.035, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
          rb.sparks.frustumCulled = false; rb.sparks.visible = false; v.g.add(rb.sparks);
          rb.flash = new THREE.PointLight(0xffb060, 0, 2.5); v.g.add(rb.flash);
        }
      }
    }
  }

  // 반환: 제품별 표시 지시 { pose(세계), mask, welds, seal, clampOpen }
  update(m, t) {
    const out = { products: new Map(), clamps: new Map() };
    for (const [cid, v] of Object.entries(this.view.cells)) {
      if (!v.robots.length && !MOTION_CELLS.includes(baseOf(cid))) continue;
      const plan = MOTION_CELLS.includes(baseOf(cid)) && m.cells[cid] ? planCell(m, cid, t) : { robots: {} };
      const amr = m.cells[cid]?.slot ? m.amrs[m.cells[cid].slot] : null;
      const pid = amr ? amr.productId ?? amr.lastProductId : null;
      if (pid && plan.clamps != null) out.clamps.set(amr.id, plan.clamps);
      const pinfo = pid ? { cell: cid } : null;
      if (pinfo) { if (plan.parts) pinfo.mask = plan.parts; if (plan.welds) pinfo.welds = plan.welds; if (plan.seal) pinfo.seal = plan.seal; }
      for (const rb of v.robots) {
        const tg = plan.robots[rb.cfg.id];
        if (!tg) { rb.work = false; rb.q = homeQ(); rb.arm.pose(...rb.q); this.setTool(rb, rb.cfg.tool); this.tool(rb, {}); this.ghost(cid, rb, null); continue; }
        this.setTool(rb, tg.toolKind ?? rb.cfg.tool);
        const geom = rb.geoms[rb.active];
        const rel = cellToRobot(rb.cfg, rb.dock, tg.p);
        const R = frameFromAxis(cellToRobot(rb.cfg, rb.dock, tg.axis, false), cellToRobot(rb.cfg, rb.dock, tg.hint, false));
        const s = ik(geom, rel, R, rb.q);
        if (s.ok) rb.q = s.q; else this.ikFails++;
        rb.arm.pose(...rb.q);
        const tcp = robotToCell(rb.cfg, rb.dock, fk(geom, rb.q).p);
        // 작업 추적 카메라용: 툴이 동작 중이거나 대기 자세에서 벗어나 있으면 '작업 중'
        const hp = homePose(cid, rb.cfg, rb.active).p;
        rb.tcp = tcp; rb.work = Object.values(tg.tool ?? {}).some(Boolean) || Math.hypot(tcp[0] - hp[0], tcp[1] - hp[1], tcp[2] - hp[2]) > 0.12;
        this.tool(rb, tg.tool, tcp, t);
        // 운반: C01 부품은 셀 그룹 안의 부품 모형으로, C05 제품은 실제 제품을 TCP에 붙인다
        if (tg.carry?.part === 'PRODUCT' && pinfo) {
          const o = carriedOrigin(tcp, tg.carry.grip), w = v.g.localToWorld(new THREE.Vector3(...o));
          pinfo.pose = { x: w.x, y: w.y, z: w.z, heading: v.c.yaw + Math.PI };
          this.ghost(cid, rb, null);
        } else this.ghost(cid, rb, tg.carry ? { ...tg.carry, origin: carriedOrigin(tcp, tg.carry.grip), type: m.products[pid]?.type } : null);
      }
      if (pinfo && plan.product && plan.product.mode !== 'robot') {   // 'jig' | 'hemjig' | 'cell'(셀 기준 위치: 출하 선반·격리 대차)
        pinfo.place = plan.product.mode;
        if (plan.product.mode === 'cell') { const w = v.g.localToWorld(new THREE.Vector3(...plan.product.at)); pinfo.pose = { x: w.x, y: w.y, z: w.z, heading: v.c.yaw + Math.PI }; }
      }
      if (pinfo && plan.hinges) pinfo.hinges = plan.hinges;
      if (pinfo) out.products.set(pid, pinfo);
    }
    return out;
  }

  setTool(rb, kind) {
    if (rb.active === kind && rb.shown) return;
    rb.active = kind; rb.shown = true;
    for (const [k, tool] of Object.entries(rb.tools)) tool.visible = k === kind;
  }

  tool(rb, st, tcp, t) {
    const n = rb.toolNodes[rb.active] ?? {};
    if (n.socket) n.socket.rotation.y = st.spin ?? 0;
    if (n.roller) n.roller.rotation.x = st.roll ?? 0;
    if (n.armMove) n.armMove.position.y = n.armMoveY + (st.gun ?? 0) * 0.05;
    if (n.fl) { const x = 0.05 - (st.grip ?? 0) * 0.025; n.fl.position.x = -x; n.fr.position.x = x; }
    if (n.laser) n.laser.visible = !!st.scan;
    if (rb.sparks) {
      const on = !!st.fire;
      rb.sparks.visible = on; rb.flash.intensity = on ? 3 : 0;
      if (on) {
        rb.flash.position.set(tcp[0], tcp[1] + 0.05, tcp[2]);
        const a = rb.sparks.geometry.attributes.position.array, ts = t / 1000;
        for (let i = 0; i < SPARK_N; i++) {   // 결정론 입자: 시각만으로 위치 계산 (일시정지하면 정지)
          const life = (ts * 4 + i * 0.137) % 0.25, ang = i * 2.399, sp = 1.2 + (i % 5) * 0.25;
          a[i * 3] = tcp[0] + Math.cos(ang) * sp * life; a[i * 3 + 1] = tcp[1] + 2.0 * life - 4.9 * life * life; a[i * 3 + 2] = tcp[2] + Math.sin(ang) * sp * life;
        }
        rb.sparks.geometry.attributes.position.needsUpdate = true;
      }
    }
  }

  // C01에서 로봇이 들고 있는 부품 모형 (외판·내판·보강재·서브파트)
  ghost(cid, rb, carry) {
    const key = `${cid}/${rb.cfg.id}`;
    let g = this.ghosts[key];
    if (!carry) { if (g) g.visible = false; return; }
    if (!g || g.userData.type !== carry.type) {
      if (g) this.view.cells[cid].g.remove(g);
      g = this.ghosts[key] = makeProduct(carry.type); this.view.cells[cid].g.add(g);
    }
    maskParts(g, { [carry.part]: true });
    g.position.set(...carry.origin); g.rotation.y = Math.PI;   // 제품은 셀 기준 180° (AMR 위와 같은 방향)
  }
}
