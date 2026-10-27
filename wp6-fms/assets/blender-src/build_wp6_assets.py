# WP6 3D 자산 생성 스크립트 (신규) — 기존 blender/build_assets.py는 수정·import·실행하지 않는다.
# 실행:  blender -b --python wp6-fms/assets/blender-src/build_wp6_assets.py -- [--only key1,key2] [--quality basic|high] [--preview]
# 입력:  같은 폴더의 specs.json (node wp6-fms/assets/blender-src/export-specs.mjs 가 config/에서 생성 — 치수 단일 원천)
# 출력:  wp6-fms/assets/glb/<모델 키>.glb  (+ --preview 시 wp6-fms/assets/preview/wp6_<quality>.png)
#
# 좌표: 치수는 three.js 기준(x 폭, y 위, z 깊이)으로 적고 T()로 Blender(Z 위)로 바꾼다. glTF(+Y 위)로 내보내면 three.js 좌표가 된다.
# 이름 규약 (docs/07 2절) — 코드가 이름으로 찾아 움직인다:
#   TCP(툴 끝) · GRIP_*(파지점) · NEST_*(안착 기준) · FX_MOUNT · PIN_* · CLAMP_nn(클램프 몸체) · CLAMP_nn_ARM(클램프 암 회전축)
#   FLANGE_nnn(헴 플랜지 세그먼트 회전축: 로컬 X = 접는 선, rotation.x +90° = 안쪽으로 완전히 접힘)
#   OUTER · INNER · REIN_LH · REIN_RH · SUB_n · RAIL · BEAD · HINGES · HEAD(프레스 승강) · ARM_MOVE · FINGER_L/R · SOCKET · LENS · PAD_n
import bpy, bmesh, json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'glb')
PREV = os.path.join(HERE, '..', 'preview')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
ONLY = set(argv[argv.index('--only') + 1].split(',')) if '--only' in argv else None
QUALITY = argv[argv.index('--quality') + 1] if '--quality' in argv else 'basic'
PREVIEW = '--preview' in argv
HQ = QUALITY == 'high'   # P8: 베벨·디테일(볼트·공압 실린더·호스·가드)·세분화. 노드 이름·치수 기준점은 basic과 같음
SPEC = json.load(open(os.path.join(HERE, 'specs.json'), encoding='utf-8'))
os.makedirs(OUT, exist_ok=True)

def T(x, y, z):  # three.js → Blender
    return (x, -z, y)

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials):
        for x in list(coll): coll.remove(x)
    MATS.clear()

MATS = {}
def mat(name, hexcol, metal=0.1, rough=0.5, emit=0.0):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    h = hexcol.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)
    b.inputs['Base Color'].default_value = (*lin, 1.0)
    m.diffuse_color = (*lin, 1.0)   # 미리보기(Workbench) 색
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if emit:
        b.inputs['Emission Color'].default_value = (*lin, 1.0)
        b.inputs['Emission Strength'].default_value = emit
    MATS[name] = m
    return m

def M():  # 공용 재질
    return {
        'jig': mat('JIG', '#5c6670', 0.4, 0.45), 'dark': mat('DARK', '#3a4048', 0.2, 0.5), 'steel': mat('STEEL', '#b8c0c8', 0.7, 0.3),
        'cg': mat('CLAMP_G', '#2fae5a', 0.1, 0.5), 'cr': mat('CLAMP_R', '#c84040', 0.1, 0.5), 'panel': mat('PANEL', '#a9cfe8', 0.35, 0.3),
        'inner': mat('INNER', '#8fa7b8', 0.3, 0.45), 'rein': mat('REIN', '#c23b3b', 0.2, 0.45), 'rail': mat('RAIL', '#2f9e57', 0.2, 0.5),
        'bead': mat('BEAD', '#1f5fd6', 0.0, 0.3), 'hinge': mat('HINGE', '#3a4048', 0.5, 0.4), 'yellow': mat('YELLOW', '#f2c230', 0.2, 0.45),
        'orange': mat('ORANGE', '#f08a24', 0.3, 0.4), 'blue': mat('BLUE', '#2f6fb5', 0.2, 0.4), 'pad': mat('PAD', '#1c1f24', 0.0, 0.8),
        'press': mat('PRESS', '#c9ced4', 0.3, 0.45), 'pressDark': mat('PRESS_DARK', '#6d7782', 0.4, 0.45), 'cab': mat('CABINET', '#d8dde2', 0.1, 0.5),
        'rubber': mat('RUBBER', '#22262c', 0.0, 0.85), 'cable': mat('CABLE', '#2a2f36', 0.0, 0.7), 'bolt': mat('BOLT', '#8c949c', 0.85, 0.35),
        'brass': mat('BRASS', '#b8913a', 0.9, 0.35), 'glass': mat('GLASS', '#1b2a3a', 0.2, 0.1), 'ledG': mat('LED_G', '#3ddc84', 0.0, 0.4, 2.0),
        'ledR': mat('LED_R', '#ff3b30', 0.0, 0.4, 2.0), 'ledW': mat('LED_W', '#e8f4ff', 0.0, 0.4, 1.5), 'black': mat('BLACK', '#15181c', 0.1, 0.6),
    }

