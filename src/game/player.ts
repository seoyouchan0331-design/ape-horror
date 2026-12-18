import * as THREE from 'three';
import { MONSTERS } from './monsters';
import type { WeaponKind } from './weapons';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { Hand } from './hand';
import { PLAYER_GROUPS, QUERY_NO_HANDS } from './physicsGroups';

/** 몸 충돌체 (캡슐): 반지름, 원통 절반 높이 → 전체 키 약 1.2m */
export const RADIUS = 0.35;
export const HALF = 0.25;

const UP = new THREE.Vector3(0, 1, 0);
const APE = { dark: 0x5e3a2e, mid: 0x7a4a38, skin: 0xd4a27c };

export type Side = 'left' | 'right';
export type Surface = 'ground' | 'wall';
export type MoveState = 'ground' | 'air' | 'wall';

/** 손맛 피드백(소리·먼지·흔들림)을 받는 쪽. 판정 로직과 연출을 분리해 둔다. */
export interface PlayerFeedback {
  plant(point: THREE.Vector3, kind: Surface, strength: number): void;
  beat(combo: number): void;
  stagger(): void;
  jump(power: number): void;
  whiff(): void;
  /** 쥔 손으로 밀려고 할 때 (막힘) */
  blocked(): void;
}

interface Arm {
  side: Side;
  held: boolean;
  planted: boolean;
  kind: Surface;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  hand: THREE.Vector3;
  armMesh: THREE.Mesh;
  handMesh: THREE.Mesh;
  /** 몬스터일 때만 보이는 손톱 */
  claws: THREE.Group;
}

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();

export class Player {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  /** 터치로 조작하는 물리 손 (2단계) */
  readonly hands: Record<Side, Hand>;
  /** 터치로 조작할 손 (Shift로 전환) */
  activeSide: Side = 'right';
  /** 마지막으로 Q/E를 누른 팔과 시각 — 터치할 때 "방금 안 민 손"을 고르는 데 씀 */
  lastPressSide: Side | null = null;
  lastPressTime = -1e9;
  readonly root = new THREE.Group();
  private arms: Record<Side, Arm>;
  /** 잃은 팔: 그쪽 팔로는 못 밂 (기획서 4장 · 6.2) */
  armLost: Record<Side, boolean> = { left: false, right: false };
  /** 미는 힘 배율: 다리를 잃으면 줄고, 몬스터 AI는 조금 큼 */
  pushScale = 1;
  /** 점프 높이·벽 오르기 배율 (몬스터) */
  jumpScale = 1;
  /** 몸무게 배율 (몬스터: 무거워서 안 밀림) */
  massScale = 1;
  /** 한 손에 물건을 들면 느려지나 (몬스터는 안 느려짐) */
  holdSlows = true;
  /** 꺼져 있으면 물리·화면에서 빠짐 (잡혀서 인형이 된 동안) */
  active = true;
  /** 얼어 있음: Q/E로 못 움직임 (판 소개 중, 숨는 시간의 몬스터) */
  frozen = false;
  /** 1인칭일 때 내 몸통·머리를 안 그림 (팔·손은 보임) */
  hideBody = false;
  /** 몸통 모양 (손으로 쥘 때 강조 표시용) */
  bodyMesh!: THREE.Mesh;
  private looks: { mat: THREE.MeshStandardMaterial; color: number }[] = [];
  /** 몬스터일 때만 보이는 부품 (빛나는 눈, 이빨 입, 성난 눈썹, 우람한 어깨, 등 가시) */
  private monsterBits = new THREE.Group();
  /** 몬스터 종류별 부품 (기준 그림 monster_*.png) */
  private kindBits = {} as Record<WeaponKind, THREE.Group>;
  private monsterKind: WeaponKind | null = null;
  private monsterLook = false;

  facing = Math.PI; // 처음엔 -z(벽 쪽)를 봄
  grounded = false;
  /** 점프한 뒤 아직 안 내려옴 (착지 충격파용) */
  private jumped = false;
  private airMinVy = 0;
  /** 점프 후 착지했을 때 (fallSpeed = 내려오던 가장 빠른 속도 m/s). 분쇄자 충격파 (round.ts) */
  onLand: (fallSpeed: number) => void = () => {};
  state: MoveState = 'ground';

  // 리듬
  combo = 0;
  lastInterval = 0;
  private prevInterval = 0;
  private lastPushTime = -1e9;
  private lastPushSide: Side | null = null;
  staggerUntil = 0;

  // 점프
  chargeStart: number | null = null;

