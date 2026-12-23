import * as THREE from 'three';
import { move } from '../config/movement';
import type { Facility } from './facility';

/**
 * 탈출 모드 (2026-12-23, 사용자 결정): 생존자가 맵에 흩어진 열쇠(기본 3개)를 다 같이 모으면 출구가 열림.
 * 출구로 나간 생존자는 "탈출". 시간이 끝났을 때 생존자 절반 이상이 탈출했으면 생존자 승리.
 * 이 파일은 열쇠·출구의 자리 고르기와 모양만 맡음. 줍기·탈출·승패 규칙은 round.ts.
 */

export interface EscapeKey {
  at: THREE.Vector3;
  taken: boolean;
  mesh: THREE.Group;
  beam: THREE.Mesh;
}

/** 벽 너머로도 보이는 빛기둥 */
function beamMesh(color: number, height: number, radius: number) {
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, height, 10, 1, true).translate(0, height / 2, 0),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide }),
  );
  m.renderOrder = 19;
  return m;
}

/** 큰 황금 열쇠 (고리 + 몸통 + 이빨) */
function keyMesh() {
  const g = new THREE.Group();
  const gold = new THREE.MeshBasicMaterial({ color: 0xffd34a });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.07, 8, 16), gold);
  ring.position.y = 0.3;
  g.add(ring);
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), gold);
  shaft.position.y = -0.12;
  g.add(shaft);
  for (const [y, w] of [
    [-0.3, 0.18],
    [-0.16, 0.12],
  ]) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, 0.08), gold);
    t.position.set(w / 2, y, 0);
    g.add(t);
  }
  // 바닥에 은은한 빛 원
  const glow = new THREE.Mesh(
    new THREE.CircleGeometry(0.9, 20),
    new THREE.MeshBasicMaterial({ color: 0xffd34a, transparent: true, opacity: 0.25, depthWrite: false }),
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = -0.78;
  g.add(glow);
  return g;
}

export class EscapeGame {
  keys: EscapeKey[] = [];
  exitAt = new THREE.Vector3();
  open = false;
  private group = new THREE.Group();
  private exitGroup = new THREE.Group();
  private exitBeam: THREE.Mesh;
  private exitPortal: THREE.Mesh;
  private exitLamp: THREE.Mesh;
  private exitBars: THREE.Group;