def link(o, parent=None):
    bpy.context.scene.collection.objects.link(o)
    if parent: o.parent = parent
    return o

def empty(name, pos=(0, 0, 0), parent=None, rotz=0.0):
    o = bpy.data.objects.new(name, None); o.empty_display_size = 0.05
    o.location = T(*pos); o.rotation_euler = (0, 0, rotz)
    return link(o, parent)

def bevel(o, w):
    if QUALITY == 'high' or w >= 0.004:
        md = o.modifiers.new('Bevel', 'BEVEL'); md.width = w if QUALITY == 'high' else min(w, 0.006); md.segments = 3 if QUALITY == 'high' else 1; md.limit_method = 'ANGLE'
    return o

def box(name, size, pos, m, parent=None, bev=0.004):
    """size = (w, h, d) three.js, pos = 중심 three.js (부모 기준)"""
    w, h, d = size
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts: v.co.x *= w; v.co.y *= d; v.co.z *= h
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); o.data.materials.append(m); o.location = T(*pos)
    link(o, parent); bevel(o, bev)
    return o

def cyl(name, r, h, pos, m, parent=None, axis='Y', verts=24, r2=None):
    """원기둥: three.js 축 axis 방향 길이 h"""
    if HQ: verts = int(verts * 1.5)
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); o.data.materials.append(m); o.location = T(*pos)
    if axis == 'X': o.rotation_euler = (0, math.pi / 2, 0)
    elif axis == 'Z': o.rotation_euler = (math.pi / 2, 0, 0)
    for p in me.polygons: p.use_smooth = True
    return link(o, parent)

# ── high 디테일 도우미 (basic에서는 아무것도 만들지 않음) ──
def bolts(prefix, pts, m, parent, r=0.009, h=0.008):
    if not HQ: return
    for i, (x, y, z) in enumerate(pts): cyl(f'{prefix}_{i}', r, h, (x, y + h / 2, z), m, parent, verts=6)

def hose(name, a, b, r, m, parent):
    """두 점 사이 직선 호스 (three.js 좌표)"""
    if not HQ: return
    from mathutils import Vector
    dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]; L = math.sqrt(dx * dx + dy * dy + dz * dz)
    o = cyl(name, r, L, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), m, parent, verts=10)
    o.rotation_mode = 'QUATERNION'   # 원기둥 기본 축(Blender Z)을 호스 방향으로 (three → Blender: x, -z, y)
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(Vector((dx, -dz, dy)).normalized())
    return o

# high: 움직이지 않는 부품은 같은 부모·같은 재질끼리 메시 하나로 합쳐 드로우콜을 줄인다.
# 코드가 이름으로 찾는 노드(대문자 규약 이름 · 'Plate'·'Laser')와 자식이 있는 메시는 그대로 둔다. 모디파이어(베벨 등)는 합치기 전에 적용.
KEEP = {'Plate', 'Laser'}
def merge_static(root):
    import re
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    keep = lambda o: o.name in KEEP or re.match(r'^[A-Z][A-Z0-9_]*$', o.name)
    def walk(p):
        for c in list(p.children): walk(c)
        groups = {}
        for c in p.children:
            if c.type != 'MESH' or c.children or keep(c): continue
            groups.setdefault(c.active_material.name if c.active_material else '', []).append(c)
        for mname, objs in groups.items():
            if len(objs) < 2: continue
            bm = bmesh.new()
            for o in objs:
                me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
                me.transform(o.matrix_basis)   # 부모 기준 (부모 역행렬은 단위 — link()에서 parent만 지정)
                bm.from_mesh(me); bpy.data.meshes.remove(me)
            nm = bpy.data.meshes.new(f'Merged_{p.name}_{mname}'); bm.to_mesh(nm); bm.free()
            if objs[0].active_material: nm.materials.append(objs[0].active_material)
            no = bpy.data.objects.new(f'Merged_{mname}', nm); link(no, p)
            for o in objs: bpy.data.objects.remove(o)
    walk(root)