  private moveDir = new THREE.Vector3();
  private mantleDir = new THREE.Vector3();
  private mantleGoal = new THREE.Vector3();
  private mantleUntil = 0;
  // 몸보다 작은 구로 바닥을 검사 (벽에 붙어 있을 때 벽을 바닥으로 착각하지 않게)
  private shapeBall = new RAPIER.Ball(RADIUS * 0.8);
  /** 몸 크기 배율 (몬스터 2배, 기준 이미지 monster.png). 충돌체·팔 길이·어깨 위치가 모두 커짐 */
  size = 1;
  get radius() {
    return RADIUS * this.size;
  }
  get half() {
    return HALF * this.size;
  }
  /** 발바닥 높이 */
  get feetY() {
    return this.body.translation().y - this.half - this.radius;
  }

  constructor(
    private world: RAPIER.World,
    scene: THREE.Scene,
    spawn: THREE.Vector3,
    private fx: PlayerFeedback,
  ) {
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .lockRotations()
        .setCcdEnabled(true),
    );
    this.collider = this.makeCollider();
    this.hands = { left: new Hand(world, this.body), right: new Hand(world, this.body) };

    this.buildMesh();
    scene.add(this.root);

    const mkArm = (side: Side): Arm => {
      const armMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.1, 1, 6).translate(0, 0.5, 0),
        new THREE.MeshStandardMaterial({ color: APE.mid, flatShading: true }),
      );
      const handMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.17, 0.12, 0.19),
        new THREE.MeshStandardMaterial({ color: APE.skin, flatShading: true }),
      );
      scene.add(armMesh, handMesh);
      // 몬스터 손톱: 손 앞으로 뻗은 검은 갈고리 3개
      const claws = new THREE.Group();
      const clawMat = new THREE.MeshStandardMaterial({ color: 0x120808, flatShading: true });
      clawMat.userData.fixed = true;
      for (const x of [-0.055, 0, 0.055]) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.13, 4), clawMat);
        c.position.set(x, -0.03, 0.14);
        c.rotation.x = 1.9;
        claws.add(c);
      }
      claws.visible = false;
      handMesh.add(claws);
      return {
        side,
        held: false,
        planted: false,
        kind: 'ground',
        point: new THREE.Vector3(),
        normal: new THREE.Vector3(),
        hand: spawn.clone(),
        armMesh,
        handMesh,
        claws,
      };
    };
    this.arms = { left: mkArm('left'), right: mkArm('right') };
  }

  private makeCollider() {
    return this.world.createCollider(
      RAPIER.ColliderDesc.capsule(this.half, this.radius)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setMass(move.playerMass * this.massScale)
        .setCollisionGroups(PLAYER_GROUPS),
      this.body,
    );
  }

  /** 몸 크기 바꾸기 (판마다: 몬스터 2배, 생존자 1배). 충돌체를 새로 만들고 모양·손 길이도 맞춤 */
  setSize(s: number) {
    if (Math.abs(s - this.size) < 1e-3) return;
    const p = this.body.translation();
    const grow = (s - this.size) * (HALF + RADIUS);
    this.size = s;
    this.world.removeCollider(this.collider, false);
    (this as { collider: RAPIER.Collider }).collider = this.makeCollider();
    this.shapeBall = new RAPIER.Ball(this.radius * 0.8);
    this.root.scale.setScalar(s);
    for (const a of Object.values(this.arms)) a.armMesh.scale.set(s, 1, s);
    for (const a of Object.values(this.arms)) a.handMesh.scale.setScalar(s);
    for (const h of Object.values(this.hands)) h.scale = s;
    // 커질 때 바닥에 박히지 않게 위로
    if (grow > 0) this.body.setTranslation({ x: p.x, y: p.y + grow, z: p.z }, true);
  }

  private buildMesh() {
    const mat = (color: number) => new THREE.MeshStandardMaterial({ color, flatShading: true });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(RADIUS * 0.95, HALF * 2, 3, 7), mat(APE.mid));
    torso.position.y = -0.05;
    this.bodyMesh = torso;
    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.1), mat(APE.skin));
    belly.position.set(0, -0.05, RADIUS * 0.85);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.38), mat(APE.dark));
    head.position.set(0, 0.5, 0.02);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.06), mat(APE.skin));
    face.position.set(0, 0.47, 0.21);
    const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.02), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    eyes.position.set(0, 0.53, 0.245);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.1), mat(APE.skin));
      ear.position.set(sx * 0.24, 0.52, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.16), mat(APE.dark));
      leg.position.set(sx * 0.14, -0.48, 0);
      this.root.add(ear, leg);
    }
    this.root.add(torso, belly, head, face, eyes);
    this.buildMonsterBits();
  }

  /** 몬스터 전용 부품. 색이 고정이라 붉은 털 물들이기에서 빠짐 (userData.fixed) */
  private buildMonsterBits() {
    const g = this.monsterBits;
    const box = (w: number, h: number, d: number, color: number, x: number, y: number, z: number, basic = false) => {
      const mat = basic ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshStandardMaterial({ color, flatShading: true });
      mat.userData.fixed = true;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      g.add(m);
      return m;
    };
    // 빛나는 붉은 눈 + 성난 눈썹 뼈
    for (const sx of [-1, 1]) {
      box(0.075, 0.045, 0.02, 0xff2a14, sx * 0.065, 0.53, 0.253, true);
      box(0.14, 0.045, 0.07, 0x2a0808, sx * 0.075, 0.578, 0.235).rotation.z = sx * 0.38;
    }
    // 크게 벌린 입 + 이빨 (송곳니 4개)
    box(0.22, 0.11, 0.04, 0x1e0303, 0, 0.405, 0.236);
    box(0.26, 0.06, 0.12, 0x3a0b0b, 0, 0.345, 0.2); // 튀어나온 아래턱
    for (let i = 0; i < 6; i++) {
      const x = -0.085 + i * 0.034;
      const fang = i === 0 || i === 5;
      box(0.022, fang ? 0.06 : 0.032, 0.015, 0xeee4cc, x, fang ? 0.43 : 0.443, 0.258);
      box(0.022, fang ? 0.055 : 0.028, 0.015, 0xeee4cc, x, fang ? 0.38 : 0.368, 0.258);
    }
    // 우람한 어깨 (등 쪽으로 솟은 근육)
    for (const sx of [-1, 1]) box(0.24, 0.18, 0.32, 0x4a0d0d, sx * 0.25, 0.25, -0.04).rotation.z = -sx * 0.32;
    box(0.36, 0.16, 0.2, 0x4a0d0d, 0, 0.3, -0.2); // 굽은 등 혹
    // 등 가시
    const spikeMat = new THREE.MeshStandardMaterial({ color: 0x150a0a, flatShading: true });
    spikeMat.userData.fixed = true;
    for (const [y, h] of [[0.42, 0.16], [0.26, 0.2], [0.1, 0.17], [-0.06, 0.13]]) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.045, h, 4), spikeMat);
      sp.position.set(0, y, -0.3 - (y > 0.2 ? 0.02 : 0));
      sp.rotation.x = -1.15;
      g.add(sp);
    }
    // ---- 종류별 부품 (8단계) ----
    const kind = (k: WeaponKind) => {
      const kg = new THREE.Group();
      kg.visible = false;
      g.add(kg);
      this.kindBits[k] = kg;
      return (w: number, h: number, d: number, color: number, x: number, y: number, z: number, basic = false) => {
        const m = box(w, h, d, color, x, y, z, basic);
        g.remove(m);
        kg.add(m);
        return m;
      };
    };
    const bz = RADIUS * 0.85 + 0.052; // 배 앞면
    // 도살자: 배에 피 얼룩
    const bu = kind('cleaver');
    bu(0.16, 0.12, 0.01, 0x8a0e0e, -0.06, -0.12, bz);
    bu(0.1, 0.2, 0.01, 0x7a0a0a, 0.09, -0.02, bz);
    bu(0.07, 0.07, 0.01, 0x8a0e0e, -0.1, 0.08, bz);
    // 꼬챙이: 머리 뒤부터 등까지 큰 가시 줄
    kind('spear');
    const skMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, flatShading: true });
    skMat.userData.fixed = true;
    for (const [y, h, z] of [[0.66, 0.2, -0.16], [0.54, 0.24, -0.26], [0.34, 0.26, -0.34], [0.16, 0.22, -0.34], [0.0, 0.17, -0.32]]) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.05, h, 4), skMat);
      sp.position.set(0.06, y, z);
      sp.rotation.set(-1.0, 0, -0.35);
      this.kindBits.spear.add(sp);
    }
    // 분쇄자: 어깨·팔꿈치 쪽 녹슨 붉은 판
    const cr = kind('hammer');
    for (const sx of [-1, 1]) {
      cr(0.2, 0.14, 0.28, 0x9e3526, sx * 0.3, 0.3, -0.03).rotation.z = -sx * 0.32;
      cr(0.1, 0.12, 0.1, 0x9e3526, sx * 0.2, 0.42, 0.12).rotation.z = -sx * 0.5;
    }
    cr(0.26, 0.1, 0.16, 0x9e3526, 0, 0.36, -0.24);
    // 집게손: 이마에 작은 눈 2개 더 + 가슴에 할퀸 흉터
    const pi = kind('claw');
    for (const sx of [-1, 1]) pi(0.03, 0.03, 0.02, 0xff2a14, sx * 0.04, 0.62, 0.21, true);
    for (const [x, y] of [[-0.06, -0.02], [0.0, -0.06], [0.06, -0.1]]) pi(0.025, 0.2, 0.01, 0x7a2a22, x, y, bz).rotation.z = -0.6;
    g.visible = false;
    this.root.add(g);
  }

  // ------------------------------------------------------------------ 입력

  /** 밀 방향 = 카메라가 바라보는 수평 방향 (월드 기준, 길이 1) */
  setMoveDir(dir: THREE.Vector3) {
    this.moveDir.copy(dir);
  }

  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.facing), 0, Math.cos(this.facing));
  }

  private pushDir(out: THREE.Vector3) {
    return this.moveDir.lengthSq() > 0 ? out.copy(this.moveDir) : this.forward(out);
  }

  /** Q(왼팔) / E(오른팔) 누름 */
  pressArm(side: Side, now: number) {
    const arm = this.arms[side];
    const other = this.arms[side === 'left' ? 'right' : 'left'];
    if (arm.held || !this.active || this.frozen) return;
    arm.held = true;
    if (this.armLost[side]) {
      this.fx.whiff();
      return;
    }
    if (other.held) this.chargeStart = now; // 두 손 같이 누름 → 점프 모으기 시작

    this.lastPressSide = side;
    this.lastPressTime = now;

    // 터치로 조작 중인 손 (기획서 3.3, 3.6):
    // 쥐고 있거나, 쥐러 가는 중이거나, 손가락이 닿아 있으면 그 손 키는 무시 → 반대 키만으로 계속 달림
    // 손가락을 뗐고 빈손이면 이동용 손으로 돌아옴
    const hand = this.hands[side];
    if (hand.mode === 'touch') {
      if (hand.hold !== 'none' || hand.isPending || hand.dragging) {
        if (hand.hold !== 'none') this.fx.blocked();
        return;
      }
      hand.exitTouch();
    }

    const pos = this.body.translation();
    const dir = this.pushDir(new THREE.Vector3());

    // 1) 벽 확인: 이미 벽을 짚은 손이 있으면 그 벽 쪽으로, 아니면 이동 방향으로
    const wallArm = this.plantedWallArm();
    const wallDir = wallArm ? tmpV2.copy(wallArm.normal).negate() : dir;
    const wall = this.rayHit(tmpV.set(pos.x, pos.y + 0.15 * this.size, pos.z), wallDir, this.radius + move.wallReach * this.size);
    if (wall && Math.abs(wall.normal.y) < 0.5) {
      this.plant(arm, 'wall', wall.point, wall.normal);
      const scale = this.rhythm(side, now) * this.holdScale(side) * this.pushScale;
      this.wallPush(wall.point, wall.normal, dir, scale);
      this.fx.plant(wall.point, 'wall', scale);
      return;
    }

    // 2) 바닥 확인: 손 짚을 위치(몸 앞) 아래로 광선
    if (this.grounded) {
      const reach = tmpV.set(pos.x, pos.y, pos.z).addScaledVector(dir, move.handReach * this.size);
      const ground = this.rayHit(reach, tmpV2.set(0, -1, 0), 1.2 * this.size);
      const point = ground ? ground.point : new THREE.Vector3(pos.x, pos.y - this.half - this.radius, pos.z);
      this.plant(arm, 'ground', point, ground ? ground.normal : UP.clone());
      const scale = this.rhythm(side, now) * this.holdScale(side) * this.pushScale;
      this.groundPush(dir, scale);
      this.fx.plant(point, 'ground', scale);
      return;
    }

    // 3) 공중: 허공을 휘저음
    this.fx.whiff();
  }

  /** 다른 손에 물건을 들고 있으면 느려짐 (기획서 3.3) */
  private holdScale(side: Side) {
    const other = this.hands[side === 'left' ? 'right' : 'left'];
    return other.hold === 'object' && this.holdSlows ? move.holdPushScale : 1;
  }

  /** Q / E 뗌 */
  releaseArm(side: Side, now: number) {
    const arm = this.arms[side];
    if (!arm.held) return;
    if (this.chargeStart !== null) {
      const held = now - this.chargeStart;
      this.chargeStart = null;
      if (held >= move.jumpMinChargeMs) this.jump(held);
    }
    arm.held = false;
    arm.planted = false;
  }

  /** 점프 모으기 진행도 0~1 (HUD용), 모으는 중이 아니면 -1 */
  chargeProgress(now: number) {
    if (this.chargeStart === null) return -1;
    const held = now - this.chargeStart;
    if (held < move.jumpMinChargeMs) return -1;
    return Math.min(1, (held - move.jumpMinChargeMs) / Math.max(1, move.jumpMaxChargeMs - move.jumpMinChargeMs));
  }

  get multiplier() {
    return move.rhythmEnabled ? 1 + this.combo * move.rhythmMultStep : 1;
  }

  isStaggering(now: number) {
    return now < this.staggerUntil;
  }

  // ------------------------------------------------------------------ 판정

  /** 리듬 판정 후 이번 밀기의 추진력 배율을 돌려줌 */
  private rhythm(side: Side, now: number): number {
    const interval = now - this.lastPushTime;
    if (!move.rhythmEnabled) {
      // 리듬 꺼짐: 누를 때마다 똑같은 힘으로 나감
      this.combo = 0;
      this.lastInterval = this.lastPushSide === null ? 0 : interval;
      this.lastPushTime = now;
      this.lastPushSide = side;
      return 1;
    }
    const alternated = this.lastPushSide !== null && this.lastPushSide !== side;

    if (this.lastPushSide === null || interval > move.rhythmMaxMs) {
      // 멈췄다가 새로 시작: 조용히 초기화
      this.combo = 0;
      this.prevInterval = 0;
    } else if (!alternated || interval < move.rhythmMinMs) {
      // 같은 손 연속 / 너무 빠른 헛손질
      this.breakRhythm(now);
    } else {
      if (this.prevInterval > 0) {
        const off = Math.abs(interval - this.prevInterval) / this.prevInterval;
        if (off <= move.rhythmTolerance) {
          this.combo = Math.min(this.combo + 1, move.rhythmMaxCombo);
          this.fx.beat(this.combo);
        } else {
          this.breakRhythm(now);
        }
      }
      this.prevInterval = interval;
    }
    this.lastInterval = this.lastPushSide === null ? 0 : interval;
    this.lastPushTime = now;
    this.lastPushSide = side;
    return this.multiplier * (this.isStaggering(now) ? move.staggerPushScale : 1);
  }

  private breakRhythm(now: number) {
    if (this.combo >= move.staggerMinCombo && move.staggerMs > 0) {
      this.staggerUntil = now + move.staggerMs;
      this.fx.stagger();
    }
    this.combo = 0;
    this.prevInterval = 0;
  }

  private groundPush(dir: THREE.Vector3, scale: number) {
    const v = this.body.linvel();
    const h = new THREE.Vector3(v.x, 0, v.z);
    const before = h.length();
    h.addScaledVector(dir, move.pushImpulse * scale);
    const cap = move.maxGroundSpeed * this.multiplier * Math.max(1, this.pushScale);
    const after = h.length();
    // 최고 속도를 넘으면 더 빨라지지는 않게 (원래 속도가 더 빨랐으면 그 속도는 유지)
    if (after > cap && after > before) h.setLength(Math.max(cap, before));
    this.body.setLinvel({ x: h.x, y: v.y, z: h.z }, true);
  }

  private wallPush(wallPoint: THREE.Vector3, normal: THREE.Vector3, dir: THREE.Vector3, scale: number) {
    const pos = this.body.translation();
    const v = this.body.linvel();
    const into = tmpV.copy(normal).negate();
    into.y = 0;
    into.normalize();

    // 벽 꼭대기 찾기: 벽 안쪽 살짝 위에서 아래로 광선 → 손이 닿는 높이에 윗면이 있으면 넘어가기
    const reachUp = (move.armLength + 0.1) * this.size;
    const probe = new THREE.Vector3().copy(wallPoint).addScaledVector(into, 0.25);
    probe.y = pos.y + reachUp;
    const top = this.rayHit(probe, new THREE.Vector3(0, -1, 0), reachUp + this.half + this.radius);
    if (top && top.normal.y > 0.7) {
      // 발이 윗면보다 조금 높아지는 데 필요한 속도 (v = √(2gh))
      const feetY = pos.y - this.half - this.radius;
      const h = Math.max(0, top.point.y - feetY + 0.2);
      const vy = Math.max(move.ledgeBoostUp, Math.sqrt(2 * move.gravity * h));
      this.body.setLinvel(
        { x: into.x * move.ledgeBoostForward, y: Math.max(v.y, vy), z: into.z * move.ledgeBoostForward },
        true,
      );
      // 벽에 막혀 앞 속도가 사라지지 않도록, 넘어가는 동안 계속 앞으로 밀어 줌
      this.mantleDir.copy(into);
      this.mantleGoal.copy(wallPoint).addScaledVector(into, this.radius + 0.2);
      this.mantleUntil = performance.now() + 700;
      for (const a of Object.values(this.arms)) if (a.kind === 'wall') a.planted = false;
      return;
    }

    // 벽을 따라 옆으로 가는 성분 (A/D)
    const side = tmpV2.copy(dir).addScaledVector(into, -dir.dot(into));
    side.y = 0;
    const lateral = side.multiplyScalar(move.pushImpulse * 0.5 * scale);
    this.body.setLinvel(
      {
        x: v.x * 0.3 + lateral.x + into.x * 0.4,
        y: Math.max(v.y, move.climbImpulse * scale * this.jumpScale),
        z: v.z * 0.3 + lateral.z + into.z * 0.4,
      },
      true,
    );
  }

  /** AI용: 바로 점프 (t = 0~1 세기) */
  forceJump(t: number) {
    this.jump(move.jumpMinChargeMs + t * (move.jumpMaxChargeMs - move.jumpMinChargeMs));
  }

  private jump(heldMs: number) {
    const t = THREE.MathUtils.clamp(
      (heldMs - move.jumpMinChargeMs) / Math.max(1, move.jumpMaxChargeMs - move.jumpMinChargeMs),
      0,
      1,
    );
    const up = THREE.MathUtils.lerp(move.jumpUpMin, move.jumpUpMax, t) * this.jumpScale;
    const wallArm = this.plantedWallArm();
    const v = this.body.linvel();

    if (wallArm) {
      // 벽 점프: 벽에서 밀려나며 위로
      const away = wallArm.normal.clone();
      away.y = 0;
      away.normalize().multiplyScalar(move.wallJumpAway * (0.5 + 0.5 * t));
      this.body.setLinvel({ x: away.x, y: up, z: away.z }, true);
    } else if (this.grounded) {
      const dir = this.pushDir(new THREE.Vector3());
      const fwd = THREE.MathUtils.lerp(move.jumpForwardMin, move.jumpForwardMax, t);
      const h = new THREE.Vector3(v.x, 0, v.z).addScaledVector(dir, fwd);
      this.body.setLinvel({ x: h.x, y: up, z: h.z }, true);
    } else {
      return;
    }
    for (const a of Object.values(this.arms)) a.planted = false;
    this.grounded = false;
    this.jumped = true;
    this.airMinVy = 0;
    this.fx.jump(t);
  }

  private plant(arm: Arm, kind: Surface, point: THREE.Vector3, normal: THREE.Vector3) {
    arm.planted = true;
    arm.kind = kind;
    arm.point.copy(point);
    arm.normal.copy(normal);
  }

  private plantedWallArm(): Arm | undefined {
    return Object.values(this.arms).find((a) => a.planted && a.kind === 'wall');
  }

  private rayHit(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number) {
    const ray = new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z });
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, QUERY_NO_HANDS, undefined, this.body);
    if (!hit) return null;
    const p = ray.pointAt(hit.timeOfImpact);
    return {
      point: new THREE.Vector3(p.x, p.y, p.z),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
    };
  }

  // ------------------------------------------------------------------ 매 물리 단계

  fixedUpdate(dt: number, now: number) {
    if (!this.active) return;
    const pos = this.body.translation();
    let v = this.body.linvel();

    // 바닥 판정: 작은 구를 아래로 쓸어 봄 (모서리에서도 잘 잡히게)
    const hit = this.world.castShape(
      pos,
      { x: 0, y: 0, z: 0, w: 1 },
      { x: 0, y: -1, z: 0 },
      this.shapeBall,
      0,
      this.half + this.radius * 0.2 + 0.12,
      false,
      undefined,
      QUERY_NO_HANDS,
      undefined,
      this.body,
    );
    const wasGrounded = this.grounded;
    this.grounded = !!hit && hit.normal1.y > 0.5 && v.y < 3;
    if (!this.grounded) this.airMinVy = Math.min(this.airMinVy, v.y);
    else if (!wasGrounded && this.jumped) {
      this.jumped = false;
      this.onLand(-this.airMinVy);
    }
    if (this.grounded && wasGrounded) this.airMinVy = 0;

    const mass = move.playerMass * this.massScale;
    if (Math.abs(this.collider.mass() - mass) > 1e-3) this.collider.setMass(mass);
    for (const h of Object.values(this.hands)) h.fixedUpdate(dt, now);
    v = this.body.linvel(); // 손(철봉 매달리기)이 방금 준 힘을 지우지 않게 다시 읽음

    // 손이 너무 멀어지면 자동으로 떨어짐
    for (const arm of Object.values(this.arms)) {
      if (!arm.planted) continue;
      const shoulder = this.shoulderWorld(arm.side, tmpV);
      const limit = (arm.kind === 'wall' ? move.armLength + 0.4 : move.armLength) * this.size;
      if (shoulder.distanceTo(arm.point) > limit) arm.planted = false;
    }

    const wallArm = this.plantedWallArm();
    this.state = wallArm ? 'wall' : this.grounded ? 'ground' : 'air';
    this.body.setGravityScale(wallArm ? move.wallHangGravity : 1, true);

    // 마찰 / 공기 저항 (수평만)
    // 점프를 모으는 동안(Q+E 꾹)은 땅 마찰 대신 공중 저항만 → 달리던 속도를 유지한 채 점프
    const charging = this.chargeStart !== null && now - this.chargeStart >= move.jumpMinChargeMs;
    const drag = this.grounded && !charging ? move.groundDrag : move.airDrag;
    const k = Math.exp(-drag * dt);
    let vx = v.x * k;
    let vz = v.z * k;

    // 벽 끝 넘어가는 중: 앞으로 계속 밀기 (윗면에 올라서면 끝)
    if (now < this.mantleUntil) {
      // 몸 중심이 벽 윗면 안쪽(목표 지점)을 지나면 끝: 넘어가서 반대편으로 떨어지지 않게
      const passed =
        (pos.x - this.mantleGoal.x) * this.mantleDir.x + (pos.z - this.mantleGoal.z) * this.mantleDir.z >= 0;
      if (passed || (this.grounded && v.y <= 0.5)) {
        this.mantleUntil = 0;
        if (passed) {
          vx = this.mantleDir.x * 0.5;
          vz = this.mantleDir.z * 0.5;
        }
      } else {
        vx = this.mantleDir.x * move.ledgeBoostForward;
        vz = this.mantleDir.z * move.ledgeBoostForward;
      }
    }
    this.body.setLinvel({ x: vx, y: v.y, z: vz }, true);

    // 리듬 시간 초과 → 조용히 초기화
    if (now - this.lastPushTime > move.rhythmMaxMs) {
      this.combo = 0;
      this.prevInterval = 0;
    }

    // 바라보는 방향
    let target: number | null = null;
    if (wallArm) target = Math.atan2(-wallArm.normal.x, -wallArm.normal.z);
    else if (vx * vx + vz * vz > 0.5) target = Math.atan2(vx, vz);
    else if (this.moveDir.lengthSq() > 0) target = Math.atan2(this.moveDir.x, this.moveDir.z);
    if (target !== null) {
      let d = target - this.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.facing += d * (1 - Math.exp(-move.turnSpeed * dt));
    }
  }

  /** 켜기/끄기: 끄면 몸 충돌·화면에서 사라짐 (그동안은 인형이 대신함) */
  setActive(on: boolean) {
    this.active = on;
    this.body.setEnabled(on);
    this.root.visible = on;
    for (const a of Object.values(this.arms)) {
      a.armMesh.visible = on;
      a.handMesh.visible = on;
      a.held = false;
      a.planted = false;
    }
    if (!on) for (const h of Object.values(this.hands)) h.exitTouch();
  }

  /** 몬스터 모습: 검붉은 털 + 빛나는 눈·이빨·가시·손톱, 굵은 팔 (크기는 setSize) */
  setMonsterLook(on: boolean, kind: WeaponKind | null = null) {
    this.monsterLook = on;
    this.monsterKind = on ? kind : null;
    for (const [k, kg] of Object.entries(this.kindBits)) kg.visible = k === this.monsterKind;
    this.monsterBits.visible = on;
    for (const a of Object.values(this.arms)) a.claws.visible = on;
    if (!this.looks.length) {
      const mats = new Set<THREE.MeshStandardMaterial>();
      this.root.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m instanceof THREE.MeshStandardMaterial && !m.userData.fixed) mats.add(m);
      });
      for (const a of Object.values(this.arms)) {
        mats.add(a.armMesh.material as THREE.MeshStandardMaterial);
        mats.add(a.handMesh.material as THREE.MeshStandardMaterial);
      }
      this.looks = [...mats].map((mat) => ({ mat, color: mat.color.getHex() }));
    }
    for (const l of this.looks) {
      l.mat.color.setHex(l.color);
      if (on) l.mat.color.lerp(new THREE.Color(kind ? MONSTERS[kind].tint : 0x6a0c0c), kind ? MONSTERS[kind].mix : 0.68);
    }
    // 분쇄자: 돌처럼 갈라진 회색 주먹
    if (on && kind === 'hammer') for (const a of Object.values(this.arms)) (a.handMesh.material as THREE.MeshStandardMaterial).color.setHex(0x6a6661);
  }

  respawn(p: THREE.Vector3) {
    this.jumped = false;
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    for (const a of Object.values(this.arms)) a.planted = false;
    for (const h of Object.values(this.hands)) h.exitTouch();
    this.combo = 0;
  }

  // ------------------------------------------------------------------ 화면

  /** 지금 화면에 보이는 손 위치 */
  visualHand(side: Side) {
    return this.arms[side].hand.clone();
  }

  shoulderWorld(side: Side, out: THREE.Vector3) {
    // 화면용 모델(root)이 아니라 물리 몸 기준으로 계산: 그려지기 전에도 정확함
    const p = this.body.translation();
    out.set(side === 'left' ? 0.3 : -0.3, 0.22, 0.05).multiplyScalar(this.size).applyAxisAngle(UP, this.facing);
    return out.set(out.x + p.x, out.y + p.y, out.z + p.z);
  }

  render(dt: number, now: number) {
    if (!this.active) return;
    const p = this.body.translation();
    this.root.position.set(p.x, p.y, p.z);
    for (const c of this.root.children) c.visible = !this.hideBody && (c !== this.monsterBits || this.monsterLook);
    this.root.rotation.set(0, this.facing, 0);
    // 비틀거림: 몸이 좌우로 휘청
    const stag = Math.max(0, this.staggerUntil - now) / Math.max(1, move.staggerMs);
    this.root.rotation.z = Math.sin(now * 0.025) * 0.35 * stag;
    // 숨는/웅크린 느낌: 밀 때 살짝 앞으로 숙임
    const v = this.body.linvel();
    this.root.rotation.x = Math.min(0.35, Math.hypot(v.x, v.z) * 0.04);
    this.root.updateMatrixWorld();

    const target = new THREE.Vector3();
    for (const arm of Object.values(this.arms)) {
      const sx = arm.side === 'left' ? 1 : -1;
      if (arm.planted) {
        target.copy(arm.point);
      } else if (arm.held) {
        // 짚을 곳이 없을 때: 앞으로 허우적
        this.root.localToWorld(target.set(sx * 0.3, 0.05, 0.85));
      } else if (this.state === 'air') {
        this.root.localToWorld(target.set(sx * 0.65, 0.15, 0.15));
      } else {
        // 평소: 주먹으로 바닥 짚고 선 자세
        this.root.localToWorld(target.set(sx * 0.45, -HALF - RADIUS + 0.06, 0.3));
      }
      const hand = this.hands[arm.side];
      if (hand.mode === 'touch') arm.hand.copy(hand.position); // 터치 손: 물리 손 위치 그대로
      else if (arm.planted) arm.hand.copy(target);
      else arm.hand.lerp(target, 1 - Math.exp(-16 * dt));

      // 터치로 조작 중인 손은 노랗게, 무언가 쥐고 있으면 주황으로 빛남
      const mat = arm.handMesh.material as THREE.MeshStandardMaterial;
      mat.emissive.setHex(hand.hold !== 'none' ? 0x8a3000 : arm.side === this.activeSide ? 0x5a4600 : 0x000000);

      const shoulder = this.shoulderWorld(arm.side, new THREE.Vector3());
      const d = tmpV.copy(arm.hand).sub(shoulder);
      const len = Math.max(0.01, d.length());
      arm.armMesh.position.copy(shoulder);
      arm.armMesh.quaternion.setFromUnitVectors(UP, d.normalize());
      const thick = this.monsterLook ? 1.4 : 1; // 몬스터 팔은 굵고 손은 큼
      arm.armMesh.scale.set(this.size * thick, len, this.size * thick);
      arm.handMesh.scale.setScalar(this.size * (this.monsterLook ? 1.3 : 1));
      arm.handMesh.position.copy(arm.hand);
      arm.handMesh.quaternion.copy(this.root.quaternion);
      // 잃은 팔은 안 보임
      arm.armMesh.visible = arm.handMesh.visible = !this.armLost[arm.side];
    }
  }
}