  constructor(scene: THREE.Scene) {
    this.group.visible = false;
    scene.add(this.group);
    // 출구: 큰 문틀 + 안쪽 빛 막 + 위 등 + 쇠창살 (닫혀 있을 때)
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x3a3f44 });
    for (const sx of [-1.3, 1.3]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.5), frameMat);
      post.position.set(sx, 1.6, 0);
      this.exitGroup.add(post);
    }
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.95, 0.35, 0.5), frameMat);
    top.position.y = 3.2;
    this.exitGroup.add(top);
    this.exitPortal = new THREE.Mesh(
      new THREE.PlaneGeometry(2.25, 3.0),
      new THREE.MeshBasicMaterial({ color: 0x3cff8a, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.exitPortal.position.y = 1.5;
    this.exitGroup.add(this.exitPortal);
    this.exitLamp = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.55), new THREE.MeshBasicMaterial({ color: 0xff3a2a }));
    this.exitLamp.position.y = 3.55;
    this.exitGroup.add(this.exitLamp);
    this.exitBars = new THREE.Group();
    const barMat = new THREE.MeshLambertMaterial({ color: 0x8a9096 });
    for (let i = -3; i <= 3; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.08, 3.0, 0.08), barMat);
      b.position.set(i * 0.3, 1.5, 0);
      this.exitBars.add(b);
    }
    this.exitGroup.add(this.exitBars);
    this.exitBeam = beamMesh(0xff3a2a, 14, 0.6);
    this.exitGroup.add(this.exitBeam);
    this.group.add(this.exitGroup);
  }

  get got() {
    return this.keys.filter((k) => k.taken).length;
  }
  get need() {
    return this.keys.length;
  }

  /**
   * 판 시작: 열쇠·출구 자리 고르기.
   * 생존자 시작점에서 길로 멀고(escapeKeyDist 이상), 서로 멀리 떨어진 칸. 환풍구·경사로 칸은 뺌 (몬스터도 갈 수 있는 곳).
   * 출구는 아래층, 몬스터 시작점과도 떨어진 곳.
   */
  setup(map: Facility, survivorSpawn: THREE.Vector3, monsterSpawn: THREE.Vector3) {
    this.clearKeys();
    const nav = map.nav;
    const fromS = nav.distances(nav.nearestWalkable(survivorSpawn, false), false);
    const cells = nav.cells(false).filter((c) => !nav.isRamp(c.x, c.z));
    const pos = (c: (typeof cells)[number]) => nav.center(c).setY(nav.floorY(c));
    const minSteps = move.escapeKeyDist / 6;
    let pool = cells.filter((c) => (fromS.get(nav.key(c)) ?? 0) >= minSteps);
    if (pool.length < 6) pool = cells.slice();

    // 출구: 아래층, 생존자에게서 먼 쪽 절반 중 몬스터 시작점에서 15m 넘는 곳 무작위
    const ground = pool.filter((c) => c.l === 0 && pos(c).distanceTo(monsterSpawn) > 15);
    const exitPool = (ground.length ? ground : pool).slice().sort((a, b) => (fromS.get(nav.key(b)) ?? 0) - (fromS.get(nav.key(a)) ?? 0));
    const exitCell = exitPool[Math.floor(Math.random() * Math.max(1, Math.ceil(exitPool.length / 2)))];
    this.exitAt.copy(pos(exitCell));
    // 문틀 방향: 동서로 트인 칸이면 동서로 지나가게
    const walk = (dx: number, dz: number) => nav.walkable({ x: exitCell.x + dx, z: exitCell.z + dz, l: 0 }, false);
    this.exitGroup.position.copy(this.exitAt);
    this.exitGroup.rotation.y = walk(1, 0) && walk(-1, 0) ? Math.PI / 2 : 0;

    // 열쇠: 이미 고른 곳들(생존자 시작·출구·다른 열쇠)에서 가장 먼 칸을 하나씩 (조금 무작위)
    const chosen: THREE.Vector3[] = [survivorSpawn.clone(), this.exitAt.clone()];
    const n = Math.round(move.escapeKeys);
    for (let i = 0; i < n; i++) {
      let best = pos(pool[0]);
      let bestScore = -1e9;
      for (let t = 0; t < 40; t++) {
        const c = pool[Math.floor(Math.random() * pool.length)];
        const p = pos(c);
        const d = Math.min(...chosen.map((q) => q.distanceTo(p)));
        const score = d + Math.random() * 8;
        if (score > bestScore) {
          bestScore = score;
          best = p;
        }
      }
      chosen.push(best);
      const at = best.clone();
      // 칸 가운데에서 살짝 비킴 (매번 똑같은 자리 아니게)
      at.x += (Math.random() - 0.5) * 2;
      at.z += (Math.random() - 0.5) * 2;
      const mesh = keyMesh();
      mesh.scale.setScalar(1.6);
      mesh.position.copy(at).setY(at.y + 0.8);
      const beam = beamMesh(0xffd34a, 10, 0.4);
      beam.position.copy(at);
      this.group.add(mesh, beam);
      this.keys.push({ at, taken: false, mesh, beam });
    }
    this.open = false;
    this.group.visible = true;
  }

  /** 열쇠 하나 주움 */
  take(k: EscapeKey) {
    k.taken = true;
    k.mesh.visible = false;
    k.beam.visible = false;
  }

  /** 출구 열기 */
  openExit() {
    this.open = true;
    (this.exitBeam.material as THREE.MeshBasicMaterial).color.set(0x3cff8a);
    (this.exitBeam.material as THREE.MeshBasicMaterial).opacity = 0.35;
    (this.exitLamp.material as THREE.MeshBasicMaterial).color.set(0x3cff8a);
    this.exitBars.visible = false;
  }

  private clearKeys() {
    for (const k of this.keys) {
      this.group.remove(k.mesh, k.beam);
      k.beam.geometry.dispose();
    }
    this.keys = [];
    this.open = false;
    (this.exitBeam.material as THREE.MeshBasicMaterial).color.set(0xff3a2a);
    (this.exitBeam.material as THREE.MeshBasicMaterial).opacity = 0.22;
    (this.exitLamp.material as THREE.MeshBasicMaterial).color.set(0xff3a2a);
    (this.exitPortal.material as THREE.MeshBasicMaterial).opacity = 0;
    this.exitBars.visible = true;
  }

  /** 탈출 모드가 아닐 때 */
  clear() {
    this.clearKeys();
    this.group.visible = false;
  }

  /** 열쇠 빙글빙글 · 열린 출구 일렁임 */
  render(now: number) {
    if (!this.group.visible) return;
    const t = now / 1000;
    for (const k of this.keys) {
      if (k.taken) continue;
      k.mesh.rotation.y = t * 2;
      k.mesh.position.y = k.at.y + 0.8 + Math.sin(t * 3 + k.at.x) * 0.12;
    }
    if (this.open) (this.exitPortal.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(t * 4) * 0.15;
  }
}
