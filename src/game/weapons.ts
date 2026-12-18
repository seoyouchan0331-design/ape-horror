import * as THREE from 'three';
import { gore } from './gore';
import { abilities } from './abilities';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import type { Gesture } from '../input/touch';
import type { Player, Side } from './player';
import type { Feedback } from './feedback';
import type { Hand } from './hand';
import type { Ragdoll, Part } from './ragdoll';

/**
 * 무기 (기획서 3.5, 6.4, 개발 4단계). 몬스터 전용이지만 4단계는 오프라인이라 플레이어가 대신 써 봄.
 * - R: 조작 중인 손에 무기 꺼내기/넣기 · T: 무기 종류 바꾸기 (테스트용)
 * - **직접 조종** (2026-12-18 결정): 손가락을 움직인 만큼 무기가 움직임 (터치패드처럼, 화면 어디를 눌러도 됨).
 *   정해진 동작(탭 후 밀기·길게 누르기) 없음. 무기가 실제로 어떻게 움직여 어디에 닿았는지로 판정.
 *   깊이(앞뒤)만 자동: 앞쪽 가까이에 인형이 있으면 그 깊이에 맞춰 둠.
 * - 더블탭: 창에 꽂힌 / 집게에 물린 부위 빼기
 * 무기는 손에 붙은 모양 + 기하 판정(날 선분·머리 위치)으로 처리. 물리 충돌체는 없음.
 */

export type WeaponKind = 'cleaver' | 'spear' | 'hammer' | 'claw';
export const WEAPON_KINDS: WeaponKind[] = ['cleaver', 'spear', 'hammer', 'claw'];

interface WeaponDef {
  label: string;
  /** 손잡이(손)에서 날이 시작하는 거리 / 끝까지 거리 / 머리 중심 거리 (m) */
  bladeFrom: number;
  length: number;
  headAt: number;
  /** 주 용도 */
  cuts: boolean; // 베면 관절 절단
  impales: boolean; // 찌르면 꽂힘
  crushMul: number; // 분쇄 피해 배율 (crushDamage 기준)
  clamps: boolean; // 길게 누르면 물기 (집게)
  build(): { group: THREE.Group; jaws?: [THREE.Object3D, THREE.Object3D] };
}

const METAL = 0x4a4a4c;
const DARK = 0x333437;
const RUST = 0xb0482a;
const WRAP = 0xc9b99a;
const WRAP2 = 0xb3a283;
const matCache = new Map<number, THREE.MeshStandardMaterial>();
const mat = (c: number) => {
  let m = matCache.get(c);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.3, flatShading: true });
    matCache.set(c, m);
  }
  return m;
};
const add = (g: THREE.Object3D, geo: THREE.BufferGeometry, c: number, x: number, y: number, z = 0) => {
  const m = new THREE.Mesh(geo, mat(c));
  m.position.set(x, y, z);
  g.add(m);
  return m;
};
const boxAt = (g: THREE.Object3D, w: number, h: number, d: number, y: number, c: number, x = 0, z = 0) =>
  add(g, new THREE.BoxGeometry(w, h, d), c, x, y, z);
/** 모서리를 깎은 상자 (기준 그림의 각진 로우폴리 느낌) */
const chamfAt = (g: THREE.Object3D, w: number, h: number, d: number, y: number, c: number, x = 0, z = 0, k = 0.2) => {
  const e = Math.min(w, h, d) * k;
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + e, -h / 2 + e);
  s.lineTo(w / 2 - e, -h / 2 + e);
  s.lineTo(w / 2 - e, h / 2 - e);
  s.lineTo(-w / 2 + e, h / 2 - e);
  const geo = new THREE.ExtrudeGeometry(s, { depth: d - 2 * e, bevelEnabled: true, bevelSize: e, bevelThickness: e, bevelSegments: 1 });
  geo.translate(0, 0, -(d - 2 * e) / 2);
  return add(g, geo, c, x, y, z);
};
/** 옆면 윤곽(XY)을 두께 d로 뽑은 판 (날·집게) */
const plate = (g: THREE.Object3D, pts: [number, number][], d: number, c: number, bevel = 0.006) => {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(s, { depth: d - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1 });
  geo.translate(0, 0, -(d - 2 * bevel) / 2);
  return add(g, geo, c, 0, 0);
};
/** 천을 감은 손잡이: 마디마다 살짝 다른 색·굵기 */
const wrapAt = (g: THREE.Object3D, y0: number, y1: number, w: number) => {
  const n = Math.max(2, Math.round((y1 - y0) / 0.045));
  const seg = (y1 - y0) / n;
  for (let i = 0; i < n; i++) {
    const ww = w * (i % 2 ? 1.04 : 0.98);
    boxAt(g, ww, seg * 0.94, ww, y0 + seg * (i + 0.5), i % 3 === 1 ? WRAP2 : WRAP);
  }
};
/** 리벳·볼트 (축 = z 방향) */
const rivet = (g: THREE.Object3D, x: number, y: number, z: number, r = 0.011, sides = 6) => {
  const geo = new THREE.CylinderGeometry(r, r, 0.012, sides);
  geo.rotateX(Math.PI / 2);
  return add(g, geo, DARK, x, y, z);
};
/** 팔각 기둥 (축 = x 방향) — 망치 머리 */
const octX = (g: THREE.Object3D, r: number, len: number, x: number, y: number, c: number, r2 = r) => {
  const geo = new THREE.CylinderGeometry(r2, r, len, 8);
  geo.rotateY(Math.PI / 8);
  geo.rotateZ(-Math.PI / 2);
  return add(g, geo, c, x, y);
};

