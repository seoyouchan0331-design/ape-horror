import { capGeometry } from './slice';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import type { Part, PartName, Ragdoll } from './ragdoll';
import type { Feedback } from './feedback';
import type { WeaponKind } from './weapons';

/** 무기별 상처: 식칼=길게 베임·깨끗한 절단, 창=구멍(관통), 망치=멍·함몰·뼈 튀어나옴·강타면 산산조각, 집게=찢김·살점 뜯김 */
type WoundStyle = 'gash' | 'slash' | 'puncture' | 'bruise' | 'tear';
const STYLE: Record<WeaponKind, WoundStyle> = { cleaver: 'slash', spear: 'puncture', hammer: 'bruise', claw: 'tear' };

/**
 * 잔혹 효과 (7단계, 사용자 결정: 귀여운 유인원 + 사실적인 피·장기 = 대비로 소름).
 * - 상처: 맞은 자리에 벌어진 상처(살·근육·뼈가 보임) + 피 튀김
 * - 절단면: 뼈·골수·근육·지방층이 보이고, 심장 박동마다 피가 뿜어져 나옴
 * - 머리 파손: 뇌 조각·눈알·두개골 파편·이빨이 튐
 * - 몸통 파손: 배가 갈라져 갈비뼈가 보이고, 창자가 쏟아져 매달려 끌리고, 심장·폐·간이 튀어나감
 * - 바닥·벽에 피가 튀어 묻고, 시체 밑에 피 웅덩이가 번짐. 가까우면 화면에도 피가 튐
 * 판정(ragdoll.ts)은 그대로, 여기는 연출만. 튜닝: ⚙ "잔혹 효과" (피 양 0이면 전부 끔).
 */

let inst: Gore | null = null;
/** 다른 파일에서 부르는 입구 (아직 안 만들어졌으면 null) */
export function gore(): Gore | null {
  return inst && move.goreBlood > 0 ? inst : null;
}

const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- 재질 (젖은 느낌: 낮은 거칠기)
const wet = (color: number, roughness = 0.32) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05 });
const MAT = {
  blood: new THREE.MeshLambertMaterial({ color: 0x8a0008 }),
  flesh: wet(0x8e1016),
  fleshDark: wet(0x4a0508),
  muscle: wet(0xa82a2e, 0.4),
  fat: wet(0xdcc08a, 0.5),
  bone: wet(0xe8dcc2, 0.55),
  marrow: wet(0x6e1610, 0.3),
  gut: wet(0xcc8580, 0.22),
  heart: wet(0x6a0a10, 0.25),
  lung: wet(0xc0727a, 0.45),
  liver: wet(0x4a0c10, 0.2),
  stomach: wet(0xc28274, 0.3),
  brain: wet(0xd9a2a0, 0.3),
  eye: wet(0xf0ebe2, 0.15),
  iris: wet(0x2b1a10, 0.1),
  trachea: wet(0xd8b0a8, 0.4),
  tooth: wet(0xefe6cf, 0.35),
  fur: wet(0x5e3a2e, 0.9),
  cavity: wet(0x2a0204, 0.2),
  bruise: new THREE.MeshLambertMaterial({ color: 0x3b1a3e }),
  bruiseDeep: new THREE.MeshLambertMaterial({ color: 0x4a0a1a }),
  tendon: wet(0xe6d2c0, 0.35),
};
// 바닥 피는 화면을 넓게 덮어서 가벼운 재질로 (겹쳐 그리는 비용이 큼)
const decalMat = new THREE.MeshLambertMaterial({
  color: 0xffffff,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -4,
});
const poolMat = new THREE.MeshStandardMaterial({
  color: 0x3a0004,
  roughness: 0.08,
  metalness: 0.1,
  polygonOffset: true,
  polygonOffsetFactor: -3,
  polygonOffsetUnits: -6,
});

// ---------------------------------------------------------------- 모양
/** 울퉁불퉁하게 (장기·살점). 같은 위치의 꼭짓점은 같은 만큼 움직여서 틈이 안 생김 */
function lumpy(geo: THREE.BufferGeometry, amt: number, freq: number, seed = Math.random() * 100) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n =
      Math.sin(x * freq + seed) * Math.cos(y * freq * 1.3 + seed * 0.7) +
      Math.sin(z * freq * 1.7 + seed * 1.3) * 0.6 +
      Math.cos((x + y) * freq * 2.3 + seed) * 0.35;
    const k = 1 + amt * n * 0.5;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 피 자국: 들쭉날쭉한 원 + 주위에 튄 방울 (XY 평면, +Z가 앞) */
function splatGeo(seed: number) {
  const pos: number[] = [];
  const blob = (cx: number, cy: number, r: number, n: number) => {
    const rad: number[] = [];
    for (let i = 0; i < n; i++) rad.push(r * (0.65 + 0.35 * Math.abs(Math.sin(i * 2.7 + seed * 3.1)) + 0.12 * Math.sin(i * 7.3 + seed)));
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const r0 = rad[i], r1 = rad[(i + 1) % n];
      pos.push(cx, cy, 0, cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0, 0, cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1, 0);
    }
  };
  blob(0, 0, 1, 16);
  for (let i = 0; i < 7; i++) {
    const a = seed * 5 + i * 1.9;
    const d = 1.15 + ((i * 0.37 + seed) % 1) * 0.9;
    blob(Math.cos(a) * d, Math.sin(a) * d, 0.08 + ((i * 0.61 + seed) % 1) * 0.16, 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

type GibKind = 'heart' | 'lung' | 'liver' | 'stomach' | 'kidney' | 'brain' | 'eye' | 'skull' | 'tooth' | 'flesh' | 'furFlesh' | 'bone' | 'rib' | 'gut';

/** 장기·조각 모양 (한 번만 만들고 같이 씀) */
const GEO = (() => {
  const ico = (r: number, d: number) => new THREE.IcosahedronGeometry(r, d);
  const scaled = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.scale(x, y, z);
  const gutCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.1, 0, 0),
    new THREE.Vector3(-0.04, 0.03, 0.04),
    new THREE.Vector3(0.03, -0.01, -0.03),
    new THREE.Vector3(0.09, 0.02, 0.02),
    new THREE.Vector3(0.12, -0.02, -0.04),
  ]);
  return {
    heart: lumpy(scaled(ico(0.065, 2), 1, 1.25, 0.9), 0.18, 22),
    lung: lumpy(scaled(ico(0.075, 2), 0.7, 1.3, 0.6), 0.14, 30),
    liver: lumpy(scaled(ico(0.085, 2), 1.5, 0.55, 0.95), 0.12, 18),
    stomach: lumpy(scaled(ico(0.06, 2), 1.35, 0.9, 0.85), 0.15, 20),
    kidney: lumpy(scaled(ico(0.035, 1), 0.8, 1.3, 0.6), 0.2, 30),
    brain: lumpy(scaled(ico(0.05, 3), 1.2, 0.8, 1), 0.28, 70),
    eye: new THREE.SphereGeometry(0.03, 10, 8),
    skull: lumpy(new THREE.BoxGeometry(0.07, 0.012, 0.05, 3, 1, 3), 0.35, 40),
    tooth: new THREE.BoxGeometry(0.014, 0.022, 0.012),
    flesh: lumpy(ico(0.04, 1), 0.45, 40),
    furFlesh: lumpy(new THREE.BoxGeometry(0.07, 0.03, 0.06, 2, 1, 2), 0.3, 35),
    bone: new THREE.CylinderGeometry(0.006, 0.014, 0.09, 5),
    rib: new THREE.TorusGeometry(0.07, 0.008, 4, 8, Math.PI * 0.8),
    gut: new THREE.TubeGeometry(gutCurve, 16, 0.024, 6),
  } satisfies Record<GibKind, THREE.BufferGeometry>;
})();
const GIB_MAT: Record<GibKind, THREE.Material> = {
  heart: MAT.heart,
  lung: MAT.lung,
  liver: MAT.liver,
  stomach: MAT.stomach,
  kidney: MAT.liver,
  brain: MAT.brain,
  eye: MAT.eye,
  skull: MAT.bone,
  tooth: MAT.tooth,
  flesh: MAT.flesh,
  furFlesh: MAT.fur,
  bone: MAT.bone,
  rib: MAT.bone,
  gut: MAT.gut,
};

