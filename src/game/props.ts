import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

export interface Prop {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  home: THREE.Vector3;
}

/**
 * 2단계 손 조작 테스트용 물건들 (박스 플레이스홀더).
 * 무게가 다양함: 가벼운 상자·공은 들고 던질 수 있고, 큰 상자는 무거워서 손이 처짐.
 * 시작 위치(SPAWN) 바로 앞에 놓는다.
 */
export function buildProps(scene: THREE.Scene, world: RAPIER.World): Prop[] {
  const props: Prop[] = [];
  const mat = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true });

  const add = (
    pos: [number, number, number],
    geo: THREE.BufferGeometry,
    collider: RAPIER.ColliderDesc,
    color: number,
  ) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(...pos).setCcdEnabled(true).setAngularDamping(0.3),
    );
    world.createCollider(collider.setFriction(0.7).setRestitution(0.15), body);
    const mesh = new THREE.Mesh(geo, mat(color));
    scene.add(mesh);
    props.push({ body, mesh, home: new THREE.Vector3(...pos) });
  };

  const box = (pos: [number, number, number], size: number, kg: number, color: number) =>
    add(pos, new THREE.BoxGeometry(size, size, size), RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2).setMass(kg), color);
  const ball = (pos: [number, number, number], r: number, kg: number, color: number) =>
    add(pos, new THREE.IcosahedronGeometry(r, 1), RAPIER.ColliderDesc.ball(r).setMass(kg), color);

  // 가벼운 상자 3개 (4kg)
  box([-1.2, 0.25, 7], 0.4, 4, 0xc8a04a);
  box([-0.6, 0.25, 7.2], 0.4, 4, 0xc8a04a);
  box([-0.9, 0.7, 7.1], 0.4, 4, 0xc8a04a);
  // 공 2개 (3kg)
  ball([0.8, 0.25, 7], 0.2, 3, 0xe0e0d0);
  ball([1.3, 0.25, 7.3], 0.2, 3, 0xe0e0d0);
  // 중간 상자 (20kg)
  box([2.4, 0.45, 6.6], 0.8, 20, 0x9a4a24);
  // 큰 상자 (90kg) — 못 들고 끌기만 가능해야 함
  box([-2.8, 0.65, 6.2], 1.2, 90, 0x5e3a2e);
  // 긴 판자 (3kg)
  add(
    [0, 0.1, 5.6],
    new THREE.BoxGeometry(2, 0.1, 0.3),
    RAPIER.ColliderDesc.cuboid(1, 0.05, 0.15).setMass(3),
    0x7a6a50,
  );

  return props;
}

export function syncProps(props: Prop[]) {
  for (const p of props) {
    const t = p.body.translation();
    const r = p.body.rotation();
    p.mesh.position.set(t.x, t.y, t.z);
    p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    // 맵 밖으로 떨어지면 원래 자리로
    if (t.y < -10) {
      p.body.setTranslation({ x: p.home.x, y: p.home.y, z: p.home.z }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }
  }
}

export function findProp(props: Prop[], body: RAPIER.RigidBody | null) {
  if (!body) return undefined;
  return props.find((p) => p.body.handle === body.handle);
}
