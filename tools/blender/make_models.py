"""
유인원 호러 — 캐릭터 기본 모델 만들기 (Blender 4.x 스크립트)

쓰는 법 (자세한 건 tools/blender/README.md):
  1) Blender를 열고 위쪽 탭에서 "Scripting"을 누른다.
  2) 가운데 글 창에서 Open → 이 파일(make_models.py)을 연다.
  3) ▶ (Run Script)를 누르면 생존자 유인원(APE_...)과 몬스터(MON_...)가 만들어지고,
     이 파일이 있는 폴더 옆 "../../public/models/"에 ape.glb · monster.glb로 저장된다.
  4) 모양을 고치고 싶으면: MODE = "export" 로 바꾸고 다시 ▶ → 고친 모양 그대로 저장만 한다
     (MODE = "build"는 처음부터 다시 만들기 — 고친 것이 지워짐!).

규칙 (게임이 이 이름으로 부위를 찾음 — 이름은 바꾸지 말 것):
  생존자 ape.glb: head, torso, armL, armR, legL, legR (쓰러진 인형 부위, 부위 가운데가 원점)
                  arm (달릴 때 늘어나는 팔: 원점=어깨, 위(+Z)로 길이 1m), hand (주먹, 가운데가 원점)
  몬스터 monster.glb: body (몸 전체, 원점=몸 중심, 발바닥이 원점에서 0.6m 아래), arm (길이 1m), hand (갈고리 손)
  - 앞쪽 = Blender의 -Y 방향 (Front 뷰에서 보이는 쪽). 위 = +Z.
  - 크기는 게임 1배 기준 (몬스터는 게임에서 1.5배로 커짐).
  - 색은 재질(Material)의 Base Color로 정함. 텍스처 없이 단색 (iPad 성능).
"""

import math
import os

import bpy  # bpy를 먼저 (bmesh·mathutils는 bpy가 불러와야 쓸 수 있음)
import bmesh
from mathutils import Euler, Vector

MODE = "build"  # "build" = 새로 만들고 저장 / "export" = 지금 모양 그대로 저장만

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in dir() else ""
if not HERE and bpy.data.texts:
    # Blender 글 창에서 실행하면 __file__ 대신 글 파일 경로를 씀
    for t in bpy.data.texts:
        if t.filepath.endswith("make_models.py"):
            HERE = os.path.dirname(bpy.path.abspath(t.filepath))
OUT_DIR = os.path.normpath(os.path.join(HERE, "..", "..", "public", "models"))


# ------------------------------------------------------------------ 색 (reference 이미지 팔레트)
def hexc(h):
    return ((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255, 1)


COLORS = {
    "fur_dark": 0x5B3A2E,
    "fur": 0x6B4233,
    "skin": 0xD9A77E,
    "ear": 0xC88F6C,
    "nose": 0x8A5E45,
    "skin_dark": 0xB98A62,
    "eye": 0x141010,
    "pale": 0xB5ADAB,
    "pale_dark": 0x8D8583,
    "mouth": 0x2A0F0F,
    "tooth": 0xE8E2D0,
    "claw": 0x4E4644,
}


def material(name):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    srgb = [c ** 2.2 for c in hexc(COLORS[name])[:3]]  # 노드 색은 선형값
    bsdf.inputs["Base Color"].default_value = (*srgb, 1)
    bsdf.inputs["Roughness"].default_value = 0.9
    m.diffuse_color = hexc(COLORS[name])
    return m


# ------------------------------------------------------------------ 좌표: 게임(x, y=위, z=앞) → Blender(x, -z, y)
def g2b(v):
    return Vector((v[0], -v[2], v[1]))


def piece(bm, mat_index, size, center, top=1.0, bottom=1.0, rot=(0, 0, 0), bevel=0.0, shift_top=(0, 0)):
    """각진 상자 하나를 bm에 추가 (게임 좌표). top/bottom = 위·아래 면 크기 배율(가늘어짐), rot = 게임 축 회전(도)"""
    sx, sy, sz = size[0] / 2, size[1] / 2, size[2] / 2
    corners = []
    for y in (-1, 1):
        k = top if y > 0 else bottom
        ox, oz = shift_top if y > 0 else (0, 0)
        for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            corners.append(Vector((x * sx * k + ox, y * sy, z * sz * k + oz)))
    e = Euler([math.radians(a) for a in rot], "XYZ")
    verts = []
    for c in corners:
        c.rotate(e)
        verts.append(bm.verts.new(g2b(Vector(center) + c)))
    b0, b1, b2, b3, t0, t1, t2, t3 = verts
    faces = [(b0, b3, b2, b1), (t0, t1, t2, t3), (b0, b1, t1, t0), (b1, b2, t2, t1), (b2, b3, t3, t2), (b3, b0, t0, t3)]
    new_faces = []
    for f in faces:
        nf = bm.faces.new(f)
        nf.material_index = mat_index
        new_faces.append(nf)
    if bevel > 0:
        edges = list({e for f in new_faces for e in f.edges})
        res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, profile=0.5, affect="EDGES", clamp_overlap=True)
        for f in res["faces"]:  # 깎인 면도 같은 색
            f.material_index = mat_index
        new_faces += res["faces"]
    return new_faces