def export(root, key):
    if HQ: merge_static(root)
    bpy.ops.object.select_all(action='DESELECT')
    def sel(o):
        o.select_set(True)
        for c in o.children: sel(c)
    sel(root); bpy.context.view_layer.objects.active = root
    path = os.path.join(OUT, f'{key}.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True)
    print('  →', os.path.relpath(path, os.path.join(HERE, '..', '..')))

# ── 메인지그 (공용 베이스) ─────────────────────────────
def build_main_jig(_k):
    S, m = SPEC['mainJig'], M()
    R = empty('MainJig')
    box('Plate', (S['w'], S['h'], S['d']), (0, S['h'] / 2, 0), m['jig'], R, 0.01)
    for sx in (-1, 1):   # 측면 가이드 레일 (AMR 도킹 기준면)
        box(f'Guide_{"L" if sx < 0 else "R"}', (0.05, 0.05, S['d'] * 0.9), (sx * (S['w'] / 2 - 0.03), S['h'] + 0.025, 0), m['steel'], R, 0.003)
    for i, (x, z) in enumerate(S['pins']):
        p = empty(f'PIN_{i + 1}', (x, S['h'], z), R)
        cyl(f'Pin_{i + 1}', 0.03, 0.12, (0, 0.06, 0), m['steel'], p, verts=16)
    empty('FX_MOUNT', (0, S['h'], 0), R)
    if HQ:   # 공구 구멍 격자 · 손잡이 · 모서리 범퍼 · 명판 · 도킹 블록
        for ix in range(-3, 4):
            for iz in range(-2, 3):
                if (ix, iz) != (0, 0): cyl(f'Hole_{ix}_{iz}', 0.011, 0.002, (ix * S['w'] / 8, S['h'] + 0.001, iz * S['d'] / 6), m['black'], R, verts=8)
        for sx in (-1, 1):
            box(f'Handle_{sx:+d}', (0.03, 0.03, 0.22), (sx * (S['w'] / 2 + 0.035), S['h'] * 0.6, 0), m['steel'], R, 0.006)
            for sz in (-1, 1):
                box(f'HandlePost_{sx:+d}{sz:+d}', (0.05, 0.03, 0.03), (sx * (S['w'] / 2 + 0.015), S['h'] * 0.6, sz * 0.1), m['steel'], R, 0.004)
                cyl(f'Bumper_{sx:+d}{sz:+d}', 0.03, S['h'], (sx * (S['w'] / 2 - 0.03), S['h'] / 2, sz * (S['d'] / 2 - 0.03)), m['rubber'], R, verts=12)
            box(f'DockBlock_{sx:+d}', (0.08, S['h'] * 0.7, 0.16), (sx * S['w'] * 0.3, S['h'] * 0.35, S['d'] / 2 - 0.08), m['orange'], R, 0.004)
        box('NamePlate', (0.16, 0.05, 0.004), (0, S['h'] * 0.5, S['d'] / 2 + 0.002), m['steel'], R, 0.0)
    return R

# ── 변형지그 (제품별) ─────────────────────────────
def build_fixture(key):
    t = 'HOOD' if key.endswith('hood') else 'DOOR'
    S, m = SPEC['fixtures'][t], M()
    R = empty('Fixture')
    W, D, H = S['w'], S['d'], S['h']
    for z in (-D / 2, 0, D / 2): box(f'Rib_{z:+.2f}', (W, H * 0.6, 0.08), (0, H * 0.3, z), m['dark'], R)
    for x in (-W / 2, W / 2): box(f'Side_{x:+.2f}', (0.08, H * 0.8, D), (x, H * 0.4, 0), m['dark'], R)
    # 곡면 받침 블록 (제품 외판 곡면을 받치는 서포트 패드)
    for x in (-W * 0.3, W * 0.3):
        for z in (-D * 0.3, D * 0.3): box(f'Support_{x:+.2f}_{z:+.2f}', (0.12, H * 0.9, 0.12), (x, H * 0.45, z), m['steel'], R)
    for i, (x, z) in enumerate(S['clamps']):
        n = f'{i + 1:02d}'; mm = m['cr'] if i % 2 else m['cg']
        c = empty(f'CLAMP_{n}', (x, H, z), R)
        box(f'ClampBody_{n}', (0.07, 0.14, 0.07), (0, 0.07, 0), mm, c, 0.006)
        inward = -1 if z > 0 else 1   # 암은 지그 안쪽(제품 쪽)으로
        a = empty(f'CLAMP_{n}_ARM', (0, 0.15, 0), c)
        box(f'ClampArm_{n}', (0.05, 0.04, 0.18), (0, 0.01, inward * 0.08), mm, a, 0.005)
        box(f'ClampPad_{n}', (0.06, 0.03, 0.05), (0, -0.015, inward * 0.16), m['pad'], a, 0.004)
    empty('NEST_OUTER', (0, H, 0), R)
    if HQ:   # 공압 클램프 실린더 · 위치결정 핀(NC 블록) · 프레임 볼트 · 에어 매니폴드·호스
        for i, (x, z) in enumerate(S['clamps']):
            inward = -1 if z > 0 else 1
            cyl(f'ClampCyl_{i + 1:02d}', 0.022, 0.12, (x, H - 0.02, z - inward * 0.055), m['steel'], R, verts=12)
            cyl(f'ClampCylRod_{i + 1:02d}', 0.008, 0.05, (x, H + 0.06, z - inward * 0.055), m['bolt'], R, verts=8)
        for i, (x, z) in enumerate(((-W * 0.42, 0), (W * 0.42, 0), (0, -D * 0.38), (0, D * 0.38))):
            box(f'NcBlock_{i}', (0.06, 0.05, 0.06), (x, H * 0.8 + 0.025, z), m['blue'], R, 0.004)
            cyl(f'LocPin_{i}', 0.01, 0.05, (x, H * 0.8 + 0.075, z), m['brass'], R, verts=10, r2=0.006)
        bolts('RibBolt', [(x, H * 0.6, z) for z in (-D / 2, 0, D / 2) for x in (-W * 0.4, -W * 0.15, W * 0.15, W * 0.4)], m['bolt'], R)
        box('AirManifold', (0.18, 0.05, 0.06), (W / 2 - 0.15, H * 0.4, D / 2 - 0.08), m['steel'], R, 0.004)
        for i, (x, z) in enumerate(S['clamps'][:4]): hose(f'AirHose_{i}', (W / 2 - 0.15, H * 0.4, D / 2 - 0.08), (x, H - 0.06, z * 0.9), 0.006, m['cable'], R)
    return R

# ── 제품 (외판·내판·보강재·서브파트·레일·실링 비드·힌지 + 헴 플랜지 세그먼트) ─────────────
def surf(P, w, d, x, z):
    return P['rise'] * (1 - 0.6 * (x / (w / 2)) ** 2 - 0.4 * (z / (d / 2)) ** 2)

def panel_mesh(name, w, d, P, m, parent):
    nx, nz = (48, 36) if HQ else (24, 18)
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    vs = [[bm.verts.new(T(-w / 2 + w * i / nx, surf(P, w, d, -w / 2 + w * i / nx, -d / 2 + d * j / nz), -d / 2 + d * j / nz)) for j in range(nz + 1)] for i in range(nx + 1)]
    for i in range(nx):
        for j in range(nz): bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][j + 1], vs[i][j + 1]))
    bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); o.data.materials.append(m)
    sd = o.modifiers.new('Solidify', 'SOLIDIFY'); sd.thickness = 0.006; sd.offset = -1
    return link(o, parent)

