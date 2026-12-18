import * as THREE from 'three';
import type { Player, Side } from './player';

/**
 * AI 유인원의 "손발": 사람과 똑같이 Q/E(왼팔·오른팔 밀기)를 번갈아 눌러서 움직인다.
 * 어디로 갈지는 round.ts의 AI 판단이 정하고, 여기서는 그 방향으로 팔을 미는 것만 함.
 * (기획서 12장 메모: AI도 사람과 같은 규칙·조작 체계 → 나중에 AI 자리를 사람이 대신 채움)
 */
export class ApeDriver {
  private nextPush = 0;
  private side: Side = 'left';
  private pressed: Side | null = null;
  private stuckMs = 0;
  private detourUntil = 0;
  private detourDir = new THREE.Vector3();
  private dir = new THREE.Vector3();

  constructor(readonly ape: Player) {}

  /**
   * target 쪽으로 이동. 가까이 도착했으면 true.
   * pushMs = 팔을 미는 간격 (작을수록 빨리 달림)
   */
  steer(target: THREE.Vector3 | null, now: number, dt: number, pushMs: number, arrive = 0.8): boolean {
    const p = this.ape.body.translation();
    if (!target) {
      this.stop(now);
      return true;
    }
    const to = new THREE.Vector3(target.x - p.x, 0, target.z - p.z);
    const dist = to.length();
    if (dist < arrive) {
      this.stop(now);
      return true;
    }
    this.dir.copy(to).normalize();

    // 막힘 감지: 가려는데 거의 안 움직이면 옆으로 돌아감
    const v = this.ape.body.linvel();
    const speed = Math.hypot(v.x, v.z);
    const limit = this.ape.state === 'wall' ? 2200 : 900;
    if (speed < 1.2) this.stuckMs += dt * 1000;
    else this.stuckMs = Math.max(0, this.stuckMs - dt * 2000);
    if (this.stuckMs > limit) {
      this.stuckMs = 0;
      this.detourUntil = now + 800 + Math.random() * 700;
      const s = Math.random() < 0.5 ? -1 : 1;
      this.detourDir.set(-this.dir.z * s, 0, this.dir.x * s);
    }
    if (now < this.detourUntil) this.dir.multiplyScalar(0.25).add(this.detourDir).normalize();
    this.ape.setMoveDir(this.dir);

    // 왼팔·오른팔 번갈아 밀기
    if (now >= this.nextPush) {
      if (this.pressed) this.ape.releaseArm(this.pressed, now);
      this.side = this.side === 'left' ? 'right' : 'left';
      if (this.ape.armLost[this.side]) this.side = this.side === 'left' ? 'right' : 'left'; // 잃은 팔은 안 씀
      this.ape.pressArm(this.side, now);
      this.pressed = this.side;
      this.nextPush = now + pushMs * (0.85 + Math.random() * 0.3);
    }
    return false;
  }

  /** 제자리에 멈춤 (누르던 팔 뗌) */
  stop(now: number) {
    if (this.pressed) this.ape.releaseArm(this.pressed, now);
    this.pressed = null;
    this.stuckMs = 0;
  }

  /** 그 방향을 바라봄 (멈춘 채) */
  face(dir: THREE.Vector3) {
    this.ape.setMoveDir(new THREE.Vector3(dir.x, 0, dir.z).normalize());
  }
}