/** 모양은 기준 이미지 weapons.png (원점 = 손잡이 쥐는 곳, +Y = 무기 끝 방향) */
const DEFS: Record<WeaponKind, WeaponDef> = {
  cleaver: {
    label: '식칼',
    bladeFrom: 0.18,
    length: 0.62,
    headAt: 0.42,
    cuts: true,
    impales: false,
    crushMul: 0.25,
    clamps: false,
    build() {
      const g = new THREE.Group();
      wrapAt(g, -0.12, 0.14, 0.048);
      // 끝 쇠뭉치 + 고리 구멍
      chamfAt(g, 0.064, 0.05, 0.064, -0.145, DARK);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.006, 4, 8), mat(DARK));
      ring.position.set(0, -0.178, 0);
      g.add(ring);
      chamfAt(g, 0.075, 0.045, 0.075, 0.16, DARK);
      // 날: 넓은 사각 칼날, 앞날은 이가 빠진 계단 모양, 아래 앞 모서리는 비스듬히
      plate(g, [
        [-0.035, 0.18], [0.05, 0.18], [0.185, 0.26], [0.18, 0.31], [0.19, 0.32], [0.185, 0.4],
        [0.195, 0.41], [0.19, 0.5], [0.2, 0.51], [0.2, 0.62], [-0.035, 0.62],
      ], 0.024, METAL, 0.007);
      // 두꺼운 등
      chamfAt(g, 0.022, 0.44, 0.034, 0.4, DARK, -0.03);
      // 녹슨 덧판 + 리벳 2개
      chamfAt(g, 0.075, 0.15, 0.034, 0.53, RUST, -0.002);
      for (const y of [0.5, 0.56]) for (const z of [0.018, -0.018]) rivet(g, -0.002, y, z);
      return { group: g };
    },
  },
  spear: {
    label: '창',
    bladeFrom: 1.0,
    length: 1.38,
    headAt: 1.2,
    cuts: false,
    impales: true,
    crushMul: 0.2,
    clamps: false,
    build() {
      const g = new THREE.Group();
      chamfAt(g, 0.06, 0.06, 0.06, -0.15, DARK);
      wrapAt(g, -0.12, 0.86, 0.042);
      chamfAt(g, 0.066, 0.1, 0.066, 0.91, DARK);
      // 녹슨 소켓 + 리벳
      chamfAt(g, 0.056, 0.16, 0.05, 1.04, RUST);
      rivet(g, 0, 1.05, 0.026, 0.009);
      rivet(g, 0, 1.05, -0.026, 0.009);
      // 뒤로 꺾인 갈고리 두 개
      for (const sx of [1, -1]) {
        plate(g, [[sx * 0.02, 1.07], [sx * 0.03, 1.12], [sx * 0.09, 1.04], [sx * 0.05, 1.06]], 0.018, DARK, 0.004);
      }
      // 넓적한 마름모(잎) 날
      plate(g, [[0, 1.1], [0.068, 1.17], [0.042, 1.18], [0, 1.38], [-0.042, 1.18], [-0.068, 1.17]], 0.022, METAL, 0.008);
      return { group: g };
    },
  },
  hammer: {
    label: '대형 망치',
    bladeFrom: 0.68,
    length: 0.92,
    headAt: 0.8,
    cuts: false,
    impales: false,
    crushMul: 1,
    clamps: false,
    build() {
      const g = new THREE.Group();
      chamfAt(g, 0.07, 0.06, 0.07, -0.16, DARK);
      chamfAt(g, 0.058, 0.03, 0.058, -0.12, DARK);
      wrapAt(g, -0.1, 0.4, 0.048);
      // 쇠 슬리브 + 고리 두 개
      chamfAt(g, 0.07, 0.045, 0.07, 0.42, DARK);
      boxAt(g, 0.05, 0.22, 0.05, 0.56, METAL);
      chamfAt(g, 0.07, 0.04, 0.07, 0.5, DARK);
      chamfAt(g, 0.075, 0.04, 0.075, 0.675, DARK);
      // 팔각 머리: 가운데 기둥 + 깎은 양 끝 + 녹 띠 + 볼록한 가운데 블록
      octX(g, 0.105, 0.36, 0, 0.8, METAL);
      octX(g, 0.105, 0.05, 0.205, 0.8, METAL, 0.08);
      octX(g, 0.08, 0.05, -0.205, 0.8, METAL, 0.105);
      octX(g, 0.11, 0.06, 0.14, 0.8, RUST);
      octX(g, 0.11, 0.06, -0.14, 0.8, RUST);
      chamfAt(g, 0.15, 0.23, 0.23, 0.8, DARK, 0, 0, 0.15);
      return { group: g };
    },
  },
  claw: {
    label: '크러셔 집게',
    bladeFrom: 0.5,
    length: 0.85,
    headAt: 0.72,
    cuts: false,
    impales: false,
    crushMul: 0.4,
    clamps: true,
    build() {
      const g = new THREE.Group();
      chamfAt(g, 0.07, 0.06, 0.07, -0.16, DARK);
      rivet(g, 0, -0.16, 0.036, 0.008);
      wrapAt(g, -0.13, 0.28, 0.046);
      chamfAt(g, 0.068, 0.05, 0.068, 0.3, DARK);
      // 녹슨 몸통 + 볼트 4개(앞뒤)
      chamfAt(g, 0.17, 0.13, 0.12, 0.4, RUST);
      for (const x of [-0.05, 0.05]) for (const y of [0.37, 0.43]) for (const z of [0.061, -0.061]) rivet(g, x, y, z);
      // 아래 쇠 블록 + 양옆 경첩 원통
      chamfAt(g, 0.12, 0.07, 0.1, 0.495, DARK);
      for (const sx of [1, -1]) {
        const hinge = new THREE.CylinderGeometry(0.03, 0.03, 0.09, 8);
        hinge.rotateX(Math.PI / 2);
        add(g, hinge, DARK, sx * 0.075, 0.5);
        rivet(g, sx * 0.075, 0.5, 0.05, 0.014);
        rivet(g, sx * 0.075, 0.5, -0.05, 0.014);
      }
      // 가운데 가시
      const spike = new THREE.ConeGeometry(0.016, 0.15, 4);
      add(g, spike, METAL, 0, 0.6);
      // 집게 두 개: 회전축(피벗)에 매달린 별도 파트. 바깥으로 휘었다가 안쪽으로 갈고리
      const jaw = (sx: number) => {
        const pivot = new THREE.Group();
        pivot.position.set(sx * 0.075, 0.5, 0);
        const P = (x: number, y: number): [number, number] => [sx * x, y];
        plate(pivot, [
          P(-0.025, -0.01), P(0.035, -0.02), P(0.085, 0.06), P(0.095, 0.18), P(0.06, 0.27), P(-0.015, 0.33),
          P(0.01, 0.25), P(0.04, 0.17), P(0.035, 0.09), P(-0.01, 0.04),
        ], 0.055, METAL, 0.01);
        g.add(pivot);
        return pivot;
      };
      return { group: g, jaws: [jaw(1), jaw(-1)] };
    },
  },
};

