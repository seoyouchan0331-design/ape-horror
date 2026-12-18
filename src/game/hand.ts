import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { HAND_GROUPS, HAND_GHOST_GROUPS } from './physicsGroups';

/** weapon = 무기를 들고 있음 (4단계, 무기는 weapons.ts가 관리) */
export type HoldKind = 'none' | 'object' | 'static' | 'weapon';

/** 손이 몸통 중심에서 매달리는 위치 (몸 기준) */
export const SHOULDER_ANCHOR = { x: 0, y: 0.22, z: 0 };
const HAND_RADIUS = 0.09;

interface PendingGrab {
  body: RAPIER.RigidBody | null; // null = 벽·바닥 같은 고정된 곳
  local: THREE.Vector3; // body가 있으면 그 물체 기준 위치, 없으면 월드 위치
  /** 쥐러 간 뒤 지난 게임 시간(ms) — 실제 시간이 아니라 물리 시간 기준 (느린 기기에서도 공평하게) */
  elapsed: number;
}

/**
 * 터치로 조작하는 물리 손 (기획서 3.2, 3.3).
 * - 'loco' 모드: Q/E 이동용. 물리 몸 없음(충돌 꺼짐), 화면 표시는 player.ts가 담당.
 * - 'touch' 모드: 손가락이 가리키는 목표를 "최대 속도·최대 힘" 제한 안에서 따라감.
 *   어깨와는 밧줄 관절(팔 길이)로 연결 → 팔보다 멀리 못 가고, 무거운 걸 들면 몸이 끌려감.
 */
export class Hand {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  mode: 'loco' | 'touch' = 'loco';
  hold: HoldKind = 'none';
  heldBody: RAPIER.RigidBody | null = null;
  /** 이번 물리 단계에 손이 낸 힘 (N) — 쥔 물건을 당기는 힘으로 봄 (인형 관절 판정용) */
  readonly lastForce = new THREE.Vector3();
  /** 목표 위치 (플레이어 몸 중심 기준 오프셋) — 몸이 움직이면 같이 따라감 */
  readonly targetLocal = new THREE.Vector3();
  /** 손가락이 화면에 닿아 드래그 중인지 */
  dragging = false;
  /** 무기 휘두르기 중: 손 목표를 weapons.ts가 직접 움직임 (손가락 따라가기 멈춤) */
  driven = false;
  squeezing = false;
  /** 쥐어짜기 압력 0~1 */
  squeeze = 0;
  /** 힘 배율 (몬스터): 손 최대 힘·쥐어짜기 빠르기·쥐어짜기 피해 */
  strength = 1;
  /** 몸 크기 배율 (몬스터): 팔 길이·어깨 높이 */
  scale = 1;

  private pending: PendingGrab | null = null;
  private grabJoint: RAPIER.ImpulseJoint | null = null;
  private rope: RAPIER.ImpulseJoint | null = null;
  private staticPoint = new THREE.Vector3();