def make_object(name, parts, collection, origin=(0, 0, 0), place=None):
    """parts: [(재질 이름, piece 인자 dict)] → 한 물체. origin = 물체 원점 (게임 좌표).
    place = Blender에서 보여 줄 자리 (게임 좌표). 게임은 자리는 무시하고 모양(원점 기준)만 씀"""
    mats = []
    bm = bmesh.new()
    for mat_name, kw in parts:
        if mat_name not in mats:
            mats.append(mat_name)
        kw = dict(kw)
        kw["center"] = tuple(kw["center"][i] - origin[i] for i in range(3))
        piece(bm, mats.index(mat_name), **kw)
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for f in mesh.polygons:
        f.use_smooth = False  # 각진 로우폴리 (평면 음영)
    for m in mats:
        mesh.materials.append(material(m))
    obj = bpy.data.objects.new(name, mesh)
    obj.location = g2b(place if place is not None else origin)
    collection.objects.link(obj)
    return obj


def mirror(parts):
    """왼쪽(+x) 부품 목록 → 오른쪽(-x)"""
    out = []
    for m, kw in parts:
        kw = dict(kw)
        c = kw["center"]
        kw["center"] = (-c[0], c[1], c[2])
        if "rot" in kw:
            rx, ry, rz = kw["rot"]
            kw["rot"] = (rx, -ry, -rz)
        if "shift_top" in kw:
            kw["shift_top"] = (-kw["shift_top"][0], kw["shift_top"][1])
        out.append((m, kw))
    return out


