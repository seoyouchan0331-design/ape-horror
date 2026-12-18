import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import type { Hand } from './hand';
import type { Prop } from './props';
import { gore } from './gore';
import { abilities } from './abilities';

/**
 * 부위 분리 인형 (기획서 6.1~6.2, 개발 3단계).
 * - 6부위(머리/몸통/양팔/양다리)가 각각 강체이고, 몸통에 구 관절로 연결됨.
 * - 관절 분리: 두 손으로 서로 다른 부위를 잡고 벌리는 힘이 한계를 일정 시간 넘거나,
 *   세게 휘둘러서 관절이 크게 벌어지면 분리.
 * - 충격 내구도: 벽·바닥에 부딪힌 충격과 쥐어짜기 압력이 누적되어 0이 되면 파손.
 * - 머리·몸통이 분리/파손되면 사망. 팔·다리는 잃어도 생존.
 * 판정(이 파일)과 연출(소리·먼지·모양)은 분리: 연출은 events로 알려주기만 함 (기획서 6.6).
 */

export type PartName = 'head' | 'torso' | 'armL' | 'armR' | 'legL' | 'legR';
export const PART_NAMES: PartName[] = ['head', 'torso', 'armL', 'armR', 'legL', 'legR'];
export const PART_LABEL: Record<PartName, string> = {
  head: '머리',
  torso: '몸통',
  armL: '왼팔',
  armR: '오른팔',
  legL: '왼다리',
  legR: '오른다리',
};

/** 부위 모양 (m). 기준 이미지 ape.png: 큰 머리, 긴 팔, 짧은 다리 */
interface PartShape {
  size: [number, number, number];
  /** 몸통 중심 기준 부위 중심 위치 (서 있는 자세) */
  offset: [number, number, number];
  /** 몸통 쪽 관절 위치 (몸통 중심 기준). 몸통은 없음 */
  joint?: [number, number, number];
  massShare: number;
  color: number;
  kind: 'head' | 'torso' | 'limb';
}
const SHAPES: Record<PartName, PartShape> = {
  torso: { size: [0.5, 0.55, 0.36], offset: [0, 0, 0], massShare: 0.4, color: 0x5e3a2e, kind: 'torso' },
  head: { size: [0.42, 0.38, 0.38], offset: [0, 0.48, 0.02], joint: [0, 0.28, 0], massShare: 0.13, color: 0x5e3a2e, kind: 'head' },
  armL: { size: [0.17, 0.72, 0.17], offset: [0.35, -0.16, 0], joint: [0.33, 0.2, 0], massShare: 0.12, color: 0x7a4a38, kind: 'limb' },
  armR: { size: [0.17, 0.72, 0.17], offset: [-0.35, -0.16, 0], joint: [-0.33, 0.2, 0], massShare: 0.12, color: 0x7a4a38, kind: 'limb' },
  legL: { size: [0.19, 0.32, 0.2], offset: [0.13, -0.43, 0], joint: [0.13, -0.27, 0], massShare: 0.115, color: 0x5e3a2e, kind: 'limb' },
  legR: { size: [0.19, 0.32, 0.2], offset: [-0.13, -0.43, 0], joint: [-0.13, -0.27, 0], massShare: 0.115, color: 0x5e3a2e, kind: 'limb' },
};
const SKIN = 0xd4a27c;
const BROKEN = 0x3b3633;

export interface Part {
  /** 이 부위가 속한 인형 (여러 인형이 있을 때 무기 판정용) */
  owner: Ragdoll;
  name: PartName;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  hp: number;
  attached: boolean;
  destroyed: boolean;
  joint: RAPIER.ImpulseJoint | null;
  /** 관절이 한계를 넘은 채 버틴 시간 (ms) */
  overMs: number;
  /** 지금 관절에 걸린 벌리는 힘 (N) — HUD 표시용 */
  tension: number;
  /** 물리 단계 직전 속도 — 충돌로 속도가 확 바뀐 양을 재는 데 씀 */
  prevVel: THREE.Vector3;
  /** 이번 단계에 이미 충격 피해를 받았는지 (한 충돌에 접촉점이 여러 개여도 한 번만) */
  hitStep: number;
  /** 이 시각(performance.now)까지 하얗게 번쩍임 (타격 표시) */
  flashUntil: number;
  /** 망치로 산산조각남: 부위가 사라지고 조각만 남음 */
  pulverized: boolean;
}

