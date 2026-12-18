import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import type { Ragdoll, Part } from './ragdoll';
import type { Feedback } from './feedback';
import { gore } from './gore';

/**
 * 몬스터 능력 중 무기·판 관리 둘 다 쓰는 것 (8단계).
 * - 창으로 벽에 박기: 부위를 벽 위치에 고정. 박힌 동안 몸통이 피를 흘려 점점 죽음.
 * - 충격파(망치 내려찍기): 주변 몸을 바깥·위로 날림.
 */
interface Pin {
  part: Part;
  anchor: RAPIER.RigidBody;
  joint: RAPIER.ImpulseJoint;
  until: number;
  at: THREE.Vector3;
  nextDrip: number;
}

let inst: Abilities | null = null;
export function abilities(): Abilities | null {
  return inst;
}

const v3 = (v: { x: number; y: number; z: number }) => new THREE.Vector3(v.x, v.y, v.z);

export class Abilities {
  private pins: Pin[] = [];
  private clock = 0;

  constructor(
    private world: RAPIER.World,
    private fx: Feedback,
  ) {
    inst = this;
  }

  /** 창: 부위를 at(벽 바로 앞) 위치에 박아 고정 */
  pin(part: Part, at: THREE.Vector3) {
    this.unpinPart(part);
    const anchor = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(at.x, at.y, at.z));
    const t = part.body.translation();
    const r = part.body.rotation();
    const local = at.clone().sub(v3(t)).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w).invert());
    const joint = this.world.createImpulseJoint(
      RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: local.x, y: local.y, z: local.z }),
      anchor,
      part.body,
      true,
    );
    joint.setContactsEnabled(false);
    this.pins.push({ part, anchor, joint, until: this.clock + move.spearPinSec, at: at.clone(), nextDrip: 0 });
    this.fx.stab(at);
    this.fx.slam(at, 0.6);
  }

  isPinned(doll: Ragdoll) {
    return this.pins.some((p) => p.part.owner === doll);
  }

  private remove(i: number) {
    const p = this.pins[i];
    this.world.removeImpulseJoint(p.joint, true);
    this.world.removeRigidBody(p.anchor);
    this.pins.splice(i, 1);
  }

  unpinPart(part: Part) {
    for (let i = this.pins.length - 1; i >= 0; i--) if (this.pins[i].part === part) this.remove(i);
  }

  unpinDoll(doll: Ragdoll) {
    for (let i = this.pins.length - 1; i >= 0; i--) if (this.pins[i].part.owner === doll) this.remove(i);
  }

  clear() {
    for (let i = this.pins.length - 1; i >= 0; i--) this.remove(i);
  }

  /** 물리 한 단계마다: 박힌 생존자는 피를 흘리며 몸통 내구도가 줄어듦 */
  fixedUpdate(dt: number) {
    this.clock += dt;
    for (let i = this.pins.length - 1; i >= 0; i--) {
      const p = this.pins[i];
      const doll = p.part.owner;
      if (!doll.active || !p.part.body.isEnabled() || p.part.pulverized || this.clock >= p.until) {
        this.remove(i);
        continue;
      }
      if (!doll.dead) doll.damage(doll.parts.torso, move.spearPinDps * dt);
      if (this.clock >= p.nextDrip) {
        p.nextDrip = this.clock + 0.6 + Math.random() * 0.5;
        gore()?.burst(v3(p.part.body.translation()), 6, 1.2);
      }
    }
  }
}

/** 충격파: at에서 radius 안의 몸을 바깥·위로 날림 (가까울수록 셈) */
export function pushOut(body: RAPIER.RigidBody, at: THREE.Vector3, radius: number, power: number) {
  const t = body.translation();
  const d = new THREE.Vector3(t.x - at.x, 0, t.z - at.z);
  const dist = Math.hypot(d.x, d.z, t.y - at.y);
  if (dist > radius) return false;
  const k = power * (1 - (dist / radius) * 0.6);
  if (d.lengthSq() < 1e-4) d.set(0, 0, 1);
  d.normalize().multiplyScalar(k);
  const v = body.linvel();
  body.setLinvel({ x: v.x + d.x, y: Math.max(v.y, 0) + k * 0.7, z: v.z + d.z }, true);
  body.setAngvel({ x: (Math.random() - 0.5) * k, y: (Math.random() - 0.5) * k, z: (Math.random() - 0.5) * k }, true);
  return true;
}