# ------------------------------------------------------------------ 생존자 유인원 (reference/ape.png를 그대로 재서 만듦)
# 기준 그림 정면·옆면에서 픽셀을 재서 1px = 0.0026m 로 옮김 (몸통 가운데 = 원점).
# 각진 로우폴리: 큰 모따기(bevel) 한 번 → 팔각형 느낌. 색은 그림의 팔레트.
def build_ape(col):
    P = lambda m, size, center, **kw: (m, dict(size=size, center=center, **kw))  # noqa: E731
    # 머리: 아주 큼 (몸통보다 넓음), 위가 살짝 뒤로 올라감
    head = [
        P("fur", (0.54, 0.54, 0.5), (0, 0.49, 0.03), top=0.86, bottom=0.88, bevel=0.13),
        # 얼굴 판: 넓고 평평한 크림색, 모서리 깎임
        P("skin", (0.45, 0.23, 0.14), (0, 0.45, 0.215), bevel=0.045),
        # 주둥이: 앞으로 튀어나온 크림색 덩어리
        P("skin", (0.33, 0.17, 0.24), (0, 0.29, 0.23), top=0.95, bottom=0.85, bevel=0.05),
        # 눈: 세로로 긴 검은 직사각형
        P("eye", (0.052, 0.1, 0.02), (0.12, 0.44, 0.285)),
        P("eye", (0.052, 0.1, 0.02), (-0.12, 0.44, 0.285)),
        # 콧구멍
        P("nose", (0.026, 0.014, 0.012), (0.034, 0.31, 0.345)),
        P("nose", (0.026, 0.014, 0.012), (-0.034, 0.31, 0.345)),
        # 귀: 납작한 판, 모서리 깎임, 연한 갈색
        P("ear", (0.11, 0.24, 0.09), (0.285, 0.46, 0.0), bevel=0.035),
        P("ear", (0.11, 0.24, 0.09), (-0.285, 0.46, 0.0), bevel=0.035),
    ]
    # 몸통: 팔각형 통, 아래가 좁음 / 배: 큰 크림색 팔각 판
    torso = [
        P("fur", (0.5, 0.53, 0.39), (0, 0, 0), top=0.82, bottom=0.8, bevel=0.12),
        P("skin", (0.36, 0.43, 0.08), (0, -0.045, 0.155), top=0.9, bottom=0.78, bevel=0.09),
    ]
    # 팔: 어깨에서 바깥 아래로 벌어짐 (약 21도), 아래쪽이 조금 굵음 + 큰 크림색 손 (손가락 홈)
    arm_l = [
        P("fur", (0.18, 0.7, 0.18), (0.36, -0.07, 0.0), rot=(0, 0, 21), top=0.85, bevel=0.05),
        P("skin", (0.27, 0.2, 0.22), (0.54, -0.475, 0.015), rot=(0, 0, 8), bevel=0.045),
        P("nose", (0.012, 0.09, 0.014), (0.6, -0.52, 0.12), rot=(0, 0, 8)),  # 손가락 홈
        P("nose", (0.012, 0.09, 0.014), (0.54, -0.525, 0.125), rot=(0, 0, 8)),
        P("nose", (0.012, 0.09, 0.014), (0.48, -0.53, 0.12), rot=(0, 0, 8)),
    ]
    # 다리: 짧고 굵은 통 + 납작한 크림색 발 (발가락 홈)
    leg_l = [
        P("fur", (0.195, 0.3, 0.21), (0.17, -0.32, 0.0), bottom=0.95, bevel=0.045),
        P("skin", (0.24, 0.085, 0.3), (0.17, -0.505, 0.04), bevel=0.025),
        P("nose", (0.012, 0.05, 0.012), (0.202, -0.5, 0.19)),
        P("nose", (0.012, 0.05, 0.012), (0.138, -0.5, 0.19)),
    ]
    # 인형 부위의 원점 = ragdoll.ts SHAPES의 부위 위치 (모양은 위에서 조립된 자리 그대로 설계)
    b = (-0.9, 0.6, 0)
    at = lambda x, y, z: (b[0] + x, b[1] + y, b[2] + z)  # noqa: E731
    for name, parts, o in (
        ("torso", torso, (0, 0, 0)),
        ("head", head, (0, 0.48, 0.02)),
        ("armL", arm_l, (0.35, -0.16, 0)),
        ("armR", mirror(arm_l), (-0.35, -0.16, 0)),
        ("legL", leg_l, (0.13, -0.43, 0)),
        ("legR", mirror(leg_l), (-0.13, -0.43, 0)),
    ):
        make_object(name, parts, col, origin=o, place=at(*o))
    # 달릴 때 팔 (원점=어깨, 위(+Y)로 길이 1 → 게임이 손까지 늘림) · 주먹 (가운데가 원점)
    make_object("arm", [P("fur", (0.15, 1.0, 0.16), (0, 0.5, 0), top=0.85, bevel=0.04)], col, place=at(-0.8, -0.6, 0))
    make_object(
        "hand",
        [
            P("skin", (0.23, 0.17, 0.2), (0, 0, 0), bevel=0.04),
            P("nose", (0.011, 0.08, 0.012), (0.05, -0.03, 0.103)),
            P("nose", (0.011, 0.08, 0.012), (0.0, -0.03, 0.106)),
            P("nose", (0.011, 0.08, 0.012), (-0.05, -0.03, 0.103)),
        ],
        col,
        place=at(-1.1, -0.5, 0),
    )