/** 무기 모양만 만들기 (다른 플레이어 무기 그리기용) */
export function buildWeaponMesh(kind: WeaponKind) {
  return DEFS[kind].build().group;
}

interface Attach {
  part: Part;
  joint: RAPIER.ImpulseJoint;
}

export type Seg = [THREE.Vector3, THREE.Vector3];

const v3 = (v: { x: number; y: number; z: number }) => new THREE.Vector3(v.x, v.y, v.z);
const UP = new THREE.Vector3(0, 1, 0);
/** 창 찌르기 한 번 걸리는 시간 (초) */
const JAB_SEC = 0.2;

export class WeaponSystem {
  kind: WeaponKind = 'cleaver';
  /** 무기를 든 손 (없으면 null) */
  side: Side | null = null;
  private meshes: Record<WeaponKind, { group: THREE.Group; jaws?: [THREE.Object3D, THREE.Object3D] }>;
  private impaled: Attach | null = null;
  private clamped: Attach | null = null;
  /** 마지막 판정 결과 (HUD·테스트용) */
  lastEvent = '';
  /** 최근 판정 기록 (테스트용) */
  events: string[] = [];

  /**
   * 무기 머리 위치 = 어깨 + 오른쪽·u + 위·v + 앞·w (몸 기준, 시점 방향으로 돎).
   * u·v는 손가락이 움직인 만큼 (터치패드처럼 상대 이동), w(깊이)는 자동.
   */
  private u = 0;
  private v = 0;
  private w = 0;
  private finger: { x: number; y: number } | null = null;
  /** 깊이를 맞춘 목표의 좌우 위치 (어깨 기준 오른쪽 거리). 손가락을 뗀 동안 무기가 그쪽으로 천천히 옮겨 감 (조준 보조) */
  private lockU: number | null = null;
  /** 무기가 향한 방향 (부드럽게 돌아감 = 무게감) / 날(모서리)이 향한 방향 */
  private dir = new THREE.Vector3(0, 1, 0);
  private edge = new THREE.Vector3(0, 0, -1);
  private prevSeg: Seg | null = null;
  private prevHead: THREE.Vector3 | null = null;
  /** 무기 머리 속도 (m/s, HUD·테스트용) */
  headSpeed = 0;
  private lastHitAt = new Map<Part, { at: number; strong: boolean }>();
  private clock = 0;
  private lastSwoosh = -1e9;
  /**
   * 판정 직전에 부름: 무기가 이번 단계에 지나간 구간(지난 위치 → 지금 위치)과 무기 머리 속도.
   * 술래 판에서 달리는 생존자 몸에 맞으면 그 자리에서 인형으로 바꿔서, 같은 판정에 바로 맞게 함 (round.ts)
   */
  beforeJudge: (prev: Seg, now: Seg, speed: number) => void = () => {};
  /** 깊이 자동 맞춤에 쓸 인형 말고 다른 목표 위치 (달리는 생존자 몸) */
  extraTargets: () => THREE.Vector3[] = () => [];
  /** 한방 기준 속도 배율 (술래 판 몬스터: 작을수록 쉽게 한방) */
  strongScale = 1;
  private get strongSpeed() {
    return move.strongHitSpeed * this.strongScale;
  }
  /** 무기 머리 속도 벡터 (m/s) */
  private headVel = new THREE.Vector3();
  /** 집게로 문 시간 (초) — 오래 물수록 세게 조임 */
  private clampSec = 0;
  private nextCrunch = 0;
  private depthVel = 0;
  /** 창 찌르기 남은 시간 / 다시 찌르기까지 (초) */
  private jab = 0;
  private jabCool = 0;
  /** 집게: 당긴 양 누적 (m) — 계속 당기면 뜯김 */
  private tearPull = 0;
  private lastTorsoRip = 0;
  /** 창이 꽂힌 깊이: 손잡이에서 이 거리(m) 지점에 몸이 꿰여 있음 */
  private impaleU = 0;
  /** 이번 한 번의 휘두름에서 이미 관절을 잘랐는지 — 한 번에 하나만 자름 (멈추거나 손 떼면 초기화) */
  private strokeCut = false;

  constructor(
    private world: RAPIER.World,
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private player: Player,
    private ragdolls: () => Ragdoll[],
    private fx: Feedback,
  ) {
    this.meshes = {} as typeof this.meshes;
    for (const k of WEAPON_KINDS) {
      const m = DEFS[k].build();
      m.group.visible = false;
      scene.add(m.group);
      this.meshes[k] = m;
    }
  }

