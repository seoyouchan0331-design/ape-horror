import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { QUERY_NO_HANDS } from './physicsGroups';

/**
 * 3인칭 어깨 뒤 카메라 (기획서 1장).
 * 두 손가락 드래그(iPad) 또는 화살표 키(PC 디버그)로 돌린다.
 * 벽에 가려지면 앞으로 당겨진다.
 */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(65, 1, 0.05, 120);
  yaw = 0;
  /** 1인칭 (기획서 1장: 기본 3인칭, 1인칭은 옵션). 눈 위치에서 바라봄 */
  firstPerson = false;
  /** 따라가는 몸의 크기 배율 (몬스터 2배): 눈 높이·카메라 거리 */
  scale = 1;
  pitch = 0.28;
  private pivot = new THREE.Vector3();
  private first = true;

  /** exclude = 카메라 광선이 무시할 몸 (보통 내 몸, 관전 중이면 보고 있는 몸) */
  constructor(private world: RAPIER.World, public exclude: RAPIER.RigidBody) {}

  /** 카메라가 보는 수평 앞 방향 */
  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  right(out = new THREE.Vector3()) {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  rotate(dYaw: number, dPitch: number) {
    this.yaw += dYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -0.6, 1.25);
  }

  update(dt: number, target: THREE.Vector3, shake: number, speed = 0) {
    // 속도감: 빠를수록 시야각이 넓어짐
    const fov = 65 + move.speedFovBoost * Math.min(1, speed / Math.max(0.1, move.speedFovAt));
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-6 * dt));
      this.camera.updateProjectionMatrix();
    }

    if (this.firstPerson) {
      // 눈 위치(머리 높이, 살짝 앞)에서 시점 방향을 봄. pitch가 클수록 아래를 봄 (3인칭과 같은 손가락 방향)
      const eye = target.clone().add(new THREE.Vector3(0, 0.5 * this.scale, 0)).addScaledVector(this.forward(), 0.12 * this.scale);
      if (this.first) this.first = false;
      this.pivot.copy(eye);
      this.camera.position.copy(eye);
      if (shake > 0) {
        this.camera.position.x += (Math.random() - 0.5) * shake * 0.5;
        this.camera.position.y += (Math.random() - 0.5) * shake * 0.5;
      }
      const f = this.forward();
      const look = new THREE.Vector3(f.x * Math.cos(this.pitch), -Math.sin(this.pitch) + 0.15, f.z * Math.cos(this.pitch));
      this.camera.lookAt(this.camera.position.clone().add(look));
      return;
    }
    const right = this.right();
    const desiredPivot = target.clone().add(new THREE.Vector3(0, 0.45 * this.scale, 0)).addScaledVector(right, move.cameraShoulder * this.scale);
    if (this.first) {
      this.pivot.copy(desiredPivot);
      this.first = false;
    } else {
      this.pivot.lerp(desiredPivot, 1 - Math.exp(-18 * dt));
    }

    const off = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    off.y += (move.cameraHeight - 0.45) / Math.max(0.1, move.cameraDistance);
    off.normalize();

    // 벽에 막히면 카메라를 앞으로 당김
    let dist = move.cameraDistance * (0.4 + 0.6 * this.scale);
    const ray = new RAPIER.Ray(
      { x: this.pivot.x, y: this.pivot.y, z: this.pivot.z },
      { x: off.x, y: off.y, z: off.z },
    );
    const hit = this.world.castRay(ray, dist, true, undefined, QUERY_NO_HANDS, undefined, this.exclude);
    if (hit) dist = Math.max(0.3, hit.timeOfImpact - 0.2);

    this.camera.position.copy(this.pivot).addScaledVector(off, dist);
    if (shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * shake;
      this.camera.position.y += (Math.random() - 0.5) * shake;
    }
    const look = this.pivot.clone().addScaledVector(this.forward(), 1.5);
    look.y += 0.1;
    this.camera.lookAt(look);
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