def build_product(key):
    t = 'HOOD' if key.endswith('hood') else 'DOOR'
    S, P, m = SPEC['products'][t], SPEC['panel'], M()
    W, D = S['w'], S['d']
    R = empty('Product')
    panel_mesh('OUTER', W, D, P, m['panel'], R)
    # 헴 플랜지: 외판 가장자리를 세그먼트로 나눔. 처음엔 위로 선 상태(90°), 해밍 시 rotation.x로 안쪽에 접힘
    segs = []
    for side, n in (('B', P['segsW']), ('F', P['segsW']), ('L', P['segsD']), ('R', P['segsD'])):
        for k in range(n):
            if side in 'BF':
                L = W / n; x = -W / 2 + L * (k + 0.5); z = -D / 2 if side == 'B' else D / 2; inward = (0, 1 if side == 'B' else -1)   # (three x, three z)
            else:
                L = D / n; z = -D / 2 + L * (k + 0.5); x = -W / 2 if side == 'L' else W / 2; inward = (1 if side == 'L' else -1, 0)
            ib = (inward[0], -inward[1])   # Blender 평면 (x, y)
            rotz = math.atan2(ib[0], -ib[1])   # 로컬 −Y가 안쪽을 보게
            pv = empty(f'FLANGE_{len(segs):03d}', (x, surf(P, W, D, x, z), z), R, rotz)
            fl = bpy.data.objects.new(f'FlangePlate_{len(segs):03d}', None)
            # 판: 로컬 X 길이 L, 로컬 Z(위) 높이 flangeH — pivot 로컬 좌표로 직접 생성
            me = bpy.data.meshes.new(f'FlangePlate_{len(segs):03d}'); bm = bmesh.new()
            bmesh.ops.create_cube(bm, size=1.0)
            for v in bm.verts: v.co.x *= L * 0.97; v.co.y *= 0.005; v.co.z = (v.co.z + 0.5) * P['flangeH']
            bm.to_mesh(me); bm.free()
            fo = bpy.data.objects.new(f'FlangePlate_{len(segs):03d}', me); fo.data.materials.append(m['panel'])
            link(fo, pv)
            segs.append(pv)
    inner = empty('INNER', (0, P['rise'] + 0.012, 0), R)
    iw, idd = W * 0.86, D * 0.8
    for z in (-idd / 2, idd / 2): box(f'InnerBar_{z:+.2f}', (iw, 0.025, 0.06), (0, 0, z), m['inner'], inner)
    for x in (-iw / 2, iw / 2): box(f'InnerSide_{x:+.2f}', (0.06, 0.025, idd), (x, 0, 0), m['inner'], inner)
    box('InnerCross', (iw, 0.025, 0.05), (0, 0, 0), m['inner'], inner)
    for x in (-iw * 0.25, iw * 0.25): box(f'InnerRib_{x:+.2f}', (0.05, 0.025, idd), (x, 0, 0), m['inner'], inner)
    for i, x in enumerate((-W * 0.2, W * 0.2)): box(f'SUB_{i + 1}', (0.18, 0.04, 0.12), (x, P['rise'] + 0.04, D * 0.15), m['steel'], R)
    box('REIN_LH', (0.12, 0.05, 0.3), (-W * 0.38, P['rise'] + 0.045, -D * 0.3), m['rein'], R)
    box('REIN_RH', (0.12, 0.05, 0.3), (W * 0.38, P['rise'] + 0.045, -D * 0.3), m['rein'], R)
    box('RAIL', (W * 0.9, 0.05, 0.06), (0, P['rise'] + 0.08, D * 0.32), m['rail'], R)
    bead = empty('BEAD', (0, 0, 0), R)
    bw, bd, by = W * 0.9, D * 0.86, P['rise'] * 0.5 + 0.012
    for z in (-bd / 2, bd / 2): box(f'BeadEdge_{z:+.2f}', (bw, 0.016, 0.022), (0, by, z), m['bead'], bead, 0.003)
    for x in (-bw / 2, bw / 2): box(f'BeadSide_{x:+.2f}', (0.022, 0.016, bd), (x, by, 0), m['bead'], bead, 0.003)
    for x in (-bw / 6, bw / 6): box(f'BeadInner_{x:+.2f}', (0.02, 0.016, bd * 0.7), (x, P['rise'] + 0.02, 0), m['bead'], bead, 0.003)
    hinges = empty('HINGES', (0, 0, 0), R)
    for nm, x in (('L', -W * 0.32), ('R', W * 0.32)):
        h = empty(f'HINGE_{nm}', (x, P['rise'] + 0.02, -D * 0.45), hinges)
        box(f'HingePlate_{nm}', (0.1, 0.02, 0.14), (0, 0.01, 0), m['hinge'], h, 0.003)
        box(f'HingeArm_{nm}', (0.03, 0.08, 0.1), (0, 0.06, -0.04), m['hinge'], h, 0.003)
        for bz in (-0.04, 0.04): cyl(f'Bolt_{nm}_{bz:+.2f}', 0.008, 0.02, (0.03, 0.03, bz), m['steel'], h, verts=8)
    if HQ:   # 내판 경량화 구멍 · 보강재 볼트
        for i, x in enumerate((-iw * 0.375, -iw * 0.125, iw * 0.125, iw * 0.375)):
            cyl(f'InnerHole_{i}', 0.03, 0.027, (x, 0, 0), m['black'], inner, verts=12)
        bolts('ReinBolt', [(sx * W * 0.38, P['rise'] + 0.07, -D * 0.3 + dz) for sx in (-1, 1) for dz in (-0.1, 0.1)], m['bolt'], R, 0.007, 0.006)
    empty('GRIP_OUTER', (0, surf(P, W, D, 0, 0), 0), R)
    empty('GRIP_INNER', (0, P['rise'] + 0.03, 0), R)
    return R