  constructor(
    private world: RAPIER.World,
    private player: RAPIER.RigidBody,
  ) {
    this.body = world.createRigidBody(
      // 회전 잠금: 무기·꽂힌 부위가 손 기준 같은 자리에 붙어 있게
      RAPIER.RigidBodyDesc.kinematicPositionBased().setGravityScale(0).setCcdEnabled(true).setLinearDamping(0.5).lockRotations(),
    );
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.ball(HAND_RADIUS).setMass(move.handMass).setCollisionGroups(HAND_GROUPS).setFriction(1.2),
      this.body,
    );
    this.collider.setEnabled(false);
  }

  get position() {
    const t = this.body.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  /** 쥐러 가고 있는 물체 (없으면 null) */
  get pendingBody() {
    return this.pending?.body ?? null;
  }

  get isPending() {
    return this.pending !== null;
  }

  /** 이동용 손 → 터치 손. from = 지금 화면에 보이는 손 위치 */
  enterTouch(from: THREE.Vector3) {
    if (this.mode === 'touch') return;
    this.mode = 'touch';
    const pv = this.player.linvel();
    this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.body.setTranslation({ x: from.x, y: from.y, z: from.z }, true);
    this.body.setLinvel(pv, true);
    this.collider.setEnabled(true);
    const p = this.player.translation();
    this.targetLocal.set(from.x - p.x, from.y - p.y, from.z - p.z);
    this.rope = this.world.createImpulseJoint(
      RAPIER.JointData.rope((move.armReach + 0.3) * this.scale, { x: 0, y: SHOULDER_ANCHOR.y * this.scale, z: 0 }, { x: 0, y: 0, z: 0 }),
      this.player,
      this.body,
      true,
    );
    this.rope.setContactsEnabled(false);
  }

  /** 터치 손 → 이동용 손 (쥔 것은 놓음) */
  exitTouch() {
    if (this.mode === 'loco') return;
    this.release();
    this.cancelPending();
    this.dragging = false;
    this.driven = false;
    if (this.rope) this.world.removeImpulseJoint(this.rope, true);
    this.rope = null;
    this.collider.setEnabled(false);
    this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    this.mode = 'loco';
  }

  setTarget(world: THREE.Vector3) {
    const p = this.player.translation();
    this.targetLocal.set(world.x - p.x, world.y - p.y, world.z - p.z);
  }

  targetWorld(out = new THREE.Vector3()) {
    const p = this.player.translation();
    return out.set(p.x, p.y, p.z).add(this.targetLocal);
  }

  /** 탭한 지점을 쥐러 감. body = 맞은 물체(움직이는 것) 또는 null(벽·바닥) */
  requestGrab(body: RAPIER.RigidBody | null, point: THREE.Vector3, _now?: number) {
    if (this.hold !== 'none') return;
    let local: THREE.Vector3;
    if (body) {
      const t = body.translation();
      const r = body.rotation();
      const inv = new THREE.Quaternion(r.x, r.y, r.z, r.w).invert();
      local = point.clone().sub(new THREE.Vector3(t.x, t.y, t.z)).applyQuaternion(inv);
    } else {
      local = point.clone();
    }
    this.pending = { body, local, elapsed: 0 };
    this.setTarget(point);
    // 쥐러 가는 동안은 충돌을 끔: 안 그러면 손이 물건을 밀어내서 영영 못 잡음
    this.collider.setCollisionGroups(HAND_GHOST_GROUPS); // 끄면(setEnabled) 질량이 0이 돼서 손이 안 움직임
  }

  /** 바로 쥠 (AI·잡기 전환용): 손을 그 자리로 옮기고 즉시 붙임 */
  grabNow(body: RAPIER.RigidBody, point: THREE.Vector3) {
    if (this.mode !== 'touch') return;
    this.release();
    this.cancelPending();
    this.body.setTranslation({ x: point.x, y: point.y, z: point.z }, true);
    this.requestGrab(body, point);
    if (this.pending) this.attach();
  }

  cancelPending() {
    if (this.pending && this.mode === 'touch') this.collider.setCollisionGroups(HAND_GROUPS);
    this.pending = null;
  }

  /** 빈손이면 무기를 쥠 */
  holdWeapon() {
    if (this.mode !== 'touch' || this.hold !== 'none') return false;
    this.cancelPending();
    this.hold = 'weapon';
    return true;
  }

  release() {
    if (this.grabJoint) this.world.removeImpulseJoint(this.grabJoint, true);
    this.grabJoint = null;
    if (this.hold === 'static') {
      this.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }
    this.hold = 'none';
    this.heldBody = null;
    this.squeezing = false;
    this.squeeze = 0;
  }

  /** 쥔 물건을 vel 속도로 던짐 */
  throwHeld(vel: THREE.Vector3) {
    const obj = this.heldBody;
    if (this.hold !== 'object' || !obj) return false;
    this.release();
    obj.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    return true;
  }

  private pendingWorldPoint(out: THREE.Vector3) {
    const pg = this.pending!;
    if (!pg.body) return out.copy(pg.local);
    const t = pg.body.translation();
    const r = pg.body.rotation();
    return out.copy(pg.local).applyQuaternion(new THREE.Quaternion(r.x, r.y, r.z, r.w)).add(new THREE.Vector3(t.x, t.y, t.z));
  }

  private attach() {
    const pg = this.pending!;
    this.pending = null;
    this.collider.setCollisionGroups(HAND_GROUPS);
    if (pg.body) {
      this.grabJoint = this.world.createImpulseJoint(
        RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: pg.local.x, y: pg.local.y, z: pg.local.z }),
        this.body,
        pg.body,
        true,
      );
      this.grabJoint.setContactsEnabled(false);
      this.hold = 'object';
      this.heldBody = pg.body;
    } else {
      // 벽·바닥·난간을 쥠: 손이 그 자리에 고정되고, 몸은 팔(밧줄)에 매달림
      this.staticPoint.copy(pg.local);
      this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
      this.body.setNextKinematicTranslation(pg.local);
      this.hold = 'static';
    }
  }

  fixedUpdate(dt: number, _now?: number) {
    this.lastForce.set(0, 0, 0);
    if (this.mode !== 'touch') return;
    if (Math.abs(this.collider.mass() - move.handMass) > 1e-3) this.collider.setMass(move.handMass);

    const pos = this.position;
    const pv = this.player.linvel();

    // 쥐러 가는 중
    if (this.pending) {
      const goal = this.pendingWorldPoint(new THREE.Vector3());
      this.setTarget(goal);
      if (pos.distanceTo(goal) <= move.grabSnapDist) this.attach();
      else if ((this.pending.elapsed += dt * 1000) > move.grabTimeoutMs) this.cancelPending();
    }

    if (this.squeezing && this.hold !== 'none') {
      this.squeeze = Math.min(1, this.squeeze + (dt * 1000 * this.strength) / Math.max(1, move.squeezeTimeMs));
    }

    if (this.hold === 'static') {
      this.body.setNextKinematicTranslation(this.staticPoint);
      // 매달린 채로 손가락을 움직이면: 손은 고정, 대신 몸이 반대로 끌려감 (아래로 드래그 → 몸이 올라감)
      if (this.dragging) {
        const pull = this.staticPoint.clone().sub(this.targetWorld());
        const len = pull.length();
        if (len > 0.02) {
          // 원하는 몸 속도 (끌어당기는 방향, 최대 hangPullSpeed). 어깨가 쥔 곳보다 높아지면 더 안 올라감
          const p = this.player.translation();
          const shoulderY = p.y + SHOULDER_ANCHOR.y * this.scale;
          const want = pull.clone().setLength(Math.min(move.hangPullSpeed, len * 4));
          if (shoulderY >= this.staticPoint.y && want.y > 0) want.y = 0;
          const pmass = this.player.mass();
          const force = new THREE.Vector3(want.x - pv.x, want.y - pv.y, want.z - pv.z).multiplyScalar(pmass / Math.max(dt, 1e-3));
          force.y += pmass * -this.world.gravity.y; // 몸무게 버팀
          if (force.length() > move.hangPullForce) force.setLength(move.hangPullForce);
          this.player.applyImpulse({ x: force.x * dt, y: force.y * dt, z: force.z * dt }, true);
        }
      }
      return;
    }

    // 목표를 향한 힘 (PD 제어): 최대 힘·최대 속도 제한 → 순간이동하지 않음
    const armed = this.hold === 'weapon'; // 무기를 들면 더 빠르고 힘셈 (휘두르기용)
    const w = armed ? move.weaponHandStiffness : move.handStiffness;
    const target = this.targetWorld();
    const v = this.body.linvel();
    const rel = new THREE.Vector3(v.x - pv.x, v.y - pv.y, v.z - pv.z);
    const heldMass = this.heldBody ? this.heldBody.mass() : 0;
    const mass = move.handMass + heldMass;
    const force = target
      .sub(pos)
      .multiplyScalar(w * w)
      .addScaledVector(rel, -2 * w)
      .multiplyScalar(mass);
    // 들고 있는 물건의 무게를 버팀
    force.y += heldMass * -this.world.gravity.y;
    const maxF = (armed ? move.weaponHandMaxForce : move.handMaxForce) * this.strength;
    if (force.length() > maxF) force.setLength(maxF);
    this.body.applyImpulse({ x: force.x * dt, y: force.y * dt, z: force.z * dt }, true);
    this.lastForce.copy(force);

    const maxV = armed ? move.weaponHandMaxSpeed : move.handMaxSpeed;
    if (rel.length() > maxV) {
      rel.setLength(maxV);
      this.body.setLinvel({ x: pv.x + rel.x, y: pv.y + rel.y, z: pv.z + rel.z }, true);
    }
  }
}