  /** 지금 판정 대상인 모든 인형 부위 */
  private allParts(): Part[] {
    return this.ragdolls()
      .filter((r) => r.active)
      .flatMap((r) => Object.values(r.parts))
      .filter((p) => p.body.isEnabled()); // 치워 둔 부위는 판정 안 함
  }

  get def() {
    return DEFS[this.kind];
  }
  get label() {
    return DEFS[this.kind].label;
  }
  get hand(): Hand | null {
    return this.side ? this.player.hands[this.side] : null;
  }
  /** 무기가 향한 방향 (보내기용) */
  get aimDir() {
    return this.dir.clone();
  }
  get impaledPart() {
    return this.impaled?.part ?? null;
  }
  get clampedPart() {
    return this.clamped?.part ?? null;
  }

  /** R: 조작 중인 손에 무기 꺼내기 / 넣기 */
  toggle() {
    if (this.side) {
      this.putAway();
      this.fx.weaponDraw();
      return;
    }
    // 조작 중인 손이 뭔가 쥐고 있으면 반대 손에 꺼냄 (한 손으로 생존자를 쥔 채 다른 손으로 무기)
    let side = this.player.activeSide;
    const otherSide: Side = side === 'right' ? 'left' : 'right';
    if (this.player.hands[side].hold !== 'none' && this.player.hands[otherSide].hold === 'none') {
      side = otherSide;
      this.player.activeSide = side;
    }
    const hand = this.player.hands[side];
    if (hand.mode !== 'touch') hand.enterTouch(this.player.visualHand(side));
    if (!hand.holdWeapon()) {
      this.fx.blocked(); // 이미 뭔가 쥐고 있음
      return;
    }
    this.side = side;
    hand.driven = true; // 손은 이제 무기 조종이 움직임
    // 꺼낸 자세: 몸 앞 바깥쪽, 살짝 위 (머리에 가려지지 않게)
    this.u = (side === 'right' ? 1 : -1) * 0.45;
    this.v = 0.45;
    this.w = move.weaponRestDepth;
    this.dir.copy(this.forwardFlat()).add(UP).normalize();
    this.edge.copy(this.forwardFlat());
    this.prevHead = null;
    this.headVel.set(0, 0, 0);
    this.prevSeg = null;
    this.finger = null;
    this.fx.weaponDraw();
  }

  /** T: 무기 종류 바꾸기 (들고 있으면 들고 있는 무기도 바뀜) */
  cycle() {
    this.dropParts();
    this.kind = WEAPON_KINDS[(WEAPON_KINDS.indexOf(this.kind) + 1) % WEAPON_KINDS.length];
    this.prevSeg = null;
    if (this.side) this.fx.weaponDraw();
  }

  /** 꽂히거나 물린 인형 부위를 모두 놓음 (인형 리셋 때) */
  dropParts() {
    this.unimpale();
    this.unclamp();
  }

  putAway() {
    this.dropParts();
    const h = this.hand;
    if (h && h.hold === 'weapon') h.release();
    if (h) h.driven = false;
    this.side = null;
    this.finger = null;
  }

  private shoulder() {
    return this.player.shoulderWorld(this.side ?? this.player.activeSide, new THREE.Vector3());
  }

  private forwardFlat() {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    f.y = 0;
    return f.lengthSq() > 1e-6 ? f.normalize() : new THREE.Vector3(0, 0, -1);
  }

  /** 몸 기준 축: 오른쪽 / 위 / 앞 */
  private axes() {
    const fwd = this.forwardFlat();
    return { right: new THREE.Vector3(-fwd.z, 0, fwd.x), up: UP.clone(), fwd };
  }

  private head(hand: Hand) {
    return hand.position.addScaledVector(this.dir, this.def.headAt);
  }

  /** 터치 제스처: 무기를 들고 있으면 손가락은 무기 조종 전용 (손 조작은 handController가 양보) */
  onGesture(g: Gesture) {
    if (!this.side) return;
    switch (g.type) {
      case 'press':
        this.finger = { x: g.x, y: g.y };
        this.strokeCut = false;
        break;
      case 'dragStart':
      case 'drag': {
        if (!this.finger) {
          this.finger = { x: g.x, y: g.y };
          break;
        }
        // 손가락이 움직인 만큼 무기 머리를 화면 방향(오른쪽·위)으로 옮김
        const k = move.weaponDragGain;
        this.u += (g.x - this.finger.x) * k;
        this.v -= (g.y - this.finger.y) * k;
        const r = Math.hypot(this.u, this.v);
        if (r > move.weaponRange) {
          this.u *= move.weaponRange / r;
          this.v *= move.weaponRange / r;
        }
        this.finger = { x: g.x, y: g.y };
        break;
      }
      case 'dragEnd':
      case 'tap':
      case 'longPressEnd':
      case 'twoFingerDrag':
        this.finger = null;
        break;
      case 'doubleTap':
        this.finger = null;
        if (this.impaled || this.clamped) {
          this.dropParts();
          this.fx.release();
        }
        break;
    }
  }

  private unclamp() {
    if (!this.clamped) return;
    this.world.removeImpulseJoint(this.clamped.joint, true);
    this.clamped = null;
  }

  private unimpale() {
    if (!this.impaled) return;
    this.world.removeImpulseJoint(this.impaled.joint, true);
    this.impaled = null;
  }