# ── 엔드이펙터 (원점 = 로봇 플랜지 면, 툴 축 = three.js +Y) ─────────────
def build_tool(key):
    kind = key.split('.')[1]; m = M(); tcp = SPEC['tools'][kind]['tcp']; tz = SPEC['tools'][kind].get('tcpZ', 0.22)
    R = empty('Tool')
    cyl('Adapter', 0.06, 0.03, (0, 0.015, 0), m['dark'], R, verts=20)
    if kind == 'vacuum':
        box('Frame_X', (0.7, 0.04, 0.07), (0, 0.08, 0), m['steel'], R); box('Frame_Z', (0.07, 0.04, 0.5), (0, 0.08, 0), m['steel'], R)
        cyl('Column', 0.035, 0.06, (0, 0.045, 0), m['dark'], R)
        for i, (x, z) in enumerate(((-0.32, 0), (0.32, 0), (0, -0.22), (0, 0.22))):
            p = empty(f'PAD_{i + 1}', (x, tcp, z), R)
            cyl(f'Cup_{i + 1}', 0.045, 0.03, (0, -0.015, 0), m['pad'], p, verts=16, r2=0.03)
            cyl(f'Stem_{i + 1}', 0.012, 0.03, (0, -0.045, 0), m['steel'], p, verts=10)
    elif kind == 'finger':
        box('Body', (0.16, 0.1, 0.12), (0, 0.08, 0), m['dark'], R)
        for nm, x in (('L', -0.05), ('R', 0.05)):
            f = empty(f'FINGER_{nm}', (x, 0.13, 0), R)
            box(f'Finger_{nm}', (0.025, 0.1, 0.05), (0, 0.05, 0), m['steel'], f, 0.003)
    elif kind == 'spotgun':
        box('Transformer', (0.16, 0.16, 0.2), (0, 0.11, -0.04), m['yellow'], R)
        box('FixedArm', (0.05, 0.05, 0.3), (0, 0.2, 0.08), m['yellow'], R)
        box('FixedArmDown', (0.05, tcp - 0.2, 0.05), (0, (tcp + 0.2) / 2, tz), m['yellow'], R)
        cyl('FixedTip', 0.012, 0.04, (0, tcp - 0.02, tz), m['orange'], R, verts=10)
        a = empty('ARM_MOVE', (0, 0.2, 0.0), R)
        box('MovingArm', (0.04, 0.04, 0.25), (0, 0.12, 0.1), m['yellow'], a)
        cyl('MovingTip', 0.012, 0.04, (0, 0.12, tz), m['orange'], a, verts=10)
        empty('TCP', (0, tcp, tz), R)
    elif kind == 'nozzle':
        cyl('Valve', 0.05, 0.16, (0, 0.11, 0), m['steel'], R); box('Hose', (0.04, 0.04, 0.2), (0.06, 0.12, -0.08), m['dark'], R)
        cyl('Nozzle', 0.03, tcp - 0.19, (0, (tcp + 0.19) / 2, 0), m['dark'], R, verts=12, r2=0.008)
    elif kind == 'pusher':
        box('Body', (0.12, 0.16, 0.12), (0, 0.1, 0), m['dark'], R); box('Pad', (0.22, 0.04, 0.06), (0, tcp - 0.02, 0), m['orange'], R)
    elif kind == 'measure':
        box('Head', (0.18, 0.1, 0.14), (0, 0.08, 0), m['cab'], R); box('Laser', (0.02, 0.02, 0.1), (0, tcp - 0.01, 0.03), mat('LASER', '#ff3030', 0, 0.3, 2.0), R, 0.0)
    elif kind == 'camera':
        box('Body', (0.16, 0.12, 0.2), (0, 0.09, 0), m['dark'], R)
        l = empty('LENS', (0, tcp - 0.02, 0.04), R); cyl('Lens', 0.035, 0.04, (0, 0, 0), m['blue'], l, verts=16)
    elif kind == 'nutrunner':
        cyl('Motor', 0.05, 0.28, (0, 0.17, 0), m['dark'], R)
        s = empty('SOCKET', (0, 0.31, 0), R); cyl('Socket', 0.022, tcp - 0.31, (0, (tcp - 0.31) / 2, 0), m['steel'], s, verts=12)
    elif kind == 'hemroller':   # 롤러 해밍 헤드 (P8): 브래킷 → 스프링 카트리지 → 포크 → 최종 롤러 + 기울어진 예비 롤러
        box('Bracket', (0.12, 0.1, 0.12), (0, 0.08, 0), m['dark'], R)
        cyl('Spring', 0.035, 0.08, (0, 0.17, 0), m['steel'], R, verts=16)
        for sx in (-1, 1): box(f'Fork_{sx:+d}', (0.012, 0.08, 0.05), (sx * 0.032, 0.25, 0), m['steel'], R, 0.003)
        rl = empty('ROLLER', (0, tcp - 0.03, 0), R)
        cyl('Roller', 0.03, 0.05, (0, 0, 0), m['bolt'], rl, axis='X', verts=24)
        cyl('RollerHub', 0.012, 0.066, (0, 0, 0), m['dark'], rl, axis='X', verts=12)
        pre = empty('PRE_ROLLER', (0, 0.24, 0.07), R)
        box('PreArm', (0.03, 0.03, 0.08), (0, 0.0, -0.035), m['steel'], pre, 0.003)
        cyl('PreRoller', 0.02, 0.03, (0, 0.02, 0.0), m['bolt'], pre, axis='X', verts=20)
        empty('TCP_PRE', (0, 0.28, 0.07), R); empty('TCP_FINAL', (0, tcp, 0), R)
    if HQ:   # 툴별 디테일: 케이블·호스·볼트·LED
        cyl('AdapterRing', 0.065, 0.01, (0, 0.035, 0), m['bolt'], R, verts=20)
        bolts('AdapterBolt', [(0.045 * math.cos(a), 0.035, 0.045 * math.sin(a)) for a in [i * math.pi / 3 for i in range(6)]], m['bolt'], R, 0.006, 0.006)
        if kind == 'spotgun':
            for i in range(5): box(f'Fin_{i}', (0.17, 0.008, 0.21), (0, 0.05 + i * 0.03, -0.04), m['dark'], R, 0.0)
            cyl('ServoMotor', 0.045, 0.16, (0.11, 0.16, -0.06), m['dark'], R, axis='Z', verts=16)
            hose('CableBundle', (-0.08, 0.06, -0.1), (-0.05, 0.2, 0.05), 0.016, m['cable'], R)
            hose('CoolantIn', (0.03, 0.2, 0.1), (0.02, tcp - 0.06, tz), 0.006, m['blue'], R)
        elif kind == 'vacuum':
            box('ValveBlock', (0.12, 0.05, 0.09), (0, 0.13, 0), m['blue'], R, 0.004)
            for i, (x, z) in enumerate(((-0.32, 0), (0.32, 0), (0, -0.22), (0, 0.22))): hose(f'VacHose_{i}', (0, 0.14, 0), (x, tcp - 0.07, z), 0.006, m['cable'], R)
        elif kind == 'finger':
            cyl('AirCyl', 0.04, 0.06, (0, 0.045, 0), m['steel'], R, verts=16)
            for sx in (-1, 1): cyl(f'Fitting_{sx:+d}', 0.007, 0.03, (sx * 0.085, 0.09, 0), m['brass'], R, axis='X', verts=8)
        elif kind == 'nozzle':
            cyl('HeaterBand', 0.034, 0.03, (0, tcp - 0.12, 0), m['orange'], R, verts=16)
            box('NozzleBracket', (0.1, 0.03, 0.06), (0, 0.04, 0), m['steel'], R, 0.003)
        elif kind == 'measure':
            box('Window', (0.12, 0.004, 0.08), (0, tcp - 0.025, 0), m['glass'], R, 0.0)
            for i in range(4): box(f'MFin_{i}', (0.185, 0.006, 0.145), (0, 0.06 + i * 0.012, 0), m['bolt'], R, 0.0)
        elif kind == 'camera':
            cyl('LensHood', 0.045, 0.03, (0, tcp - 0.04, 0.04), m['black'], R, verts=16)
            cyl('LedRing', 0.05, 0.006, (0, tcp - 0.022, 0.04), m['ledW'], R, verts=20, r2=0.042)
        elif kind == 'nutrunner':
            cyl('Transducer', 0.055, 0.03, (0, 0.27, 0), m['blue'], R, verts=16)
            hose('NrCable', (0.05, 0.08, 0), (0.09, 0.03, -0.08), 0.01, m['cable'], R)
        elif kind == 'pusher':
            for sx in (-1, 1): cyl(f'GuideRod_{sx:+d}', 0.01, 0.1, (sx * 0.08, tcp - 0.07, 0), m['steel'], R, verts=10)
        elif kind == 'hemroller':
            hose('RlCable', (0.06, 0.07, 0), (0.08, 0.02, -0.08), 0.008, m['cable'], R)
    if kind != 'spotgun': empty('TCP', (0, tcp, 0), R)
    return R