export interface RagdollEvents {
  detach(part: Part, at: THREE.Vector3): void;
  destroy(part: Part, at: THREE.Vector3): void;
  hit(part: Part, at: THREE.Vector3, strength: number): void;
  death(reason: string): void;
}

const v3 = (v: { x: number; y: number; z: number }) => new THREE.Vector3(v.x, v.y, v.z);

export class Ragdoll {
  readonly parts: Record<PartName, Part>;
  dead = false;
  deathReason = '';
  /** 꺼져 있으면 물리·화면에서 빠짐 (생존자가 잡히기 전에는 꺼 둠) */
  active = true;
  /** 다시 일어난 생존자: 붙은 부위를 치워 둔 상태 (stow) */
  stowed = false;
  /** 관절 분리 한계 배율 (술래 판: 몬스터가 쉽게 뜯음) */
  breakScale = 1;
  private home: THREE.Vector3;
  private byCollider = new Map<number, Part>();
  /** 리셋 후 지난 시간 (ms) */
  private sinceReset = 0;
  private stepNo = 0;

  constructor(
    private world: RAPIER.World,
    scene: THREE.Scene,
    home: THREE.Vector3,
    private events: RagdollEvents,
  ) {
    this.home = home.clone();
    const parts = {} as Record<PartName, Part>;
    for (const name of PART_NAMES) {
      const s = SHAPES[name];
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setLinearDamping(0.05).setAngularDamping(0.6),
      );
      const collider = world.createCollider(
        RAPIER.ColliderDesc.cuboid(s.size[0] / 2, s.size[1] / 2, s.size[2] / 2)
          .setFriction(0.8)
          .setRestitution(0.05)
          .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS),
        body,
      );
      const mat = new THREE.MeshStandardMaterial({ color: s.color, roughness: 0.85, flatShading: true });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...s.size), mat);
      this.decorate(name, mesh);
      scene.add(mesh);
      parts[name] = { owner: this, name, body, collider, mesh, mat, hp: 1, attached: false, destroyed: false, joint: null, overMs: 0, tension: 0, prevVel: new THREE.Vector3(), hitStep: -1, flashUntil: 0, pulverized: false };
      this.byCollider.set(collider.handle, parts[name]);
    }
    this.parts = parts;
    this.reset();
  }

  /** 얼굴·배·손발 같은 단색 장식 (기준 이미지의 살구색 부분) */
  private decorate(name: PartName, mesh: THREE.Mesh) {
    const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.9, flatShading: true });
    const dark = new THREE.MeshBasicMaterial({ color: 0x111111 });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      mesh.add(m);
    };
    const s = SHAPES[name].size;
    if (name === 'head') {
      add(new THREE.BoxGeometry(0.3, 0.2, 0.06), skin, 0, -0.02, s[2] / 2); // 얼굴
      add(new THREE.BoxGeometry(0.2, 0.1, 0.08), skin, 0, -0.11, s[2] / 2 + 0.03); // 주둥이
      add(new THREE.BoxGeometry(0.04, 0.07, 0.02), dark, -0.07, 0.02, s[2] / 2 + 0.035); // 눈
      add(new THREE.BoxGeometry(0.04, 0.07, 0.02), dark, 0.07, 0.02, s[2] / 2 + 0.035);
      add(new THREE.BoxGeometry(0.06, 0.12, 0.1), skin, -s[0] / 2 - 0.03, 0, 0); // 귀
      add(new THREE.BoxGeometry(0.06, 0.12, 0.1), skin, s[0] / 2 + 0.03, 0, 0);
    } else if (name === 'torso') {
      add(new THREE.BoxGeometry(0.32, 0.36, 0.04), skin, 0, -0.03, s[2] / 2); // 배
    } else if (name.startsWith('arm')) {
      add(new THREE.BoxGeometry(s[0] + 0.04, 0.16, s[2] + 0.04), skin, 0, -s[1] / 2 + 0.06, 0); // 손
    } else {
      add(new THREE.BoxGeometry(s[0] + 0.02, 0.06, s[2] + 0.08), skin, 0, -s[1] / 2 + 0.03, 0.03); // 발
    }
  }

  /** 부위 반 크기 (m) — 무기 판정용 */
  halfSize(name: PartName) {
    const s = SHAPES[name].size;
    return new THREE.Vector3(s[0] / 2, s[1] / 2, s[2] / 2);
  }

  /** 월드 점이 부위 상자 안(여유 margin 포함)에 있는지 */
  containsPoint(p: Part, point: THREE.Vector3, margin = 0) {
    const t = p.body.translation();
    const r = p.body.rotation();
    const local = point.clone().sub(v3(t)).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w).invert());
    const h = this.halfSize(p.name);
    return Math.abs(local.x) <= h.x + margin && Math.abs(local.y) <= h.y + margin && Math.abs(local.z) <= h.z + margin;
  }

  /** 인형 켜기/끄기. 켤 때 at 위치에 서 있는 자세로 새로 만들고 vel 속도를 줌 */
  setActive(on: boolean, at?: THREE.Vector3, vel?: { x: number; y: number; z: number }) {
    this.active = on;
    for (const name of PART_NAMES) {
      const p = this.parts[name];
      p.body.setEnabled(on);
      p.mesh.visible = on;
    }
    if (!on) return;
    this.reset(at ?? this.home);
    if (vel) for (const name of PART_NAMES) this.parts[name].body.setLinvel(vel, true);
  }

  torsoPos() {
    return v3(this.parts.torso.body.translation());
  }

  maxHp(name: PartName) {
    const k = SHAPES[name].kind;
    return k === 'head' ? move.hpHead : k === 'torso' ? move.hpTorso : move.hpLimb;
  }

  /** 처음 상태로: 모든 부위 붙이고 내구도 채우고 서 있는 자세로 */
  reset(at = this.home) {
    gore()?.clearDoll(this);
    abilities()?.unpinDoll(this);
    for (const name of PART_NAMES) {
      const p = this.parts[name];
      const s = SHAPES[name];
      p.body.setEnabled(this.active);
      p.mesh.visible = this.active;
      if (p.joint) this.world.removeImpulseJoint(p.joint, true);
      p.joint = null;
      p.body.setTranslation({ x: at.x + s.offset[0], y: at.y + s.offset[1], z: at.z + s.offset[2] }, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      p.collider.setMass(Math.max(0.1, move.dummyMass * s.massShare));
      // 충격 이벤트는 피해가 날 만한 세기부터만 받음 (쓸데없는 이벤트 줄이기)
      p.collider.setContactForceEventThreshold(Math.max(1, move.impactMinSpeed * p.collider.mass() * 60 * 0.5));
      p.hp = this.maxHp(name);
      p.destroyed = false;
      p.pulverized = false;
      p.attached = true;
      p.overMs = 0;
      p.tension = 0;
      p.mesh.scale.setScalar(1);
      p.mat.color.setHex(s.color);
    }
    for (const name of PART_NAMES) this.makeJoint(this.parts[name]);
    this.dead = false;
    this.deathReason = '';
    this.sinceReset = 0;
    this.stowed = false;
  }

  /** 부위를 몸통에 관절로 붙임 (몸통·이미 붙은 관절은 건너뜀) */
  private makeJoint(p: Part) {
    const s = SHAPES[p.name];
    if (!s.joint || p.joint) return;
    const a1 = { x: s.joint[0], y: s.joint[1], z: s.joint[2] };
    const a2 = { x: s.joint[0] - s.offset[0], y: s.joint[1] - s.offset[1], z: s.joint[2] - s.offset[2] };
    const j = this.world.createImpulseJoint(RAPIER.JointData.spherical(a1, a2), this.parts.torso.body, p.body, true);
    j.setContactsEnabled(false);
    p.joint = j;
  }

  /**
   * 술래 판: 놓아준 생존자가 다시 일어날 때 — 아직 붙어 있는 부위만 치움 (유인원 몸이 대신함).
   * 떨어진 부위(잃은 팔·다리)는 맵에 그대로 남음.
   */
  stow() {
    abilities()?.unpinDoll(this);
    for (const name of PART_NAMES) {
      const p = this.parts[name];
      if (!p.attached) continue;
      if (p.joint) this.world.removeImpulseJoint(p.joint, true);
      p.joint = null;
      p.overMs = 0;
      p.tension = 0;
      p.body.setEnabled(false);
      p.mesh.visible = false;
    }
    this.stowed = true;
  }

  /** stow()로 치운 인형을 at 위치에 서 있는 자세로 다시 꺼냄 (잃은 부위·내구도는 그대로) */
  restand(at: THREE.Vector3, vel?: { x: number; y: number; z: number }) {
    abilities()?.unpinDoll(this);
    for (const name of PART_NAMES) {
      const p = this.parts[name];
      if (!p.attached) continue;
      const s = SHAPES[name];
      p.body.setEnabled(true);
      p.mesh.visible = true;
      p.body.setTranslation({ x: at.x + s.offset[0], y: at.y + s.offset[1], z: at.z + s.offset[2] }, true);
      p.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      p.body.setLinvel(vel ?? { x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
    for (const name of PART_NAMES) if (this.parts[name].attached) this.makeJoint(this.parts[name]);
    this.sinceReset = 0;
    this.stowed = false;
  }

  partOf(body: RAPIER.RigidBody | null | undefined): Part | null {
    if (!body) return null;
    for (const name of PART_NAMES) if (this.parts[name].body.handle === body.handle) return this.parts[name];
    return null;
  }

  /** 이 부위와 함께 움직이는 몸들: 붙어 있는 부위면 붙어 있는 전체, 떨어진 부위면 자기만 */
  connectedBodies(body: RAPIER.RigidBody): RAPIER.RigidBody[] {
    const p = this.partOf(body);
    if (!p) return [];
    if (!p.attached) return [p.body];
    return PART_NAMES.filter((n) => this.parts[n].attached).map((n) => this.parts[n].body);
  }

  partOfCollider(handle: number) {
    return this.byCollider.get(handle) ?? null;
  }

  /** 손 조준 보조·강조용: 물건(Prop)과 같은 모양으로 */
  asProps(): Prop[] {
    return PART_NAMES.map((n) => ({ body: this.parts[n].body, mesh: this.parts[n].mesh, home: this.home.clone() }));
  }

  /** 관절 자리 (부위 기준 좌표 / 몸통 기준 좌표) — 절단면 위치용 */
  jointLocal(p: Part) {
    const s = SHAPES[p.name];
    const j = new THREE.Vector3(...(s.joint ?? [0, 0, 0]));
    return { part: j.clone().sub(new THREE.Vector3(...s.offset)), torso: j };
  }

  /** 그 부위가 몸통에 붙는 관절의 지금 위치 (월드) */
  jointPoint(p: Part) {
    const s = SHAPES[p.name];
    const t = this.parts.torso.body.translation();
    const r = this.parts.torso.body.rotation();
    return new THREE.Vector3(...s.joint!).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)).add(v3(t));
  }

  private childAnchorWorld(p: Part) {
    const s = SHAPES[p.name];
    const t = p.body.translation();
    const r = p.body.rotation();
    const local = new THREE.Vector3(s.joint![0] - s.offset[0], s.joint![1] - s.offset[1], s.joint![2] - s.offset[2]);
    return local.applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)).add(v3(t));
  }

  private breakLimit(p: Part) {
    const k = SHAPES[p.name].kind;
    return k === 'head' ? move.jointBreakHead : p.name.startsWith('arm') ? move.jointBreakArm : move.jointBreakLeg;
  }

  detach(p: Part, why: 'pull' | 'stretch' | 'destroyed' | 'cut') {
    if (!p.attached || p.name === 'torso') return;
    if (p.joint) this.world.removeImpulseJoint(p.joint, true);
    p.joint = null;
    p.attached = false;
    p.tension = 0;
    const at = v3(p.body.translation());
    if (why !== 'destroyed') this.events.detach(p, at);
    gore()?.sever(p);
    if (p.name === 'head') this.die('머리가 떨어짐');
  }

  damage(p: Part, amount: number) {
    if (p.destroyed || amount <= 0) return;
    gore()?.damaged(p, amount / Math.max(1, this.maxHp(p.name)));
    p.hp = Math.max(0, p.hp - amount);
    if (p.hp > 0) return;
    p.destroyed = true;
    const at = v3(p.body.translation());
    this.events.destroy(p, at);
    if (p.name === 'head') this.die('머리 파손');
    else if (p.name === 'torso') this.die('몸통 파손');
    gore()?.destroyed(p);
    if (p.name !== 'torso') this.detach(p, 'destroyed'); // 부서진 머리·팔·다리는 떨어져 나감
  }

  /** 산산조각 (망치 강타): 부위를 없애고 (조각은 gore.ts가 뿌림), 몸통이면 나머지 부위도 다 떨어짐 */
  pulverize(p: Part) {
    if (p.pulverized) return;
    p.pulverized = true;
    p.mesh.visible = false;
    p.body.setEnabled(false);
    if (p.name === 'torso') for (const n of PART_NAMES) if (n !== 'torso' && this.parts[n].attached) this.detach(this.parts[n], 'cut');
  }

  private die(reason: string) {
    if (this.dead) return;
    this.dead = true;
    this.deathReason = reason;
    gore()?.death(this);
    this.events.death(reason);
  }

  /** 물리 한 단계마다: 손이 당기는 힘으로 관절 판정, 쥐어짜기 피해 */
  fixedUpdate(dt: number, hands: Hand[]) {
    if (!this.active) return;
    this.sinceReset += dt * 1000;
    this.stepNo++;
    for (const name of PART_NAMES) this.parts[name].prevVel.copy(v3(this.parts[name].body.linvel()));
    // 부위별로 손이 당기는 힘 합
    const pull = new Map<PartName, THREE.Vector3>();
    for (const h of hands) {
      if (h.hold !== 'object') continue;
      const p = this.partOf(h.heldBody);
      if (!p) continue;
      const f = pull.get(p.name) ?? new THREE.Vector3();
      pull.set(p.name, f.add(h.lastForce));
      // 쥐어짜기: 압력(0~1)에 비례해 내구도 감소
      if (h.squeeze > 0) this.damage(p, move.squeezeDamage * h.squeeze * h.strength * dt);
    }

    for (const name of PART_NAMES) {
      const p = this.parts[name];
      if (!p.attached || !p.joint) continue;

      // 1) 세게 휘둘러서 관절이 크게 벌어짐 → 즉시 분리
      const gap = this.jointPoint(p).distanceTo(this.childAnchorWorld(p));
      if (gap > move.jointBreakStretch) {
        this.detach(p, 'stretch');
        continue;
      }

      // 2) 벌리는 힘: 이 부위를 바깥으로 당기는 힘과, 나머지 몸을 반대로 당기는 힘 중 작은 쪽
      //    (한 손으로만 당기면 몸 전체가 딸려 오므로 안 뜯김 — 양손으로 벌려야 함)
      const u = v3(p.body.translation()).sub(this.jointPoint(p));
      if (u.lengthSq() < 1e-8) continue;
      u.normalize();
      const fChild = pull.get(name)?.dot(u) ?? 0;
      let fRest = 0;
      for (const other of PART_NAMES) {
        if (other === name || !this.parts[other].attached) continue;
        const f = pull.get(other);
        if (f) fRest += -f.dot(u);
      }
      p.tension = Math.max(0, Math.min(fChild, fRest));
      if (p.tension > this.breakLimit(p) * this.breakScale) p.overMs += dt * 1000;
      else p.overMs = Math.max(0, p.overMs - dt * 2000);
      if (p.overMs >= move.jointBreakHoldMs) this.detach(p, 'pull');
    }
  }

  /** 벽·바닥 충돌 충격 (Rapier 접촉 힘 이벤트) */
  onContactForce(p: Part) {
    if (!this.active) return;
    if (p.hitStep === this.stepNo || this.sinceReset < move.dummyGraceMs) return;
    // 충격 세기 = 이번 단계에 부위 속도가 확 바뀐 양 (m/s).
    // 접촉 힘 자체는 바닥에 눌리거나 끌려갈 때도 크게 나오므로 쓰지 않음 → 끌고 다니는 정도론 안 다침
    const dv = v3(p.body.linvel()).distanceTo(p.prevVel);
    const over = dv - move.impactMinSpeed;
    if (over <= 0) return;
    p.hitStep = this.stepNo;
    const dmg = over * move.impactDamage;
    this.events.hit(p, v3(p.body.translation()), Math.min(1, dmg / 40));
    this.damage(p, dmg);
  }

  /** 화면: 물리 위치를 메시에 복사, 내구도에 따라 색이 어두워지고, 파손되면 찌그러짐 */
  render(hands: Hand[]) {
    if (!this.active) return;
    for (const name of PART_NAMES) {
      const p = this.parts[name];
      const t = p.body.translation();
      const r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      const hp01 = p.hp / Math.max(1, this.maxHp(name));
      p.mat.color.setHex(SHAPES[name].color).lerp(new THREE.Color(BROKEN), (1 - hp01) * 0.7);
      if (performance.now() < p.flashUntil) p.mat.color.lerp(new THREE.Color(0xffffff), 0.75); // 맞은 순간 번쩍
      if (p.destroyed) p.mesh.scale.set(1.2, 0.45, 1.2);
      else {
        const sq = Math.max(0, ...hands.filter((h) => h.heldBody?.handle === p.body.handle).map((h) => h.squeeze));
        p.mesh.scale.set(1 + sq * 0.12, 1 - sq * 0.25, 1 + sq * 0.12);
      }
    }
  }
}