function makeGibMesh(kind: GibKind) {
  const m = new THREE.Mesh(GEO[kind], GIB_MAT[kind]);
  if (kind === 'eye') {
    const iris = new THREE.Mesh(new THREE.CircleGeometry(0.013, 10), MAT.iris);
    iris.position.z = 0.0302;
    m.add(iris);
    const nerve = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.007, 0.06, 5).translate(0, -0.03, 0), MAT.flesh);
    nerve.rotation.x = Math.PI / 2;
    nerve.position.z = -0.025;
    m.add(nerve);
  }
  if (kind === 'furFlesh') {
    const under = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.05), MAT.flesh);
    under.position.y = -0.018;
    m.add(under);
  }
  return m;
}

// ---------------------------------------------------------------- 내부 자료
interface Ballistic {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  ground: number;
  groundAt: THREE.Vector2;
  wallDist: number;
  wallNormal: THREE.Vector3;
  start: THREE.Vector2;
  hdir: THREE.Vector2;
}
interface Drop extends Ballistic {
  alive: boolean;
  size: number;
}
interface Gib extends Ballistic {
  mesh: THREE.Object3D;
  spin: THREE.Vector3;
  r: number;
  rest: boolean;
  bleed: number;
}
interface Bleeder {
  obj: THREE.Object3D;
  part: Part;
  t: number;
  life: number;
  power: number;
  nextPulse: number;
  nextDrip: number;
  /** 피 뿜는 소리를 냈는지 (상처마다 처음 한 번만) */
  sounded: boolean;
}
interface Pool {
  mesh: THREE.Mesh;
  t: number;
  size: number;
}
interface Rope {
  anchor: THREE.Object3D;
  part: Part;
  pts: THREE.Vector3[];
  prev: THREE.Vector3[];
  mesh: THREE.Mesh;
  ground: number;
  groundT: number;
}

const DROPS = 700;
const DECALS = 1200;
const SEG = 0.055;