# ── C05 해밍 전용 지그 (앤빌, 제품별) ─────────────
def build_hemjig(key):
    t = 'HOOD' if key.endswith('hood') else 'DOOR'
    S, P, m = SPEC['hemJig'], SPEC['panel'], M()
    pw, pd = SPEC['products'][t]['w'], SPEC['products'][t]['d']
    R = empty('HemJig')
    box('Base', (S['w'], S['h'] * 0.5, S['d']), (0, S['h'] * 0.25, 0), m['jig'], R, 0.01)
    box('Anvil', (pw * 0.92, S['h'] * 0.5, pd * 0.92), (0, S['h'] * 0.75, 0), m['steel'], R, 0.008)   # 제품 외곽을 받치는 앤빌
    for i, (x, z) in enumerate(((-pw * 0.42, -pd * 0.42), (pw * 0.42, -pd * 0.42), (-pw * 0.42, pd * 0.42), (pw * 0.42, pd * 0.42))):
        c = empty(f'CLAMP_{i + 1:02d}', (x, S['h'], z), R)
        box(f'HemClamp_{i + 1:02d}', (0.1, 0.12, 0.1), (0, 0.06, 0), m['cr'], c, 0.006)
    empty('NEST_PRODUCT', (0, S['h'], 0), R)
    if HQ:   # 앤빌 가장자리 강철 띠(헴 받침) · 위치결정 핀 · 베이스 리브 · 클램프 실린더
        aw, ad, ay = pw * 0.92, pd * 0.92, S['h']
        for sz in (-1, 1): box(f'EdgeStrip_{sz:+d}', (aw, 0.012, 0.03), (0, ay + 0.006, sz * (ad / 2 - 0.015)), m['bolt'], R, 0.002)
        for sx in (-1, 1): box(f'EdgeStripS_{sx:+d}', (0.03, 0.012, ad - 0.06), (sx * (aw / 2 - 0.015), ay + 0.006, 0), m['bolt'], R, 0.002)
        for i, x in enumerate((-aw * 0.3, aw * 0.3)): cyl(f'HjPin_{i}', 0.012, 0.04, (x, ay + 0.02, 0), m['brass'], R, verts=10, r2=0.007)
        for sx in (-1, 0, 1): box(f'BaseRib_{sx:+d}', (0.04, S['h'] * 0.5, S['d'] * 0.95), (sx * S['w'] * 0.35, S['h'] * 0.25, 0), m['dark'], R, 0.003)
        for i, (x, z) in enumerate(((-pw * 0.42, -pd * 0.42), (pw * 0.42, -pd * 0.42), (-pw * 0.42, pd * 0.42), (pw * 0.42, pd * 0.42))):
            cyl(f'HjClampCyl_{i}', 0.025, 0.1, (x * 1.08, S['h'] - 0.03, z * 1.08), m['steel'], R, verts=12)
    return R

