import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

/** 맵 격자 단위 (기획서 2.2: 모듈형 맵 조각은 4m × 4m 격자에 맞춘다) */
export const GRID = 4;

export const SPAWN = new THREE.Vector3(0, 1.2, 10);

/** 쥘 수 있는 봉·난간 (선분). 가늘어서 조준이 어려우니 조준 보조가 이 선분에 달라붙음 */
export interface Handhold {
  a: THREE.Vector3;
  b: THREE.Vector3;
}

const COLORS = {
  floor: 0x1c3536,
  wall: 0x2b4c4c,
  rust: 0x9a4a24,
  rustLight: 0xb5562a,
  lamp: 0xf2c94c,
};

/**
 * 1단계 이동 테스트용 맵 (박스 플레이스홀더).
 * - 높이가 다른 벽 4개 (1.5 / 2.5 / 4 / 6m): 벽 타기
 * - 계단식 상자: 점프
 * - 3m 틈: 멀리 점프
 * - 경사로
 */
export function buildLevel(scene: THREE.Scene, world: RAPIER.World): Handhold[] {
  const handholds: Handhold[] = [];
  const box = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    color: number,
    rotX = 0,
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshStandardMaterial({ color, roughness: 0.9 }),
    );
    mesh.position.set(x, y, z);
    mesh.rotation.x = rotX;
    scene.add(mesh);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, 0, 0));
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
        .setTranslation(x, y, z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setFriction(0.8),
    );
    return mesh;
  };

  // 바닥 + 4m 격자선
  box(0, -0.25, 0, 48, 0.5, 48, COLORS.floor);
  const grid = new THREE.GridHelper(48, 48 / GRID, 0x3d7470, 0x2a5452);
  grid.position.y = 0.01;
  scene.add(grid);

  // 바깥 벽
  box(0, 2, -24.5, 50, 4, 1, COLORS.wall);
  box(0, 2, 24.5, 50, 4, 1, COLORS.wall);
  box(-24.5, 2, 0, 1, 4, 48, COLORS.wall);
  box(24.5, 2, 0, 1, 4, 48, COLORS.wall);

  // 벽 타기 테스트: 높이 1.5 / 2.5 / 4 / 6 m
  const heights = [1.5, 2.5, 4, 6];
  heights.forEach((h, i) => {
    const x = -12 + i * 8;
    box(x, h / 2, -6, 4, h, 1, i % 2 ? COLORS.rust : COLORS.rustLight);
  });

  // 계단식 상자 (점프)
  [0.8, 1.6, 2.4, 3.2].forEach((h, i) => {
    box(16, h / 2, 8 - i * 3.5, 3, h, 3, COLORS.wall);
  });

  // 3m 틈 (멀리 점프)
  box(-16, 0.5, 8, 4, 1, 4, COLORS.rust);
  box(-16, 0.5, 1, 4, 1, 4, COLORS.rust);

  // 경사로 (15도)
  const a = THREE.MathUtils.degToRad(15);
  box(8, Math.sin(a) * 4 - 0.1, 14, 3, 0.3, 8, COLORS.wall, a);

  // 매달리기용 철봉 (2단계): 기둥 2개 + 높이 2.6m 가로 봉
  box(-9, 1.3, 10, 0.2, 2.6, 0.2, COLORS.wall);
  box(-5, 1.3, 10, 0.2, 2.6, 0.2, COLORS.wall);
  box(-7, 2.6, 10, 4, 0.12, 0.12, COLORS.lamp);
  handholds.push({ a: new THREE.Vector3(-9, 2.6, 10), b: new THREE.Vector3(-5, 2.6, 10) });

  // 비상등 (노란 불빛) — iPad 성능 고려해 조명은 적게, 그림자 없음
  scene.add(new THREE.HemisphereLight(0x6fb3aa, 0x0d1c1c, 1.1));
  const sun = new THREE.DirectionalLight(0xbfe0dc, 0.7);
  sun.position.set(10, 20, 8);
  scene.add(sun);
  for (const [x, z] of [
    [-12, -10],
    [12, 6],
  ]) {
    const lampMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.2, 0.6),
      new THREE.MeshBasicMaterial({ color: COLORS.lamp }),
    );
    lampMesh.position.set(x, 5, z);
    scene.add(lampMesh);
    const light = new THREE.PointLight(COLORS.lamp, 40, 18, 1.6);
    light.position.set(x, 4.8, z);
    scene.add(light);
  }

  scene.background = new THREE.Color(0x0b1a1c);
  scene.fog = new THREE.Fog(0x0b1a1c, 18, 45);
  return handholds;
}
