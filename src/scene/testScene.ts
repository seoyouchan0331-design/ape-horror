import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

/**
 * 0단계 확인용 3D 장면: Three.js 렌더링 + Rapier 물리가 iPad에서 돌아가는지 본다.
 * 바닥 위로 상자가 떨어지고, 두 손가락 드래그로 카메라가 돈다.
 */
export class TestScene {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  private world!: RAPIER.World;
  private boxes: { body: RAPIER.RigidBody; mesh: THREE.Mesh }[] = [];
  private yaw = 0.6;
  private pitch = 0.45;
  private dropTimer = 0;
  private last = performance.now();
  private frameTimes: number[] = [];
  fps = 0;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    // 기준 이미지 팔레트: 어두운 청록 / 녹슨 주황 / 노란 비상등
    this.scene.background = new THREE.Color(0x0b1a1c);
    this.scene.fog = new THREE.Fog(0x0b1a1c, 8, 25);
    this.scene.add(new THREE.HemisphereLight(0x5fa8a0, 0x10201f, 0.8));
    const lamp = new THREE.PointLight(0xf2c94c, 30, 20);
    lamp.position.set(0, 5, 0);
    this.scene.add(lamp);

    const ground = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.2, 12),
      new THREE.MeshStandardMaterial({ color: 0x1e3a3a }),
    );
    ground.position.y = -0.1;
    this.scene.add(ground);

    window.addEventListener('resize', this.resize);
    this.resize();
  }

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(6, 0.1, 6).setTranslation(0, -0.1, 0));
    this.renderer.setAnimationLoop(this.tick);
  }

  rotateCamera(dx: number, dy: number) {
    this.yaw -= dx * 0.008;
    this.pitch = Math.min(1.3, Math.max(0.05, this.pitch + dy * 0.006));
  }

  private dropBox() {
    const x = (Math.random() - 0.5) * 4;
    const z = (Math.random() - 0.5) * 4;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, 6, z).setAngvel({ x: Math.random(), y: Math.random(), z: 0 }),
    );
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25).setRestitution(0.3), body);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xb5562a }),
    );
    this.scene.add(mesh);
    this.boxes.push({ body, mesh });
    // iPad 성능 고려: 오래된 상자는 제거
    if (this.boxes.length > 30) {
      const old = this.boxes.shift()!;
      this.world.removeRigidBody(old.body);
      this.scene.remove(old.mesh);
      old.mesh.geometry.dispose();
    }
  }

  private tick = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.frameTimes.push(now);
    while (this.frameTimes.length && now - this.frameTimes[0] > 1000) this.frameTimes.shift();
    this.fps = this.frameTimes.length;

    this.dropTimer -= dt;
    if (this.dropTimer <= 0) {
      this.dropBox();
      this.dropTimer = 0.6;
    }
    this.world.timestep = dt;
    this.world.step();
    for (const { body, mesh } of this.boxes) {
      const t = body.translation();
      const r = body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }

    const dist = 10;
    this.camera.position.set(
      Math.sin(this.yaw) * Math.cos(this.pitch) * dist,
      Math.sin(this.pitch) * dist + 0.5,
      Math.cos(this.yaw) * Math.cos(this.pitch) * dist,
    );
    this.camera.lookAt(0, 0.5, 0);
    this.renderer.render(this.scene, this.camera);
  };

  private resize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };
}