# ── C05 해밍 프레스 (테이블형, 가정) ─────────────
def build_hempress(_k):
    S, m = SPEC['hemPress'], M()
    W, D, H = S['w'], S['d'], S['h']
    R = empty('HemPress')
    box('Bed', (W, 0.75, D), (0, 0.375, 0), m['pressDark'], R, 0.01)
    for sx in (-1, 1): box(f'Column_{sx:+d}', (0.3, H, D * 0.9), (sx * (W / 2 - 0.15), H / 2, 0), m['press'], R, 0.01)
    box('Crown', (W, 0.6, D * 0.9), (0, H - 0.3, 0), m['press'], R, 0.01)
    box('Panel', (0.5, 0.35, 0.02), (W / 2 - 0.45, H - 0.3, D * 0.45 + 0.01), m['dark'], R, 0.0)
    h = empty('HEAD', (0, H - 1.1, 0), R)
    cyl('Ram', 0.12, 0.9, (0, 0.6, 0), m['steel'], h)
    box('HeadPlate', (1.6, 0.3, 1.25), (0, 0, 0), m['pressDark'], h, 0.01)
    box('HemSteel', (1.5, 0.06, 1.15), (0, -0.18, 0), m['steel'], h, 0.004)
    empty('TABLE', (0, 0.75, 0), R)   # 해밍 전용 지그가 놓이는 자리
    if HQ:   # 유압 실린더 · 타이 로드 · 라이트 커튼 · 조작반 · 안전 띠 · 유압 호스 · 측면 가드
        for sx in (-1, 1):
            cyl(f'HydCyl_{sx:+d}', 0.11, 0.7, (sx * 0.45, H + 0.3, 0), m['pressDark'], R, verts=20)
            cyl(f'HydCap_{sx:+d}', 0.125, 0.05, (sx * 0.45, H + 0.66, 0), m['steel'], R, verts=20)
            hose(f'HydHose_{sx:+d}', (sx * 0.45, H + 0.5, 0.1), (sx * (W / 2 - 0.1), H - 0.2, D * 0.45), 0.02, m['cable'], R)
            for sz in (-1, 1): cyl(f'TieRod_{sx:+d}{sz:+d}', 0.035, H - 0.75, (sx * (W / 2 - 0.15), 0.75 + (H - 0.75) / 2, sz * D * 0.38), m['steel'], R, verts=12)
            px, pz = sx * (W / 2 + 0.06), D * 0.46
            box(f'CurtainPost_{sx:+d}', (0.05, 1.8, 0.05), (px, 0.9, pz), m['yellow'], R, 0.004)
            box(f'CurtainLens_{sx:+d}', (0.012, 1.6, 0.02), (px - sx * 0.03, 0.95, pz), m['ledR'], R, 0.0)
            box(f'SideGuard_{sx:+d}', (0.02, 1.2, D * 0.8), (sx * (W / 2 + 0.01), 1.35, -0.05), m['glass'], R, 0.0)
        cx, cz = W / 2 + 0.25, D * 0.3
        box('CtrlBox', (0.3, 0.45, 0.2), (cx, 1.25, cz), m['cab'], R, 0.008)
        box('CtrlStand', (0.06, 1.0, 0.06), (cx, 0.5, cz), m['pressDark'], R, 0.004)
        for i, mm in enumerate((m['ledG'], m['ledR'], m['yellow'])): cyl(f'Button_{i}', 0.018, 0.02, (cx - 0.08 + i * 0.08, 1.3, cz + 0.105), mm, R, axis='Z', verts=12)
        cyl('EStop', 0.03, 0.03, (cx, 1.18, cz + 0.11), m['ledR'], R, axis='Z', verts=16)
        for i in range(10):   # 베드 앞 안전 띠 (노랑·검정)
            box(f'Stripe_{i}', (W / 10, 0.06, 0.006), (-W / 2 + W / 20 + i * W / 10, 0.7, D / 2 + 0.003), m['yellow'] if i % 2 else m['black'], R, 0.0)
        bolts('CrownBolt', [(x, H, z) for x in (-W * 0.35, -W * 0.12, W * 0.12, W * 0.35) for z in (-D * 0.3, D * 0.3)], m['bolt'], R, 0.02, 0.015)
    return R