  /** 손 ↔ 부위를 point 위치에서 연결 (손은 회전이 잠겨 있어서 월드 방향 오프셋 그대로 씀) */
  private attach(h: Hand, part: Part, point: THREE.Vector3) {
    const hp = h.position;
    const a1 = point.clone().sub(hp);
    const t = part.body.translation();
    const r = part.body.rotation();
    const a2 = point.clone().sub(v3(t)).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w).invert());
    const j = this.world.createImpulseJoint(
      RAPIER.JointData.spherical({ x: a1.x, y: a1.y, z: a1.z }, { x: a2.x, y: a2.y, z: a2.z }),
      h.body,
      part.body,
      true,
    );
    j.setContactsEnabled(false);
    return j;
  }

  /**
   * 손 ↔ 부위를 무기 축 위(손잡이에서 u m) 지점에서 연결. 무기가 돌면 매 단계 그 지점을 따라 옮김 (keepOnShaft).
   * 부위 쪽은 point (월드) 자리.
   */
  private attachAt(h: Hand, part: Part, point: THREE.Vector3, u: number) {
    const j = this.attach(h, part, point);
    const a1 = this.dir.clone().multiplyScalar(u);
    j.setAnchor1({ x: a1.x, y: a1.y, z: a1.z });
    return j;
  }

  /** 꽂힌/물린 부위가 무기 축을 따라가게: 연결점을 지금 무기 방향으로 옮김 */
  private keepOnShaft() {
    if (this.impaled) {
      const a = this.dir.clone().multiplyScalar(this.impaleU);
      this.impaled.joint.setAnchor1({ x: a.x, y: a.y, z: a.z });
    }
    if (this.clamped) {
      const a = this.dir.clone().multiplyScalar(this.def.headAt + 0.06);
      this.clamped.joint.setAnchor1({ x: a.x, y: a.y, z: a.z });
    }
  }

  /**
   * 깊이 자동: 앞쪽 가까이에 인형이 있으면 무기 깊이를 그 인형 깊이에 맞춰 둠 (화면에서 위아래·좌우로만 휘두르면 맞음).
   * 화면에서 무기와 가장 가까운 부위 기준. 없으면 기본 깊이.
   */
  private depthTarget(sh: THREE.Vector3, head0: THREE.Vector3, fwd: THREE.Vector3) {
    const maxD = move.armReach * this.player.size + this.def.headAt + 0.3;
    let best: number | null = null;
    let bestLat = move.weaponLockRange;
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    this.lockU = null;
    const targets = [
      ...this.allParts()
        .filter((p) => p !== this.impaled?.part && p !== this.clamped?.part)
        .map((p) => v3(p.body.translation())),
      ...this.extraTargets(),
    ];
    for (const c of targets) {
      const d = c.clone().sub(sh);
      const ahead = d.dot(fwd);
      if (ahead < 0.25 || d.length() > maxD) continue;
      // 앞뒤를 뺀 (화면 평면에서의) 거리
      const lat = c.clone().sub(head0);
      lat.addScaledVector(fwd, -lat.dot(fwd));
      if (lat.length() < bestLat) {
        bestLat = lat.length();
        best = ahead + move.weaponPierce;
        this.lockU = d.dot(right);
      }
    }
    return best ?? move.weaponRestDepth;
  }

  /** 물리 한 단계마다. 이 동안 생긴 상처는 이 무기 모양으로 (gore.ts) */
  fixedUpdate(dt: number) {
    const g = gore();
    g?.setWeapon(this.hand ? this.kind : null);
    try {
      this.fixedUpdateInner(dt);
    } finally {
      g?.setWeapon(null);
    }
  }

  /** 무기 머리 목표 → 손 목표, 방향 갱신, 판정 */
  private fixedUpdateInner(dt: number) {
    const h = this.hand;
    if (this.side && (!h || h.hold !== 'weapon')) {
      // 손이 몸으로 돌아갔거나(처음 위치로 등) 무기를 놓침
      this.putAway();
      return;
    }
    if (!h) {
      this.prevSeg = null;
      this.prevHead = null;
      this.headVel.set(0, 0, 0);
      return;
    }
    this.clock += dt * 1000;
    h.driven = true;

    // 1) 무기 머리 목표: 손가락(u, v) + 자동 깊이(w)
    const sh = this.shoulder();
    const { right, up, fwd } = this.axes();
    const head0 = sh.clone().addScaledVector(right, this.u).addScaledVector(up, this.v).addScaledVector(fwd, Math.max(0.3, this.w));
    const wTarget = this.depthTarget(sh, head0, fwd);
    // 좌우 조준 보조: 손가락을 뗀 동안 무기가 앞의 목표 쪽(좌우)으로 옮겨 감 → 위아래로만 휘둘러도 맞음
    if (!this.finger && this.lockU !== null && move.weaponAimAssist > 0) {
      this.u += (this.lockU - this.u) * (1 - Math.exp(-move.weaponAimAssist * dt));
    }
    const dw = wTarget - this.w;
    const stepW = Math.sign(dw) * Math.min(Math.abs(dw), move.weaponDepthSpeed * dt);
    this.w += stepW;
    this.depthVel = stepW / dt; // 자동으로 뻗는 속도 (찌르기 세기에서 뺌)
    // 창 찌르기: 손가락을 휙 움직이면 창이 앞으로 "쿡" 뻗었다 돌아옴 (진짜로 창 방향으로 파고듦)
    this.jabCool -= dt;
    if (this.def.impales && !this.impaled && this.jab <= 0 && this.jabCool <= 0 && this.finger && this.headSpeed >= move.stabMinSpeed) {
      this.jab = JAB_SEC;
      this.jabCool = JAB_SEC + 0.25;
    }
    let jabOff = 0;
    if (this.jab > 0) {
      this.jab = Math.max(0, this.jab - dt);
      jabOff = move.spearJab * Math.sin(Math.PI * (1 - this.jab / JAB_SEC));
    }
    const head = sh.clone().addScaledVector(right, this.u).addScaledVector(up, this.v).addScaledVector(fwd, this.w + jabOff);
    // 바닥 아래로는 안 감
    const floorY = this.player.feetY + 0.08;
    if (head.y < floorY) {
      this.v += floorY - head.y;
      head.y = floorY;
    }
    // 2) 손 목표: 머리가 거기 오도록 손은 어깨 쪽으로 무기 길이만큼
    const toHead = head.clone().sub(sh);
    const dist = toHead.length();
    const handDist = Math.min(move.armReach * this.player.size, Math.max(0.2, dist - this.def.headAt));
    h.setTarget(sh.clone().add(toHead.clone().setLength(handDist)));

    // 3) 무기 방향: 어깨 → 머리 목표 쪽으로 부드럽게 (손가락을 뗐으면 살짝 세워 듦)
    const desired = dist > 0.15 ? toHead.normalize() : fwd.clone();
    if (!this.finger) desired.y += move.weaponTilt * 0.5;
    desired.normalize();
    this.dir.lerp(desired, 1 - Math.exp(-move.weaponTurnRate * dt)).normalize();
    this.updateEdge(h, dt);
    this.keepOnShaft();
    this.abilityUpdate(h, dt);

    // 4) 판정: 지난 단계 → 지금 무기 위치 사이를 훑음
    const seg = this.whole(h);
    if (this.prevSeg) {
      this.beforeJudge(this.prevSeg, seg, this.headSpeed);
      this.judge(this.prevSeg, seg, dt);
    }
    this.prevSeg = seg;
  }

  /**
   * 몬스터 능력 (8단계):
   * - 창: 꽂은 채로 무기를 움직이면 그대로 들려 다님. 꽂은 채 벽에 세게 대면 벽에 박아 고정.
   * - 집게: 문 동안 피해가 점점 세짐(으스러뜨림). 문 채 세게 당기면 그 부위를 뜯어냄.
   */
  private abilityUpdate(h: Hand, dt: number) {
    // 창: 벽에 박기
    if (this.impaled && this.headSpeed >= move.spearPinSpeed) {
      const from = h.position.addScaledVector(this.dir, Math.max(0.2, this.def.length - 0.45));
      const ray = new RAPIER.Ray(from, this.dir);
      const hit = this.world.castRay(ray, 0.5, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
      if (hit) {
        const at = from.clone().addScaledVector(this.dir, Math.max(0, hit.timeOfImpact - 0.06));
        const part = this.impaled.part;
        this.unimpale();
        abilities()?.pin(part, at);
        this.markHit(part, `창: ${part.name} 벽에 박음`, true);
      }
    }
    // 집게: 조이기 + 뜯어내기
    if (this.clamped) {
      const p = this.clamped.part;
      this.clampSec += dt;
      const mul = Math.min(move.clawRampMax, 1 + this.clampSec * move.clawRamp);
      p.owner.damage(p, move.clawDamage * mul * dt);
      if (this.clampSec >= this.nextCrunch) {
        this.nextCrunch = this.clampSec + Math.max(0.18, 0.7 / mul);
        const t = p.body.translation();
        this.fx.squish(new THREE.Vector3(t.x, t.y, t.z), 0.3 + 0.15 * mul);
        p.flashUntil = performance.now() + 60;
      }
      if (this.clamped && p.attached && p.name !== 'torso' && !p.destroyed) {
        const away = this.head(h).sub(p.owner.jointPoint(p));
        // 몸 전체를 끌고 가는 건 빼고, 몸통에서 멀어지는 속도만 셈
        const tv = p.owner.parts.torso.body.linvel();
        const rel = this.headVel.clone().sub(new THREE.Vector3(tv.x, tv.y, tv.z));
        const pull = away.lengthSq() > 1e-6 ? rel.dot(away.normalize()) : 0;
        // 세게 홱 당기거나, 계속 당겨서 당긴 양이 쌓이면 뜯김
        this.tearPull = Math.max(0, this.tearPull + (pull > 0.4 ? pull * dt : -dt * 0.2));
        if (pull >= move.clawTearSpeed || this.tearPull >= move.clawTearPull) {
          const jp = p.owner.jointPoint(p);
          p.owner.detach(p, 'pull');
          this.fx.snap(jp);
          this.feel(p, jp, true, 1);
          this.markHit(p, `집게: ${p.name} 뜯어냄`, true);
        }
      } else if (this.clamped && p.name === 'torso' && !p.destroyed && this.clock - this.lastTorsoRip > 450) {
        // 몸통을 물고 당기면 살점을 한 움큼씩 뜯어냄 (큰 피해)
        const tv = p.body.linvel();
        const rel = this.headVel.clone().sub(new THREE.Vector3(tv.x, tv.y, tv.z));
        if (rel.length() >= move.clawTearSpeed) {
          this.lastTorsoRip = this.clock;
          const at = this.head(h);
          p.owner.damage(p, p.owner.maxHp('torso') * 0.35);
          this.feel(p, at, true, 1.2);
          this.fx.snap(at);
          this.markHit(p, '집게: 몸통 살점 뜯음', true);
        }
      }
    }
  }

  /** 날 방향: 무기 머리가 움직이는 쪽 (휘두르는 쪽으로 날이 섬) */
  private updateEdge(h: Hand, dt: number) {
    const head = this.head(h);
    if (this.prevHead) {
      const v = head.clone().sub(this.prevHead).divideScalar(dt);
      this.headVel.copy(v);
      this.headSpeed = v.length();
      v.addScaledVector(this.dir, -v.dot(this.dir));
      if (v.length() > 1.5) this.edge.lerp(v.normalize(), 1 - Math.exp(-25 * dt));
    }
    this.prevHead = head;
    this.edge.addScaledVector(this.dir, -this.edge.dot(this.dir));
    if (this.edge.lengthSq() < 1e-4) {
      const f = this.forwardFlat();
      this.edge.copy(f).addScaledVector(this.dir, -f.dot(this.dir));
    }
    if (this.edge.lengthSq() < 1e-4) this.edge.set(1, 0, 0);
    this.edge.normalize();
  }

  /** 손잡이 조금 위(grip) → 무기 끝 */
  private whole(h: Hand): Seg {
    const p = h.position;
    return [p.clone().addScaledVector(this.dir, this.grip), p.clone().addScaledVector(this.dir, this.def.length)];
  }

  private get grip() {
    return Math.min(0.15, this.def.length * 0.3);
  }

  /** 방금 맞은 부위는 잠깐 안 맞음. 단, 약하게 스친 직후의 강타는 들어감 (휘두르기 시작에 살짝 닿는 경우) */
  private canHit(p: Part) {
    if (p === this.impaled?.part || p === this.clamped?.part) return false;
    const last = this.lastHitAt.get(p);
    return !last || !last.strong || this.clock - last.at >= move.hitCooldownMs;
  }

  private cooling(p: Part) {
    const last = this.lastHitAt.get(p);
    return !!last && this.clock - last.at < move.hitCooldownMs;
  }

  private markHit(p: Part, what: string, strong = false) {
    this.lastHitAt.set(p, { at: this.clock, strong });
    this.lastEvent = what;
    this.events.push(what);
  }

  /** 무기 한 번의 타격. strength = 맞은 곳 속도 / 강타 속도. 1 이상이면 한방 (부위 파손, 머리·몸통이면 즉사) */
  private strike(p: Part, strength: number, base: number, what: string, at: THREE.Vector3) {
    const strong = strength >= 1;
    if (!strong && this.cooling(p)) return; // 약한 타격은 잠깐 간격을 둠
    const dmg = strong ? p.owner.maxHp(p.name) * 2 : base * strength;
    p.owner.damage(p, dmg);
    this.feel(p, at, strong, strength);
    this.markHit(p, `${what}: ${p.name} ${strong ? '한방' : Math.round(dmg)}`, strong);
  }

  /** 타격감: 흔들림·소리·부위 번쩍 */
  private feel(p: Part, at: THREE.Vector3, strong: boolean, strength: number) {
    this.fx.strike(at, strong, Math.min(1, strength));
    p.flashUntil = performance.now() + (strong ? 180 : 90);
    gore()?.spray(p, at, strength, strong);
  }

  /**
   * 정해진 동작 없음: 무기가 실제로 어떻게 움직여서 어디에 닿았는지로 판정.
   * - 식칼: 날이 세게 지나가면 가장 가까운 관절 절단 (한 번 휘두를 때 하나)
   * - 창: 끝이 앞으로 파고들며 닿으면 꽂힘
   * - 망치: 머리로 맞히면 큰 피해
   * - 집게: 머리로 맞히면 물고 조여 부숨
   * - 그 밖에 닿은 부분은 속도에 비례한 타격
   */
  private judge(prev: Seg, now: Seg, dt: number) {
    const def = this.def;
    const parts = this.allParts();
    const len = def.length;
    const grip = this.grip;
    // 무기의 손잡이 기준 거리 u(m) 지점: 지난 위치 / 지금 위치
    const at = (seg: Seg, u: number) => seg[0].clone().lerp(seg[1], Math.max(0, Math.min(1, (u - grip) / Math.max(1e-6, len - grip))));
    // 휘두르는 세기 = 화면 방향(위아래·좌우) 속도만. 자동으로 앞뒤로 뻗는 움직임은 세기에 안 넣음
    const fwd = this.forwardFlat();
    const speedAt = (u: number) => {
      const d = at(now, u).sub(at(prev, u));
      d.addScaledVector(fwd, -d.dot(fwd));
      return d.length() / dt;
    };
    // [a0, a1] 구간을 지난 위치 → 지금 위치까지 촘촘히 훑는 점 (시간 순, 같은 순간엔 끝부터)
    const sweep = (a0: number, a1: number) => {
      const pts: { q: THREE.Vector3; u: number }[] = [];
      for (let i = 0; i <= 3; i++) {
        for (let j = 5; j >= 0; j--) {
          const u = a0 + ((a1 - a0) * j) / 5;
          pts.push({ q: at(prev, u).lerp(at(now, u), i / 3), u });
        }
      }
      return pts;
    };
    const touching = (a0: number, a1: number) => {
      const out: { p: Part; q: THREE.Vector3; u: number }[] = [];
      const pts = sweep(a0, a1);
      for (const p of parts) {
        if (!this.canHit(p)) continue;
        const hit = pts.find((x) => p.owner.containsPoint(p, x.q, 0.03));
        if (hit) out.push({ p, ...hit });
      }
      return out;
    };

    const fastest = Math.max(speedAt(len), speedAt(def.headAt));
    // 휘두르는 바람 소리
    if (fastest > this.strongSpeed * 0.5 && this.clock - this.lastSwoosh > 300) {
      this.lastSwoosh = this.clock;
      this.fx.swoosh(Math.min(1, fastest / this.strongSpeed));
    }
    // 1) 창: 끝이 "창 방향으로" 빠르게 파고들어야 꽂힘 (옆으로 휘두르면 그냥 때림).
    //    자동으로 앞으로 뻗는 움직임은 뺌.
    const tipV = now[1].clone().sub(prev[1]).divideScalar(dt);
    const thrust = tipV.dot(this.dir) - this.depthVel * fwd.dot(this.dir);
    if (def.impales && !this.impaled && thrust >= move.stabMinSpeed) {
      const t = touching(len - 0.32, len)[0];
      if (t) {
        const strength = Math.max(thrust, speedAt(len)) / this.strongSpeed;
        const strong = strength >= 1;
        t.p.owner.damage(t.p, strong ? t.p.owner.maxHp(t.p.name) * 2 : move.stabDamage);
        this.fx.stab(t.q);
        // 몸을 창대에 꿰기: 들어간 자리에서 몸 안쪽으로 조금 더 들어간 점이 창끝 조금 뒤에 걸림 → 창끝이 몸을 뚫고 나옴
        const inner = t.q.clone().addScaledVector(this.dir, 0.12);
        this.impaleU = len - 0.2;
        this.impaled = { part: t.p, joint: this.attachAt(this.hand!, t.p, inner, this.impaleU) };
        this.feel(t.p, t.q, strong, strength);
        this.markHit(t.p, `찌르기: ${t.p.name} 꽂힘${strong ? ' 한방' : ''}`, true);
        return;
      }
    }
    // 멈추다시피 하면 다음 휘두름으로 침 (관절 절단 다시 가능)
    if (fastest < move.slashMinSpeed * 0.5) this.strokeCut = false;
    if (fastest < move.slashMinSpeed) return; // 살살 움직이면 아무 일 없음

    // 2) 식칼: 날이 세게 지나가면 자름 (한 번 휘두를 때 하나)
    //    - 날이 관절 바로 근처를 지나가면 관절에서 깔끔하게 절단
    //    - 아니면 날이 지나간 면(궤적)을 따라 그 부위를 두 조각으로 자름 (사용자 요청 2026-12-18)
    if (def.cuts && !this.strokeCut) {
      const strength = speedAt(len) / this.strongSpeed;
      if (strength >= move.cutStrength) {
        const hits = touching(def.bladeFrom, len);
        const hit = hits[0];
        let best: Part | null = null;
        let bestD = hit ? move.sliceJointSnap : move.slashRadius;
        const blade = sweep(def.bladeFrom, len);
        for (const p of parts) {
          if (!p.attached || p.name === 'torso' || !this.canHit(p)) continue;
          if (hit && p.owner !== hit.p.owner) continue;
          const jp = p.owner.jointPoint(p);
          for (const x of blade) {
            const d = x.q.distanceTo(jp);
            if (d < bestD) {
              bestD = d;
              best = p;
            }
          }
        }
        if (best) {
          this.strokeCut = true;
          const jp = best.owner.jointPoint(best);
          best.owner.detach(best, 'cut');
          this.feel(best, jp, true, strength);
          this.markHit(best, `베기: ${best.name} 관절 절단`, true);
          return;
        }
        if (hit) {
          // 칼이 지나간 면: 날 방향(손잡이→끝)과 휘두른 방향을 둘 다 품는 평면
          const bladeDir = now[1].clone().sub(now[0]).normalize();
          const swing = at(now, hit.u).sub(at(prev, hit.u));
          swing.addScaledVector(bladeDir, -swing.dot(bladeDir));
          const n = new THREE.Vector3().crossVectors(bladeDir, swing);
          if (n.lengthSq() > 1e-8) {
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), hit.q);
            const swingV = swing.clone().divideScalar(dt);
            if (hit.p.owner.slice(hit.p, plane, swingV)) {
              this.strokeCut = true;
              this.feel(hit.p, hit.q, true, strength);
              this.markHit(hit.p, `베기: ${hit.p.name} 궤적대로 자름`, true);
              return;
            }
          }
        }
      }
    }

    // 3) 집게: 머리로 맞히면 물기
    if (def.clamps && !this.clamped) {
      const t = touching(def.bladeFrom, len)[0];
      if (t) {
        const strength = speedAt(t.u) / this.strongSpeed;
        if (strength >= move.clawBiteStrength) {
          this.strike(t.p, strength, move.clawDamage * 0.3, '집게', t.q);
          if (!t.p.destroyed) {
            this.clamped = { part: t.p, joint: this.attachAt(this.hand!, t.p, t.q, def.headAt + 0.06) };
            this.clampSec = 0;
            this.tearPull = 0;
            this.nextCrunch = 0.3;
            this.fx.grab();
            this.lastEvent = `집게: ${t.p.name} 물음`;
          }
          return;
        }
      }
    }

    // 4) 그 밖: 닿은 곳마다 속도에 비례한 타격 (망치 머리는 분쇄 피해)
    for (const t of touching(grip, len)) {
      const strength = speedAt(t.u) / this.strongSpeed;
      const onHead = Math.abs(t.u - def.headAt) <= 0.15 || t.u >= def.bladeFrom;
      const base = onHead ? Math.max(move.bluntDamage, move.crushDamage * def.crushMul) : move.bluntDamage;
      const what = def.cuts ? '베기' : def.crushMul >= 1 && onHead ? '분쇄' : '타격';
      this.strike(t.p, strength * (onHead ? 1 : 0.6), base, what, t.q);
      if (def.crushMul >= 1 && onHead) {
        // 망치: 맞은 부위를 휘두른 쪽으로 세게 날림
        const pv = t.p.body.linvel();
        const push = now[1].clone().sub(prev[1]).divideScalar(dt).multiplyScalar(0.5);
        t.p.body.setLinvel({ x: pv.x + push.x, y: pv.y + push.y, z: pv.z + push.z }, true);
      }
    }
  }

  /** 화면: 무기 모양을 손에 붙이고 무기 방향으로 향하게 (날은 휘두르는 쪽) */
  render() {
    for (const k of WEAPON_KINDS) this.meshes[k].group.visible = false;
    const h = this.hand;
    if (!h) return;
    const m = this.meshes[this.kind];
    m.group.visible = true;
    m.group.position.copy(h.position);
    // 기준: +Y = 무기 끝, -X = 날(모서리)
    const y = this.dir;
    const x = this.edge.clone().negate();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    x.crossVectors(y, z).normalize();
    m.group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    if (m.jaws) {
      const open = this.clamped ? 0.05 : 0.45;
      m.jaws[0].rotation.z = -open;
      m.jaws[1].rotation.z = open;
    }
  }
}