# ------------------------------------------------------------------ 몬스터 (reference/monster.png)
def build_monster(col):
    P = lambda m, size, center, **kw: (m, dict(size=size, center=center, **kw))  # noqa: E731
    half = []
    # 다리 (발바닥 y=-0.6)
    half += [
        P("pale_dark", (0.12, 0.05, 0.22), (0.11, -0.575, 0.05), top=0.8, bevel=0.012),  # 발
        P("pale_dark", (0.075, 0.3, 0.085), (0.11, -0.41, 0.0), top=1.25, bevel=0.015),  # 정강이
        P("pale", (0.105, 0.3, 0.12), (0.1, -0.13, -0.01), bottom=0.7, bevel=0.02),  # 허벅지
        P("pale", (0.12, 0.12, 0.12), (0.27, 0.27, 0.04), bevel=0.03),  # 어깨 뼈
        P("pale_dark", (0.03, 0.06, 0.05), (0.12, 0.535, 0.15), bevel=0.01),  # 귀
    ]
    body = half + mirror(half)
    body += [
        P("pale_dark", (0.24, 0.1, 0.14), (0, 0.02, 0), bevel=0.025),  # 골반
        P("pale_dark", (0.13, 0.12, 0.09), (0, 0.12, 0), bevel=0.02),  # 잘록한 허리
        P("pale", (0.36, 0.2, 0.2), (0, 0.27, 0.02), bottom=0.55, bevel=0.04),  # 갈비뼈 가슴
        P("pale_dark", (0.26, 0.012, 0.012), (0, 0.22, 0.105)),  # 갈비뼈 줄
        P("pale_dark", (0.3, 0.012, 0.012), (0, 0.26, 0.115)),
        P("pale_dark", (0.32, 0.012, 0.012), (0, 0.30, 0.12)),
        P("pale_dark", (0.04, 0.3, 0.03), (0, 0.25, -0.085)),  # 등뼈
        P("pale", (0.5, 0.07, 0.15), (0, 0.34, 0.03), top=0.8, bevel=0.025),  # 어깨선
        P("pale", (0.08, 0.13, 0.08), (0, 0.4, 0.1), rot=(35, 0, 0), bevel=0.015),  # 구부정한 목
        # 해골 같은 머리 + 크게 벌린 입
        P("pale", (0.22, 0.19, 0.21), (0, 0.535, 0.17), bottom=0.8, bevel=0.05),
        P("pale", (0.17, 0.12, 0.15), (0, 0.405, 0.2), bottom=0.7, bevel=0.03),  # 아래턱
        P("mouth", (0.12, 0.14, 0.04), (0, 0.44, 0.27), bottom=0.8),  # 입 속
        P("eye", (0.04, 0.04, 0.012), (0.05, 0.55, 0.276)),
        P("eye", (0.04, 0.04, 0.012), (-0.05, 0.55, 0.276)),
    ]
    for i, x in enumerate((-0.045, -0.015, 0.015, 0.045)):
        fang = i in (0, 3)
        body.append(P("tooth", (0.018, 0.05 if fang else 0.032, 0.012), (x, 0.49 if fang else 0.497, 0.292), bottom=0.2))  # 윗니
        body.append(P("tooth", (0.016, 0.04 if fang else 0.025, 0.012), (x * 0.9, 0.39 if fang else 0.384, 0.286), top=0.2))  # 아랫니
    b = (1.0, 0.6, 0)  # Blender에서 보여 줄 자리: 오른쪽, 발바닥이 바닥에
    at = lambda x, y, z: (b[0] + x, b[1] + y, b[2] + z)  # noqa: E731
    make_object("body", body, col, place=at(0, 0, 0))
    # 길고 가는 팔
    make_object(
        "arm",
        [
            P("pale", (0.07, 1.0, 0.07), (0, 0.5, 0), top=0.75, bevel=0.015),
            P("pale_dark", (0.085, 0.08, 0.085), (0, 0.55, 0), bevel=0.015),  # 팔꿈치
        ],
        col,
        place=at(0.6, -0.6, 0),
    )
    # 갈고리 손: 손바닥 + 길게 앞·아래로 굽은 손가락 4개 + 엄지, 끝은 검은 발톱
    hand = [P("pale", (0.13, 0.08, 0.1), (0, 0.02, 0), bevel=0.02)]
    for x in (-0.048, -0.016, 0.016, 0.048):
        hand.append(P("pale", (0.022, 0.15, 0.022), (x, -0.02, 0.11), rot=(-70, 0, 0), top=0.8, bevel=0.005))
        hand.append(P("claw", (0.018, 0.09, 0.018), (x, -0.07, 0.2), rot=(-35, 0, 0), bottom=0.1))
    hand.append(P("pale", (0.022, 0.1, 0.022), (0.075, -0.02, 0.05), rot=(-50, 0, 40), top=0.8))
    hand.append(P("claw", (0.016, 0.06, 0.016), (0.1, -0.06, 0.09), rot=(-30, 0, 30), bottom=0.1))
    make_object("hand", hand, col, place=at(0.85, -0.55, 0))


# ------------------------------------------------------------------ 저장
def collection(name, clear):
    col = bpy.data.collections.get(name)
    if col and clear:
        for o in list(col.objects):
            bpy.data.objects.remove(o, do_unlink=True)
    if not col:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def export(col, filename):
    os.makedirs(OUT_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in col.objects:
        o.select_set(True)
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    print("저장:", path)


def run():
    build = MODE == "build"
    if build:
        # 시작 장면의 기본 상자·카메라·조명은 치움 (처음 한 번)
        for name in ("Cube", "Camera", "Light"):
            o = bpy.data.objects.get(name)
            if o:
                bpy.data.objects.remove(o, do_unlink=True)
    ape = collection("APE (생존자)", build)
    mon = collection("MON (몬스터)", build)
    if build:
        build_ape(ape)
        build_monster(mon)
    # 같은 이름(arm, hand)이 두 묶음에 있어서 Blender는 arm.001처럼 이름을 바꿈 → 저장 직전에 이름 맞춤
    for col, fname in ((ape, "ape.glb"), (mon, "monster.glb")):
        for o in col.objects:
            o["game_name"] = o.get("game_name", o.name.split(".")[0])
        others = mon if col is ape else ape
        saved = {o: o.name for o in others.objects}
        for o in others.objects:
            o.name = o.name + "__tmp"
        for o in col.objects:
            o.name = o["game_name"]
        export(col, fname)
        for o, n in saved.items():
            o.name = n


run()