MODELS = {
    'jig.main': build_main_jig, 'fixture.hood': build_fixture, 'fixture.door': build_fixture,
    'product.hood': build_product, 'product.door': build_product,
    **{f'tool.{k}': build_tool for k in ('vacuum', 'finger', 'spotgun', 'nozzle', 'pusher', 'measure', 'camera', 'nutrunner', 'hemroller')},
    'eq.hemjig.hood': build_hemjig, 'eq.hemjig.door': build_hemjig, 'eq.hempress': build_hempress,
}

def preview():
    """조립 미리보기 (메인지그 + 후드 변형지그 + 후드 제품 + 툴 몇 개) — Workbench 렌더"""
    reset()
    jig = build_main_jig('jig.main'); fx = build_fixture('fixture.hood'); fx.location = T(0, SPEC['mainJig']['h'], 0)
    pr = build_product('product.hood'); pr.location = T(0, SPEC['mainJig']['h'] + SPEC['fixtures']['HOOD']['h'], 0)
    for i, k in enumerate(('tool.vacuum', 'tool.spotgun', 'tool.nozzle', 'tool.nutrunner', 'tool.hemroller')):
        t = build_tool(k); t.location = T(-1.6 + i * 0.8, 0, 1.6)
    hp = build_hempress('eq.hempress'); hp.location = T(-3.6, 0, -1.2)
    cam = bpy.data.cameras.new('Cam'); co = bpy.data.objects.new('Cam', cam); link(co)
    co.location = (2.6, -3.4, 2.4); co.rotation_euler = (math.radians(62), 0, math.radians(37))
    bpy.context.scene.camera = co
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sc.render.resolution_x = 1280; sc.render.resolution_y = 800
    sc.display.shading.light = 'STUDIO'; sc.display.shading.color_type = 'MATERIAL'; sc.display.shading.show_shadows = True
    if HQ: sc.display.shading.show_cavity = True
    co.location = (3.4, -5.0, 3.2)
    os.makedirs(PREV, exist_ok=True); sc.render.filepath = os.path.join(PREV, f'wp6_{QUALITY}.png')
    bpy.ops.render.render(write_still=True)
    print('  → preview', sc.render.filepath)

missing = [k for k in SPEC.get('modelKeys', []) if k not in MODELS]
if missing: raise SystemExit(f'config/models.js 모델 키에 대응하는 build 함수 없음: {missing}')
print(f'WP6 자산 생성 (품질 {QUALITY})')
for key, fn in MODELS.items():
    if ONLY and key not in ONLY: continue
    reset(); print(' ', key); export(fn(key), key)
if PREVIEW:
    try: preview()
    except Exception as e: print('preview skipped:', e)
print('완료 →', os.path.abspath(OUT))