export class Gore {
  private drops: Drop[] = [];
  private dropMesh: THREE.InstancedMesh;
  private nextDrop = 0;
  private decals: THREE.InstancedMesh[] = [];
  private nextDecal = 0;
  private gibs: Gib[] = [];
  private bleeders: Bleeder[] = [];
  private pools: Pool[] = [];
  private ropes: Rope[] = [];
  private damageAcc = new WeakMap<Part, number>();
  /** 지금 다치게 하는 무기 (weapons.ts·round.ts가 잠깐 정해 둠). null = 손·충돌·뜯기 */
  private weapon: WeaponKind | null = null;
  private woundCount = new WeakMap<Part, number>();
  private screenEl: HTMLDivElement;
  private screenAmt = 0;
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor(
    private scene: THREE.Scene,
    private world: RAPIER.World,
    private camera: THREE.Camera,
    private fx: Feedback,
  ) {
    inst = this;
    this.dropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), MAT.blood, DROPS);
    this.dropMesh.frustumCulled = false;
    for (let i = 0; i < DROPS; i++) {
      this.dropMesh.setMatrixAt(i, ZERO_M);
      this.drops.push({ ...this.newBallistic(), alive: false, size: 0 });
    }
    scene.add(this.dropMesh);
    // 피 자국 3가지 모양 (나눠서 씀)
    for (let v = 0; v < 3; v++) {
      const m = new THREE.InstancedMesh(splatGeo(v * 0.37 + 0.11), decalMat, DECALS / 3);
      m.frustumCulled = false;
      for (let i = 0; i < m.count; i++) m.setMatrixAt(i, ZERO_M);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(m.count * 3), 3);
      m.count = 0; // 쓴 만큼만 그림 (빠름)
      scene.add(m);
      this.decals.push(m);
    }
    // 화면에 튄 피
    this.screenEl = document.createElement('div');
    this.screenEl.id = 'blood-screen';
    Object.assign(this.screenEl.style, { position: 'fixed', inset: '0', pointerEvents: 'none', opacity: '0', zIndex: '4', mixBlendMode: 'multiply' });
    document.body.appendChild(this.screenEl);
  }

  private newBallistic(): Ballistic {
    return {
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      ground: -1e9,
      groundAt: new THREE.Vector2(1e9, 1e9),
      wallDist: 1e9,
      wallNormal: new THREE.Vector3(),
      start: new THREE.Vector2(),
      hdir: new THREE.Vector2(),
    };
  }

  // ---------------------------------------------------------------- 광선 (고정된 벽·바닥만)
  private cast(o: THREE.Vector3, d: THREE.Vector3, max: number) {
    this.ray.origin = { x: o.x, y: o.y, z: o.z };
    this.ray.dir = { x: d.x, y: d.y, z: d.z };
    const hit = this.world.castRayAndGetNormal(this.ray, max, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
    if (!hit) return null;
    return { t: hit.timeOfImpact, n: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) };
  }

  private groundBelow(p: THREE.Vector3) {
    const y0 = p.y + 0.05;
    const h = this.cast(new THREE.Vector3(p.x, y0, p.z), new THREE.Vector3(0, -1, 0), 40);
    return h ? y0 - h.t : -1e9;
  }

  /** 날아가는 것: 바닥 높이·앞쪽 벽까지 거리를 미리 재 둠 */
  private launch(b: Ballistic, pos: THREE.Vector3, vel: THREE.Vector3) {
    b.pos.copy(pos);
    b.vel.copy(vel);
    b.ground = this.groundBelow(pos);
    b.groundAt.set(pos.x, pos.z);
    b.start.set(pos.x, pos.z);
    const h = Math.hypot(vel.x, vel.z);
    b.wallDist = 1e9;
    if (h > 0.3) {
      b.hdir.set(vel.x / h, vel.z / h);
      const w = this.cast(pos, tmp.set(b.hdir.x, 0, b.hdir.y), 6);
      if (w && Math.abs(w.n.y) < 0.5) {
        b.wallDist = w.t;
        b.wallNormal.copy(w.n);
      }
    }
  }

  /** 한 단계 이동. 'ground' | 'wall' | null */
  private stepBallistic(b: Ballistic, dt: number, drag = 0, lift = 0.005) {
    b.vel.y -= 13 * dt;
    if (drag) b.vel.multiplyScalar(Math.exp(-drag * dt));
    b.pos.addScaledVector(b.vel, dt);
    const dx = b.pos.x - b.start.x, dz = b.pos.z - b.start.y;
    if (b.wallDist < 1e8 && dx * b.hdir.x + dz * b.hdir.y >= b.wallDist - 0.02) return 'wall';
    if (Math.hypot(b.pos.x - b.groundAt.x, b.pos.z - b.groundAt.y) > 0.6) {
      b.ground = this.groundBelow(b.pos);
      b.groundAt.set(b.pos.x, b.pos.z);
    }
    if (b.pos.y <= b.ground + lift) return 'ground';
    if (b.pos.y < -60) return 'ground';
    return null;
  }

  // ---------------------------------------------------------------- 피 방울·자국
  private drop(pos: THREE.Vector3, vel: THREE.Vector3, size = rnd(0.012, 0.028)) {
    const d = this.drops[this.nextDrop];
    this.nextDrop = (this.nextDrop + 1) % DROPS;
    this.launch(d, pos, vel);
    d.size = size;
    d.alive = true;
  }

  /** 한 점에서 피가 터짐. dir 쪽으로(없으면 사방) n개 */
  burst(at: THREE.Vector3, n: number, speed: number, dir?: THREE.Vector3, spread = 0.6) {
    const k = move.goreBlood;
    const count = Math.round(n * k);
    for (let i = 0; i < count; i++) {
      const v = dir
        ? tmp.copy(dir).normalize().add(tmp2.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread))
        : tmp.set(rnd(-1, 1), rnd(-0.2, 1), rnd(-1, 1));
      v.normalize().multiplyScalar(speed * rnd(0.35, 1.1));
      this.drop(at, v.clone(), rnd(0.01, 0.03) * (0.8 + 0.2 * k));
    }
  }

  decal(at: THREE.Vector3, normal: THREE.Vector3, size: number, stretchDir?: THREE.Vector3, fresh = 1) {
    const per = DECALS / 3;
    const mesh = this.decals[this.nextDecal % 3];
    const idx = Math.floor(this.nextDecal / 3) % per;
    this.nextDecal = (this.nextDecal + 1) % DECALS;
    mesh.count = Math.max(mesh.count, idx + 1);
    tmpQ.setFromUnitVectors(Z, normal);
    const spin = new THREE.Quaternion().setFromAxisAngle(Z, Math.random() * Math.PI * 2);
    let sx = size, sy = size;
    if (stretchDir) {
      // 날아온 방향으로 길쭉하게
      const t = stretchDir.clone().projectOnPlane(normal);
      const len = t.length();
      if (len > 0.3) {
        const local = t.normalize().applyQuaternion(tmpQ.clone().invert());
        spin.setFromAxisAngle(Z, Math.atan2(local.y, local.x));
        sx = size * Math.min(2, 1 + len * 0.25);
      }
    }
    const q = tmpQ.clone().multiply(spin);
    const p = at.clone().addScaledVector(normal, 0.003 + Math.random() * 0.003);
    tmpM.compose(p, q, tmp.set(sx, sy, 1));
    mesh.setMatrixAt(idx, tmpM);
    const c = new THREE.Color(0x6a0006).lerp(new THREE.Color(0x2c0003), 1 - fresh * rnd(0.5, 1));
    mesh.setColorAt(idx, c);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }

  // ---------------------------------------------------------------- 살점·장기
  gib(kind: GibKind, at: THREE.Vector3, vel: THREE.Vector3, bleed = 1) {
    if (this.gibs.length >= 140) {
      const old = this.gibs.shift()!;
      this.scene.remove(old.mesh);
    }
    const mesh = makeGibMesh(kind);
    mesh.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
    this.scene.add(mesh);
    const b = this.newBallistic();
    this.launch(b, at, vel);
    const r = new THREE.Box3().setFromObject(mesh).getSize(tmp).y * 0.35;
    this.gibs.push({ ...b, mesh, spin: new THREE.Vector3(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)), r, rest: false, bleed });
  }

  private gibs_(list: [GibKind, number][], at: THREE.Vector3, speed: number, dir?: THREE.Vector3) {
    for (const [kind, n] of list) {
      const count = Math.max(0, Math.round(n * move.goreGibs));
      for (let i = 0; i < count; i++) {
        const v = dir
          ? dir.clone().normalize().add(new THREE.Vector3(rnd(-0.8, 0.8), rnd(0, 0.9), rnd(-0.8, 0.8)))
          : new THREE.Vector3(rnd(-1, 1), rnd(0.3, 1.2), rnd(-1, 1));
        v.normalize().multiplyScalar(speed * rnd(0.5, 1.15));
        this.gib(kind, at.clone().add(new THREE.Vector3(rnd(-0.06, 0.06), rnd(-0.06, 0.06), rnd(-0.06, 0.06))), v);
      }
    }
  }

  // ---------------------------------------------------------------- 부위에 붙는 상처
  private tag<T extends THREE.Object3D>(o: T): T {
    o.userData.gore = true;
    return o;
  }

  /** 부위 상자 겉면 위의 점·바깥 방향 (부위 기준 좌표) */
  private surface(p: Part, local: THREE.Vector3) {
    const h = p.owner.halfSize(p.name);
    const r = [Math.abs(local.x) / h.x, Math.abs(local.y) / h.y, Math.abs(local.z) / h.z];
    const ax = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2;
    const pos = new THREE.Vector3(
      THREE.MathUtils.clamp(local.x, -h.x, h.x),
      THREE.MathUtils.clamp(local.y, -h.y, h.y),
      THREE.MathUtils.clamp(local.z, -h.z, h.z),
    );
    const n = new THREE.Vector3();
    n.setComponent(ax, Math.sign(local.getComponent(ax)) || 1);
    pos.setComponent(ax, h.getComponent(ax) * n.getComponent(ax));
    return { pos, n };
  }

  private toLocal(p: Part, world: THREE.Vector3) {
    const t = p.body.translation();
    const r = p.body.rotation();
    return world.clone().sub(tmp.set(t.x, t.y, t.z)).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w).invert());
  }

  private place(o: THREE.Object3D, pos: THREE.Vector3, n: THREE.Vector3, spin = Math.random() * Math.PI * 2) {
    o.position.copy(pos);
    o.quaternion.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, spin));
  }

  /** 벌어진 상처 (Y가 바깥). 길이 len, 깊으면 뼈가 보임 */
  private gash(len: number, deep: boolean) {
    const g = this.tag(new THREE.Group());
    const smear = new THREE.Mesh(GEO_SMEAR, MAT.fleshDark);
    smear.scale.set(len * 0.9, len * 0.9, 1);
    smear.rotation.x = -Math.PI / 2;
    smear.position.y = 0.002;
    g.add(smear);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.016, len * 0.32), MAT.flesh);
    lip.position.y = 0.004;
    g.add(lip);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(len * 0.82, 0.02, len * 0.14), MAT.cavity);
    inner.position.y = 0.006;
    g.add(inner);
    const muscle = new THREE.Mesh(new THREE.BoxGeometry(len * 0.6, 0.012, len * 0.08), MAT.muscle);
    muscle.position.y = 0.012;
    g.add(muscle);
    for (const s of [-1, 1]) {
      const fat = new THREE.Mesh(new THREE.BoxGeometry(len * 0.9, 0.008, 0.006), MAT.fat);
      fat.position.set(0, 0.012, s * len * 0.12);
      g.add(fat);
    }
    if (deep) {
      const bone = new THREE.Mesh(new THREE.BoxGeometry(len * 0.5, 0.012, 0.012), MAT.bone);
      bone.position.y = 0.014;
      bone.rotation.y = rnd(-0.3, 0.3);
      g.add(bone);
    }
    // 흘러내린 피 줄기
    const drip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.004, len * rnd(0.6, 1.4)), MAT.fleshDark);
    drip.position.set(rnd(-0.3, 0.3) * len, 0.003, len * 0.6);
    g.add(drip);
    return g;
  }

  /** 식칼: 길고 가는 베인 자국 (깨끗한 가장자리) */
  private slash(len: number, deep: boolean) {
    const g = this.tag(new THREE.Group());
    const lip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.012, len * 0.11), MAT.flesh);
    lip.position.y = 0.003;
    g.add(lip);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(len * 0.94, 0.016, len * 0.045), MAT.cavity);
    inner.position.y = 0.005;
    g.add(inner);
    for (const sd of [-1, 1]) {
      const fat = new THREE.Mesh(new THREE.BoxGeometry(len * 0.96, 0.006, 0.004), MAT.fat);
      fat.position.set(0, 0.009, sd * len * 0.04);
      g.add(fat);
    }
    if (deep) {
      const bone = new THREE.Mesh(new THREE.BoxGeometry(len * 0.6, 0.01, 0.008), MAT.bone);
      bone.position.y = 0.011;
      g.add(bone);
    }
    for (let i = 0; i < 3; i++) {
      // 상처에서 흘러내린 피 줄기
      const drip = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.003, len * rnd(0.3, 0.9)), MAT.fleshDark);
      drip.position.set(rnd(-0.4, 0.4) * len, 0.002, len * rnd(0.2, 0.5));
      g.add(drip);
    }
    return g;
  }

  /** 창: 둥근 구멍 + 부어오른 살 테두리 + 흘러내리는 피 */
  private puncture(r: number) {
    const g = this.tag(new THREE.Group());
    const smear = new THREE.Mesh(GEO_SMEAR, MAT.fleshDark);
    smear.scale.set(r * 1.6, r * 1.6, 1);
    smear.rotation.x = -Math.PI / 2;
    smear.position.y = 0.002;
    g.add(smear);
    const rim = new THREE.Mesh(lumpy(new THREE.TorusGeometry(r, r * 0.35, 5, 10), 0.25, 50), MAT.flesh);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.006;
    g.add(rim);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(r * 0.85, 10), MAT.cavity);
    hole.rotation.x = -Math.PI / 2;
    hole.position.y = 0.008;
    g.add(hole);
    const drip = new THREE.Mesh(new THREE.BoxGeometry(r * 0.5, 0.004, r * rnd(3, 6)), MAT.fleshDark);
    drip.position.set(0, 0.003, r * 2.5);
    g.add(drip);
    return g;
  }

  /** 망치: 검붉은 멍·함몰, 세면 살이 터지고 부러진 뼈가 튀어나옴 */
  private bruise(size: number, crack: boolean) {
    const g = this.tag(new THREE.Group());
    const outer = new THREE.Mesh(GEO_SMEAR, MAT.bruise);
    outer.scale.set(size, size * rnd(0.7, 1), 1);
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = 0.002;
    g.add(outer);
    const inner = new THREE.Mesh(GEO_POOL, MAT.bruiseDeep);
    inner.scale.set(size * 0.5, size * 0.5, 1);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.003;
    g.add(inner);
    if (crack) {
      const split = this.gash(size * 1.1, false);
      split.userData.gore = false;
      split.position.y = 0.001;
      g.add(split);
      for (let i = 0; i < 3; i++) {
        const shard = new THREE.Mesh(GEO.bone, MAT.bone);
        shard.scale.setScalar(rnd(0.7, 1.4));
        shard.position.set(rnd(-0.3, 0.3) * size, 0.035, rnd(-0.3, 0.3) * size);
        shard.rotation.set(rnd(-0.7, 0.7), rnd(0, 6), rnd(-0.7, 0.7));
        g.add(shard);
      }
    }
    return g;
  }

  /** 집게: 나란히 긁힌 깊은 자국 3줄 + 뜯겨서 덜렁이는 살가죽 + 드러난 근육 */
  private tear(len: number, deep: boolean) {
    const g = this.tag(new THREE.Group());
    const meat = new THREE.Mesh(lumpy(new THREE.BoxGeometry(len * 0.9, 0.014, len * 0.7, 3, 1, 3), 0.3, 40), MAT.muscle);
    meat.position.y = 0.004;
    g.add(meat);
    for (let i = -1; i <= 1; i++) {
      const groove = new THREE.Mesh(new THREE.BoxGeometry(len * rnd(0.8, 1.1), 0.018, len * 0.08), MAT.cavity);
      groove.position.set(rnd(-0.05, 0.05) * len, 0.007, i * len * 0.22);
      groove.rotation.y = rnd(-0.15, 0.15);
      g.add(groove);
    }
    const flap = new THREE.Mesh(new THREE.BoxGeometry(len * 0.7, 0.012, len * 0.45), MAT.fur);
    const under = new THREE.Mesh(new THREE.BoxGeometry(len * 0.66, 0.004, len * 0.42), MAT.flesh);
    under.position.y = -0.008;
    flap.add(under);
    flap.position.set(0, 0.03, len * 0.45);
    flap.rotation.x = rnd(0.6, 1.3); // 뒤집혀 덜렁
    g.add(flap);
    if (deep) {
      const bone = new THREE.Mesh(new THREE.BoxGeometry(len * 0.5, 0.012, 0.014), MAT.bone);
      bone.position.y = 0.012;
      g.add(bone);
    }
    return g;
  }

  private wound(style: WoundStyle, strength: number) {
    const deep = strength > 0.7;
    switch (style) {
      case 'slash':
        return this.slash(THREE.MathUtils.clamp(0.1 + strength * 0.16, 0.1, 0.3), deep);
      case 'puncture':
        return this.puncture(THREE.MathUtils.clamp(0.022 + strength * 0.02, 0.022, 0.05));
      case 'bruise':
        return this.bruise(THREE.MathUtils.clamp(0.06 + strength * 0.08, 0.06, 0.16), strength > 0.5);
      case 'tear':
        return this.tear(THREE.MathUtils.clamp(0.09 + strength * 0.1, 0.09, 0.2), deep);
      default:
        return this.gash(THREE.MathUtils.clamp(0.06 + strength * 0.12, 0.06, 0.2), deep);
    }
  }

  private addWound(p: Part, worldPoint: THREE.Vector3 | null, strength: number, style: WoundStyle = this.style) {
    const n = this.woundCount.get(p) ?? 0;
    if (n >= 9) return;
    this.woundCount.set(p, n + 1);
    let local: THREE.Vector3;
    if (worldPoint) local = this.toLocal(p, worldPoint);
    else {
      const h = p.owner.halfSize(p.name);
      local = new THREE.Vector3(rnd(-1, 1) * h.x, rnd(-1, 1) * h.y, rnd(-1, 1) * h.z).multiplyScalar(2);
    }
    const s = this.surface(p, local);
    const g = this.wound(style, strength);
    this.place(g, s.pos, s.n);
    p.mesh.add(g);
    const bleeds = style === 'puncture' || style === 'tear' ? 0.2 : style === 'bruise' ? 0.9 : 0.5;
    if (strength > bleeds) this.addBleeder(g, p, (style === 'puncture' ? 0.6 : 0.35) + strength * 0.3, move.goreBleedSec * 0.4);
    // 창이 세게 들어가면 반대편으로 뚫고 나온 구멍
    if (style === 'puncture' && strength >= 1) {
      const back = this.surface(p, s.pos.clone().multiplyScalar(-1));
      const out = this.wound('puncture', strength * 1.2);
      this.place(out, back.pos, back.n);
      p.mesh.add(out);
      this.addBleeder(out, p, 0.8, move.goreBleedSec * 0.5);
    }
  }

  /** 절단면 (Y가 바깥): 근육·지방층·뼈·골수, 목이면 기도·식도·동맥·척추 */
  private stump(r: number, neck: boolean, clean = false) {
    const g = this.tag(new THREE.Group());
    if (clean) {
      // 식칼: 한 번에 깨끗하게 잘린 평평한 단면 (뼈·골수가 같은 높이)
      const fatC = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.03, r * 1.03, 0.012, 12), MAT.fat);
      fatC.position.y = 0.004;
      g.add(fatC);
      const face = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.95, 0.016, 12), MAT.muscle);
      face.position.y = 0.008;
      g.add(face);
      const boneC = new THREE.Mesh(new THREE.CylinderGeometry(r * (neck ? 0.3 : 0.28), r * 0.3, 0.018, 9), MAT.bone);
      boneC.position.set(0, 0.009, neck ? -r * 0.35 : 0);
      g.add(boneC);
      const marrowC = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.14, r * 0.14, 0.02, 8), MAT.marrow);
      marrowC.position.copy(boneC.position);
      g.add(marrowC);
      if (neck) {
        const tr = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.02, 10, 1, true), MAT.trachea);
        tr.position.set(0, 0.01, r * 0.4);
        g.add(tr);
      }
      return g;
    }
    const fat = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.04, r * 1.04, 0.014, 10), MAT.fat);
    fat.position.y = 0.004;
    g.add(fat);
    const meat = new THREE.Mesh(lumpy(new THREE.CylinderGeometry(r * 0.93, r * 0.96, 0.03, 10, 1), 0.12, 60), MAT.flesh);
    meat.position.y = 0.012;
    g.add(meat);
    for (let i = 0; i < 6; i++) {
      // 찢긴 근육 덩어리 (가장자리)
      const a = (i / 6) * Math.PI * 2 + rnd(-0.3, 0.3);
      const m = new THREE.Mesh(GEO.flesh, i % 2 ? MAT.muscle : MAT.fleshDark);
      m.scale.setScalar(rnd(0.4, 0.75) * (r / 0.08));
      m.position.set(Math.cos(a) * r * 0.7, 0.03, Math.sin(a) * r * 0.7);
      g.add(m);
    }
    for (let i = 0; i < 3; i++) {
      // 매달린 살가죽 조각
      const a = rnd(0, Math.PI * 2);
      const skin = new THREE.Mesh(new THREE.BoxGeometry(r * 0.5, r * rnd(0.6, 1.2), 0.008), i ? MAT.flesh : MAT.fur);
      skin.position.set(Math.cos(a) * r, 0.01, Math.sin(a) * r);
      skin.rotation.set(rnd(-0.6, 0.6), -a + Math.PI / 2, rnd(-0.5, 0.5));
      g.add(skin);
    }
    if (this.weapon === null || this.weapon === 'claw') {
      // 뜯겨 나감: 늘어난 힘줄·혈관 가닥이 길게 매달림
      for (let i = 0; i < 4; i++) {
        const a = rnd(0, Math.PI * 2);
        const strand = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.007, rnd(0.06, 0.14), 4).translate(0, 0.05, 0), i % 2 ? MAT.tendon : MAT.heart);
        strand.position.set(Math.cos(a) * r * 0.5, 0.02, Math.sin(a) * r * 0.5);
        strand.rotation.set(rnd(-0.5, 0.5), 0, rnd(-0.5, 0.5));
        g.add(strand);
      }
    }
    if (neck) {
      const spine = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.28, r * 0.32, 0.08, 7), MAT.bone);
      spine.position.set(0, 0.045, -r * 0.35);
      spine.rotation.x = rnd(-0.25, 0.25);
      g.add(spine);
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.1, r * 0.1, 0.085, 6), MAT.marrow);
      cord.position.set(0, 0.05, -r * 0.35);
      g.add(cord);
      const trachea = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, 0.06, 8, 1, true), MAT.trachea);
      trachea.position.set(0, 0.035, r * 0.4);
      g.add(trachea);
      for (const s of [-1, 1]) {
        const artery = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.09, r * 0.09, 0.07, 6, 1, true), MAT.heart);
        artery.position.set(s * r * 0.45, 0.04, r * 0.15);
        artery.rotation.z = s * rnd(0.1, 0.4);
        g.add(artery);
      }
    } else {
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.26, r * 0.32, 0.09, 7), MAT.bone);
      bone.position.y = 0.05;
      bone.rotation.set(rnd(-0.3, 0.3), 0, rnd(-0.3, 0.3));
      g.add(bone);
      const marrow = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.16, r * 0.16, 0.006, 7), MAT.marrow);
      marrow.position.y = 0.045;
      bone.add(marrow);
      const shard = new THREE.Mesh(GEO.bone, MAT.bone);
      shard.position.set(r * 0.2, 0.06, 0);
      shard.rotation.z = -0.5;
      g.add(shard);
    }
    return g;
  }

  private addBleeder(obj: THREE.Object3D, part: Part, power: number, life: number) {
    this.bleeders.push({ obj, part, t: 0, life, power, nextPulse: 0, nextDrip: 0, sounded: false });
  }

  // ---------------------------------------------------------------- 창자 (매달려 끌리는 줄)
  private addRope(anchor: THREE.Object3D, part: Part, outDir: THREE.Vector3, n = 18) {
    const start = anchor.getWorldPosition(new THREE.Vector3());
    const pts: THREE.Vector3[] = [];
    const prev: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const p = start.clone().addScaledVector(outDir, i * 0.02).add(new THREE.Vector3(rnd(-0.01, 0.01), -i * 0.005, rnd(-0.01, 0.01)));
      pts.push(p);
      // 쏟아져 나오게: 처음 속도
      prev.push(p.clone().addScaledVector(outDir, -0.03 * (i / n)).add(new THREE.Vector3(rnd(-0.01, 0.01), 0, rnd(-0.01, 0.01))));
    }
    const mesh = this.tag(new THREE.Mesh(new THREE.BufferGeometry(), MAT.gut));
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.ropes.push({ anchor, part, pts, prev, mesh, ground: this.groundBelow(start), groundT: 0 });
  }

  private updateRope(r: Rope, dt: number) {
    const visible = r.part.mesh.visible && r.part.owner.active;
    r.mesh.visible = visible;
    if (!visible) return;
    const a = r.anchor.getWorldPosition(tmp);
    r.groundT -= dt;
    if (r.groundT <= 0) {
      r.ground = this.groundBelow(a);
      r.groundT = 0.25;
    }
    const g = -13 * dt * dt;
    for (let i = 1; i < r.pts.length; i++) {
      const p = r.pts[i], q = r.prev[i];
      const vx = (p.x - q.x) * 0.985, vy = (p.y - q.y) * 0.985, vz = (p.z - q.z) * 0.985;
      q.copy(p);
      p.x += vx;
      p.y += vy + g;
      p.z += vz;
    }
    r.pts[0].copy(a);
    for (let it = 0; it < 10; it++) {
      for (let i = 0; i < r.pts.length - 1; i++) {
        const p = r.pts[i], q = r.pts[i + 1];
        tmp2.subVectors(q, p);
        const d = tmp2.length() || 1e-6;
        const diff = (d - SEG) / d;
        if (i === 0) q.addScaledVector(tmp2, -diff);
        else {
          p.addScaledVector(tmp2, diff * 0.5);
          q.addScaledVector(tmp2, -diff * 0.5);
        }
      }
      for (let i = 1; i < r.pts.length; i++) {
        const p = r.pts[i];
        if (p.y < r.ground + 0.024) {
          p.y = r.ground + 0.024;
          r.prev[i].x = p.x - (p.x - r.prev[i].x) * 0.6; // 바닥 마찰
          r.prev[i].z = p.z - (p.z - r.prev[i].z) * 0.6;
        }
      }
    }
    r.mesh.geometry.dispose();
    r.mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(r.pts), r.pts.length * 3, 0.026, 6);
  }

  // ---------------------------------------------------------------- 화면에 튄 피
  private screenSplat(at: THREE.Vector3, amount: number) {
    const d = this.camera.getWorldPosition(tmp).distanceTo(at);
    const k = amount * move.goreScreen * THREE.MathUtils.clamp(1 - (d - 0.8) / 2.2, 0, 1);
    if (k < 0.05) return;
    const blobs: string[] = [];
    const n = 5 + Math.round(k * 8);
    for (let i = 0; i < n; i++) {
      const edge = Math.random() < 0.7;
      const x = edge ? (Math.random() < 0.5 ? rnd(-5, 18) : rnd(82, 105)) : rnd(10, 90);
      const y = rnd(-5, 105);
      const r = rnd(4, 14) * (0.6 + k);
      blobs.push(`radial-gradient(circle at ${x}% ${y}%, rgba(110,0,6,0.95) 0, rgba(90,0,4,0.85) ${r * 0.6}vmin, rgba(70,0,3,0) ${r}vmin)`);
      // 흘러내리는 줄기
      if (Math.random() < 0.5) blobs.push(`linear-gradient(180deg, rgba(0,0,0,0) ${y}%, rgba(100,0,5,0.7) ${y + 1}%, rgba(100,0,5,0) ${y + rnd(10, 30)}%) ${x}% 0 / ${rnd(0.6, 1.6)}vmin 100% no-repeat`);
    }
    this.screenEl.style.background = blobs.join(',');
    this.screenAmt = Math.min(1, Math.max(this.screenAmt, k * 1.2));
  }

  setWeapon(k: WeaponKind | null) {
    this.weapon = k;
  }

  private get style(): WoundStyle {
    return this.weapon ? STYLE[this.weapon] : 'gash';
  }

  // ---------------------------------------------------------------- 사건 (ragdoll·weapons가 부름)
  /** 무기로 맞음: 맞은 자리에서 피가 튀고 상처가 벌어짐 */
  spray(p: Part, at: THREE.Vector3, strength: number, strong: boolean) {
    const s = Math.min(1.5, strength);
    const c = p.body.translation();
    const out = at.clone().sub(tmp.set(c.x, c.y, c.z)).normalize();
    const style = this.style;
    const n = 14 + 40 * s + (strong ? 30 : 0);
    if (style === 'slash') this.burst(at, n * 1.2, 2.5 + 4 * s, out, 1.3); // 베면 부채꼴로 넓게 튐
    else if (style === 'puncture') this.burst(at, n * 0.7, 1.5 + 4.5 * s, out, 0.25); // 찌르면 한 줄기로 쭉
    else if (style === 'bruise') this.burst(at, n * (s > 0.5 ? 0.9 : 0.3), 1.5 + 3 * s, out, 1.0); // 둔기: 세게 맞아야 터짐
    else this.burst(at, n, 2 + 3.5 * s, out, 0.8);
    this.addWound(p, at, strong ? 1 : s, style);
    if (style === 'tear') this.gibs_([['furFlesh', 1 + (strong ? 2 : 0)], ['flesh', strong ? 2 : 1]], at, 2.5, out); // 집게: 살점이 뜯겨 나감
    else if (style === 'bruise' && s > 0.6) this.gibs_([['bone', 2], ['flesh', 1]], at, 2.5, out);
    else if (strong) this.gibs_([['flesh', 2], ['furFlesh', 1], ['bone', 1]], at, 3, out);
    this.fx.squish(at, 0.4 + 0.5 * s);
    this.screenSplat(at, 0.3 + 0.6 * s);
  }

  /** 다른 이유(쥐어짜기·충돌)로 다침: 쌓이면 상처와 피 */
  damaged(p: Part, frac: number) {
    const acc = (this.damageAcc.get(p) ?? 0) + frac;
    if (acc < 0.18) {
      this.damageAcc.set(p, acc);
      return;
    }
    this.damageAcc.set(p, acc - 0.18);
    this.addWound(p, null, Math.min(1, acc));
    const t = p.body.translation();
    this.burst(tmp2.set(t.x, t.y, t.z).clone(), 12, 1.6);
  }

  /** 부위가 떨어져 나감 (뜯김·잘림·파손): 양쪽 절단면 + 동맥 피 */
  sever(p: Part) {
    const doll = p.owner;
    const j = doll.jointLocal(p);
    const neck = p.name === 'head';
    const h = doll.halfSize(p.name);
    const r = neck ? 0.095 : Math.min(h.x, h.z) * 0.95;
    // 떨어진 쪽
    const sp = this.surface(p, j.part);
    const clean = this.weapon === 'cleaver';
    const a = this.stump(r, neck, clean);
    this.place(a, sp.pos, sp.n);
    p.mesh.add(a);
    this.addBleeder(a, p, 0.6, move.goreBleedSec * 0.6);
    // 몸통 쪽 (팔·다리가 쓰이는 자리에서 뿜어 나옴)
    const torso = doll.parts.torso;
    const st = this.surface(torso, j.torso);
    const b = this.stump(r, neck, clean);
    this.place(b, st.pos, st.n);
    torso.mesh.add(b);
    this.addBleeder(b, torso, neck ? 1.6 : 1.1, move.goreBleedSec);
    const at = doll.jointPoint(p);
    this.burst(at, 70, 4.2);
    this.gibs_([['flesh', 3], ['bone', 1]], at, 2.5);
    this.fx.squish(at, 1);
    this.screenSplat(at, 0.9);
  }

  /**
   * 식칼로 궤적대로 잘림 (ragdoll.slice): 남은 부위와 떨어진 조각 양쪽에 잘린 면(살·지방·뼈) + 피.
   * cap = 잘린 면 다각형, center = 그 중심, nKeep = 남은 쪽 방향 (모두 부위 기준 좌표, 조각도 같은 기준에서 시작).
   */
  sliced(p: Part, chunk: THREE.Object3D, cap: THREE.Vector3[], center: THREE.Vector3, nKeep: THREE.Vector3) {
    const out = nKeep.clone().negate(); // 남은 부위의 잘린 면이 바라보는 쪽
    // 잘린 면 크기 → 뼈 굵기
    let r = 0;
    for (const v of cap) r += v.distanceTo(center);
    r /= cap.length;
    const face = (n: THREE.Vector3) => {
      const g = this.tag(new THREE.Group());
      const fat = new THREE.Mesh(capGeometry(cap.map((v) => v.clone().addScaledVector(n, 0.002)), center.clone().addScaledVector(n, 0.002), n), MAT.fat);
      g.add(fat);
      // 살: 가장자리 지방층 안쪽으로 조금 작게
      const inner = cap.map((v) => v.clone().lerp(center, 0.12).addScaledVector(n, 0.004));
      g.add(new THREE.Mesh(capGeometry(inner, center.clone().addScaledVector(n, 0.004), n), MAT.muscle));
      const kind = p.name;
      if (kind === 'torso') {
        // 몸통 단면: 척추 + 어두운 몸속 + 장기 덩어리
        const cav = cap.map((v) => v.clone().lerp(center, 0.4).addScaledVector(n, 0.006));
        g.add(new THREE.Mesh(capGeometry(cav, center.clone().addScaledVector(n, 0.006), n), MAT.cavity));
        for (const [m, k] of [[MAT.gut, 0.06], [MAT.liver, 0.05], [MAT.lung, 0.055]] as const) {
          const o = new THREE.Mesh(GEO.flesh, m);
          o.scale.setScalar(k / 0.04);
          o.position.copy(center).add(new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(r * 0.3)).addScaledVector(n, 0.012);
          g.add(o);
        }
      }
      // 뼈 (단면에 보이는 하얀 원 + 골수)
      const boneR = kind === 'torso' ? r * 0.16 : r * 0.3;
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(boneR, boneR, 0.016, 9), MAT.bone);
      const marrow = new THREE.Mesh(new THREE.CylinderGeometry(boneR * 0.5, boneR * 0.5, 0.02, 8), MAT.marrow);
      const at = center.clone().addScaledVector(n, 0.008);
      if (kind === 'torso') at.z -= r * 0.4; // 척추는 등 쪽
      this.place(bone, at, n);
      this.place(marrow, at, n);
      g.add(bone, marrow);
      return g;
    };
    const a = face(out);
    p.mesh.add(a);
    this.addBleeder(a, p, p.name === 'torso' ? 1.4 : 1.0, move.goreBleedSec * 0.8);
    const b = face(nKeep.clone());
    chunk.add(b);
    // 조각도 피를 흘림 (조각은 부위가 아니라서, 보이는지 확인용으로 조각 모양과 인형만 넘김)
    this.addBleeder(b, { mesh: chunk, owner: p.owner } as unknown as Part, 0.7, move.goreBleedSec * 0.5);
    const t = p.body.translation();
    const rq = p.body.rotation();
    const q = new THREE.Quaternion(rq.x, rq.y, rq.z, rq.w);
    const w = center.clone().applyQuaternion(q).add(tmp.set(t.x, t.y, t.z));
    const wn = out.clone().applyQuaternion(q);
    this.burst(w, 70, 3.5, wn, 0.9);
    this.burst(w.clone(), 50, 3, wn.clone().negate(), 0.9);
    if (p.name === 'torso') {
      // 배가 갈리면 창자가 쏟아짐
      const anchor = this.tag(new THREE.Object3D());
      anchor.position.copy(center);
      p.mesh.add(anchor);
      this.addRope(anchor, p, wn, 18);
      this.gibs_([['gut', 2], ['liver', 1], ['flesh', 4], ['rib', 2]], w, 3, wn);
      this.pool(w, 0.9);
    } else this.gibs_([['flesh', 2], ['bone', 1]], w, 2.5, wn);
    this.fx.squish(w, 1.2);
    this.screenSplat(w, 0.9);
  }

  /** 부위 파손 (내구도 0): 머리는 터지고, 몸통은 배가 갈라짐 */
  destroyed(p: Part) {
    const t = p.body.translation();
    const at = new THREE.Vector3(t.x, t.y, t.z);
    if (this.weapon === 'hammer') {
      this.pulverize(p, at);
      return;
    }
    this.fx.squish(at, 1.2);
    this.screenSplat(at, 1.2);
    if (p.name === 'head') {
      this.burst(at, 160, 5.5);
      this.gibs_(
        [['brain', 5], ['eye', 2], ['skull', 7], ['tooth', 5], ['flesh', 5], ['furFlesh', 3]],
        at,
        4.5,
      );
      // 찌그러진 머리: 드러난 뇌·피범벅
      const mess = this.tag(new THREE.Group());
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Mesh(GEO.brain, MAT.brain);
        b.position.set(rnd(-0.12, 0.12), 0.17, rnd(-0.12, 0.12));
        b.scale.setScalar(rnd(0.7, 1.2));
        mess.add(b);
      }
      const pulp = new THREE.Mesh(lumpy(new THREE.BoxGeometry(0.4, 0.06, 0.38, 4, 1, 4), 0.25, 30), MAT.flesh);
      pulp.position.y = 0.15;
      mess.add(pulp);
      for (let i = 0; i < 5; i++) {
        const sh = new THREE.Mesh(GEO.skull, MAT.bone);
        sh.position.set(rnd(-0.18, 0.18), 0.19, rnd(-0.18, 0.18));
        sh.rotation.set(rnd(-1, 1), rnd(0, 6), rnd(-1, 1));
        mess.add(sh);
      }
      const eye = makeGibMesh('eye');
      eye.position.set(0.08, 0.05, 0.2);
      eye.rotation.y = 0.4;
      mess.add(eye);
      p.mesh.add(mess);
      this.addBleeder(mess, p, 0.8, move.goreBleedSec * 0.7);
    } else if (p.name === 'torso') {
      this.eviscerate(p, at);
    } else {
      this.burst(at, 60, 3.5);
      this.gibs_([['bone', 3], ['flesh', 4], ['furFlesh', 2]], at, 3);
    }
  }

  /** 망치 강타: 부위가 통째로 산산조각 — 피 안개 + 뼈·살점·장기 조각이 사방으로 */
  private pulverize(p: Part, at: THREE.Vector3) {
    this.fx.squish(at, 1.5);
    this.fx.crunchBig(at);
    this.screenSplat(at, 1.6);
    this.burst(at, 280, 6.5);
    this.burst(at, 120, 2.2);
    const lists: Record<string, [GibKind, number][]> = {
      head: [['skull', 16], ['brain', 9], ['eye', 2], ['tooth', 9], ['flesh', 10], ['furFlesh', 7]],
      torso: [['rib', 9], ['bone', 7], ['heart', 1], ['lung', 3], ['liver', 2], ['stomach', 1], ['kidney', 2], ['gut', 6], ['flesh', 16], ['furFlesh', 9]],
      limb: [['bone', 8], ['flesh', 10], ['furFlesh', 6]],
    };
    const key = p.name === 'head' || p.name === 'torso' ? p.name : 'limb';
    this.gibs_(lists[key], at, 5.5);
    const y = this.groundBelow(at);
    if (y > -1e8) {
      for (let i = 0; i < 6; i++)
        this.decal(new THREE.Vector3(at.x + rnd(-0.4, 0.4), y, at.z + rnd(-0.4, 0.4)), UP, rnd(0.2, 0.45));
      this.pool(at, key === 'torso' ? 1.3 : 0.7);
    }
    p.owner.pulverize(p);
  }

  /** 배가 갈라짐: 갈비뼈·장기가 보이고, 장기가 튀어나가고, 창자가 쏟아짐 */
  private eviscerate(p: Part, at: THREE.Vector3) {
    const h = p.owner.halfSize('torso');
    const g = this.tag(new THREE.Group());
    g.position.set(0, -0.02, h.z);
    const hole = new THREE.Mesh(lumpy(new THREE.BoxGeometry(0.34, 0.4, 0.04, 4, 4, 1), 0.12, 25), MAT.cavity);
    g.add(hole);
    const rim = new THREE.Mesh(lumpy(new THREE.TorusGeometry(0.18, 0.025, 5, 12), 0.3, 30), MAT.flesh);
    rim.scale.set(1, 1.15, 1);
    rim.position.z = 0.015;
    g.add(rim);
    const fatRim = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.012, 4, 12), MAT.fat);
    fatRim.scale.set(1, 1.15, 1);
    fatRim.position.z = 0.012;
    g.add(fatRim);
    for (let i = 0; i < 5; i++) {
      // 부러진 갈비뼈 (일부는 튀어나옴)
      const rib = new THREE.Mesh(new THREE.BoxGeometry(i % 2 ? 0.14 : 0.26, 0.016, 0.018), MAT.bone);
      rib.position.set(i % 2 ? rnd(-0.08, 0.08) : 0, 0.15 - i * 0.045, 0.03);
      rib.rotation.set(rnd(-0.6, 0.6), rnd(-0.4, 0.4), rnd(-0.4, 0.4));
      g.add(rib);
    }
    const inside: [THREE.BufferGeometry, THREE.Material, number, number][] = [
      [GEO.lung, MAT.lung, -0.08, 0.06],
      [GEO.lung, MAT.lung, 0.08, 0.06],
      [GEO.heart, MAT.heart, 0.02, 0.02],
      [GEO.liver, MAT.liver, -0.04, -0.08],
      [GEO.stomach, MAT.stomach, 0.07, -0.07],
      [GEO.gut, MAT.gut, 0, -0.14],
    ];
    for (const [geo, mat, x, y] of inside) {
      const o = new THREE.Mesh(geo, mat);
      o.position.set(x, y, rnd(0.0, 0.03));
      o.rotation.set(rnd(-0.5, 0.5), rnd(-0.5, 0.5), rnd(-0.5, 0.5));
      g.add(o);
    }
    p.mesh.add(g);
    this.addBleeder(g, p, 1.0, move.goreBleedSec);
    // 쏟아지는 창자 2줄
    for (const x of [-0.05, 0.06]) {
      const anchor = this.tag(new THREE.Object3D());
      anchor.position.set(x, -0.12, h.z + 0.02);
      p.mesh.add(anchor);
      const r = p.body.rotation();
      const out = new THREE.Vector3(0, -0.4, 1).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)).normalize();
      this.addRope(anchor, p, out, x < 0 ? 20 : 14);
    }
    const r = p.body.rotation();
    const fwd = new THREE.Vector3(0, 0.2, 1).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w));
    this.burst(at, 180, 5, fwd, 1.0);
    this.gibs_(
      [['heart', 1], ['lung', 2], ['liver', 1], ['stomach', 1], ['kidney', 2], ['gut', 3], ['rib', 4], ['flesh', 7], ['furFlesh', 3]],
      at,
      4,
      fwd,
    );
    this.pool(at, 1.1);
  }

  /** 죽음: 시체 밑에 피 웅덩이가 천천히 번짐 */
  death(doll: Ragdoll) {
    const t = doll.parts.torso.body.translation();
    this.pool(new THREE.Vector3(t.x, t.y, t.z), 0.85);
  }

  private pool(at: THREE.Vector3, size: number) {
    const y = this.groundBelow(at);
    if (y < -1e8) return;
    if (this.pools.length >= 10) {
      const old = this.pools.shift()!;
      this.scene.remove(old.mesh);
    }
    const mesh = this.tag(new THREE.Mesh(GEO_POOL, poolMat));
    mesh.rotation.set(-Math.PI / 2, 0, Math.random() * 6);
    mesh.position.set(at.x, y + 0.006, at.z);
    mesh.scale.setScalar(0.01);
    this.scene.add(mesh);
    this.pools.push({ mesh, t: 0, size: size * (0.8 + 0.2 * move.goreBlood) });
  }

  /** 인형을 새로 세울 때: 그 인형에 붙은 상처·창자·출혈을 지움 */
  clearDoll(doll: Ragdoll) {
    for (const name of Object.keys(doll.parts) as PartName[]) {
      const p = doll.parts[name];
      for (const c of [...p.mesh.children]) if (c.userData.gore) p.mesh.remove(c);
      this.woundCount.delete(p);
      this.damageAcc.delete(p);
    }
    this.bleeders = this.bleeders.filter((b) => b.part.owner !== doll);
    for (const r of this.ropes.filter((r) => r.part.owner === doll)) {
      this.scene.remove(r.mesh);
      r.mesh.geometry.dispose();
    }
    this.ropes = this.ropes.filter((r) => r.part.owner !== doll);
  }

  /** 새 판: 바닥·벽의 피, 살점, 웅덩이 모두 치움 */
  clearWorld() {
    for (const m of this.decals) m.count = 0;
    this.nextDecal = 0;
    for (const d of this.drops) d.alive = false;
    for (let i = 0; i < DROPS; i++) this.dropMesh.setMatrixAt(i, ZERO_M);
    this.dropMesh.instanceMatrix.needsUpdate = true;
    for (const g of this.gibs) this.scene.remove(g.mesh);
    this.gibs = [];
    for (const p of this.pools) this.scene.remove(p.mesh);
    this.pools = [];
  }

  // ---------------------------------------------------------------- 매 프레임
  update(dt: number) {
    dt = Math.min(dt, 0.05);
    // 피 방울
    let moved = false;
    for (let i = 0; i < DROPS; i++) {
      const d = this.drops[i];
      if (!d.alive) continue;
      moved = true;
      const hit = this.stepBallistic(d, dt, 0.4);
      if (hit) {
        d.alive = false;
        this.dropMesh.setMatrixAt(i, ZERO_M);
        if (d.pos.y > -50 && (d.size > 0.018 || Math.random() < 0.45)) {
          const n = hit === 'wall' ? d.wallNormal : UP;
          const at = hit === 'ground' ? tmp2.set(d.pos.x, d.ground, d.pos.z) : d.pos;
          this.decal(at, n, d.size * rnd(2.5, 5.5), d.vel);
        }
        continue;
      }
      // 날아가는 방향으로 길쭉한 방울
      const sp = d.vel.length();
      tmpQ.setFromUnitVectors(UP, tmp.copy(d.vel).divideScalar(sp || 1));
      tmpM.compose(d.pos, tmpQ, tmp.set(d.size, d.size * (1 + Math.min(3, sp * 0.4)), d.size));
      this.dropMesh.setMatrixAt(i, tmpM);
    }
    if (moved) this.dropMesh.instanceMatrix.needsUpdate = true;
    let top = 0;
    for (let i = DROPS - 1; i >= 0; i--)
      if (this.drops[i].alive) {
        top = i + 1;
        break;
      }
    this.dropMesh.count = top;

    // 살점·장기
    for (const g of this.gibs) {
      if (g.rest) continue;
      const hit = this.stepBallistic(g, dt, 0.2, g.r);
      g.mesh.rotation.x += g.spin.x * dt;
      g.mesh.rotation.y += g.spin.y * dt;
      g.mesh.rotation.z += g.spin.z * dt;
      if (hit === 'wall') {
        const n = g.wallNormal;
        this.decal(g.pos, n, rnd(0.08, 0.16), g.vel);
        const vn = g.vel.dot(n);
        g.vel.addScaledVector(n, -1.4 * vn).multiplyScalar(0.4);
        g.pos.addScaledVector(n, 0.03);
        g.wallDist = 1e9;
      } else if (hit === 'ground') {
        if (g.pos.y < -50) {
          g.rest = true;
          continue;
        }
        const impact = -g.vel.y;
        g.pos.y = g.ground + g.r;
        if (impact > 1.2) {
          this.decal(tmp2.set(g.pos.x, g.ground, g.pos.z), UP, rnd(0.07, 0.15) * g.bleed, g.vel);
          if (impact > 3) this.burst(g.pos, 4, 1.2);
        }
        g.vel.y = impact * 0.25;
        g.vel.x *= 0.5;
        g.vel.z *= 0.5;
        g.spin.multiplyScalar(0.45);
        // 바닥에 닿은 채 느려지면 멈춤 (전에는 닿을 때마다 위로 올려서 계속 통통 튀었음)
        if (impact < 1.6 && Math.hypot(g.vel.x, g.vel.z) < 0.4) {
          g.rest = true;
          g.pos.y = g.ground + g.r * 0.6;
        }
      }
      g.mesh.position.copy(g.pos);
    }

    // 출혈 (심장 박동마다 뿜음 → 점점 약해짐 → 뚝뚝)
    const now = performance.now() / 1000;
    this.bleeders = this.bleeders.filter((b) => b.t < b.life * 1.8);
    for (const b of this.bleeders) {
      b.t += dt;
      if (!b.part.mesh.visible || !b.part.owner.active) continue;
      const k = Math.max(0, 1 - b.t / b.life);
      const pos = b.obj.getWorldPosition(tmp2).clone();
      const dir = new THREE.Vector3(0, 1, 0).applyQuaternion(b.obj.getWorldQuaternion(tmpQ));
      if (k > 0 && now >= b.nextPulse) {
        b.nextPulse = now + rnd(0.5, 0.7);
        this.burst(pos, 8 * b.power * (0.4 + k), (1.5 + 2.8 * b.power) * (0.5 + 0.5 * k), dir, 0.35);
        // 소리는 상처가 생긴 첫 뿜음에만 (매번 나니 너무 많다는 피드백)
        if (b.power > 1 && !b.sounded) {
          b.sounded = true;
          this.fx.spurt(pos, b.power);
        }
      }
      if (now >= b.nextDrip) {
        b.nextDrip = now + rnd(0.05, 0.12) / (0.3 + k);
        this.drop(pos, dir.multiplyScalar(rnd(0.1, 0.6)).add(tmp.set(rnd(-0.2, 0.2), 0, rnd(-0.2, 0.2))), rnd(0.01, 0.02));
      }
    }

    for (const r of this.ropes) this.updateRope(r, dt);

    for (const p of this.pools) {
      p.t += dt;
      const s = p.size * (1 - Math.exp(-p.t / 4));
      p.mesh.scale.set(s, s, 1);
    }

    if (this.screenAmt > 0) {
      this.screenAmt = Math.max(0, this.screenAmt - dt * 0.35);
      this.screenEl.style.opacity = String(Math.min(0.9, this.screenAmt));
    }
  }
}

const GEO_SMEAR = splatGeo(0.77);
const GEO_POOL = splatGeo(0.53);
