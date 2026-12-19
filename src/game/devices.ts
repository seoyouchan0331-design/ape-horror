import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { CELL, LOW_CEIL, type BuildKit, type Nav } from './facility';

/**
 * 8단계 B 맵 장치 (사용자 요청 "맵 장치"):
 * - 철문 (격자 글자 D): 문 옆 레버를 생존자가 쓰면(Space / 폰 🚪) 셔터가 내려와 몇 초 막힘 → 몬스터는 기다리거나 돌아감,
 *   분쇄자는 몸으로 밀거나 착지 충격파로 부숨. 다시 쓰려면 대기 시간.
 * - 유리 칸막이 (격자 글자 G): 세게 부딪히면(몸·인형·던진 물건) 깨지고 지나감. 깨지는 소리는 AI 몬스터가 들음.
 * 값은 튜닝 "맵 장치" [가설].
 */

export interface Door {
  x: number;
  z: number;
  center: THREE.Vector3;
  /** 지나가는 방향 (셔터 면의 법선) · 셔터가 가로지르는 방향 */
  normal: THREE.Vector3;
  span: THREE.Vector3;
  body: RAPIER.RigidBody;
  panel: THREE.Group;
  levers: THREE.Vector3[];
  handles: THREE.Mesh[];
  lights: THREE.Mesh[];
  state: 'open' | 'closed' | 'broken';
  closedUntil: number;
  readyAt: number;
  /** 지금 셔터 높이 (0 = 내려옴, 1 = 올라감) */
  h: number;
  /** 분쇄자가 밀고 있는 시간 */
  pushMs: number;
  /** 닫힐 때 길을 막았는지 (분쇄자 판이면 안 막음) */
  blocksNav: boolean;
}

export interface Glass {
  x: number;
  z: number;
  center: THREE.Vector3;
  normal: THREE.Vector3;
  span: THREE.Vector3;
  collider: RAPIER.Collider | null;
  mesh: THREE.Group;
  intact: boolean;
}

interface Shard {
  m: THREE.Mesh;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  rest: boolean;
}

/** 셔터가 올라가 있는 높이 (facility.ts와 서로 불러서 함수로) */
const openLift = () => LOW_CEIL - 0.45;
const LIGHT_GREEN = new THREE.MeshBasicMaterial({ color: 0x45e06b });
const LIGHT_RED = new THREE.MeshBasicMaterial({ color: 0xff3a2a });
const LIGHT_OFF = new THREE.MeshBasicMaterial({ color: 0x553322 });

/** 노랑·검정 빗금 (셔터 아래 끝) */
function hazardTex() {
  const cv = document.createElement('canvas');
  cv.width = 128;
  cv.height = 32;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#f2c230';
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = '#161616';
  for (let i = -2; i < 10; i++) {
    g.beginPath();
    g.moveTo(i * 16, 32);
    g.lineTo(i * 16 + 8, 32);
    g.lineTo(i * 16 + 24, 0);
    g.lineTo(i * 16 + 16, 0);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(CELL / 1.2, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Devices {
  readonly doors: Door[] = [];
  readonly glasses: Glass[] = [];
  private shards: Shard[] = [];
  private shardGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.22, 0.05, 0),
    new THREE.Vector3(0.06, 0.26, 0),
  ]);
  private shardMat = new THREE.MeshBasicMaterial({ color: 0xd8f4fa, transparent: true, opacity: 0.7, side: THREE.DoubleSide });
  private nav: Nav;
  private world: RAPIER.World;
  private group: THREE.Group;

  constructor(k: BuildKit) {
    this.nav = k.nav;
    this.world = k.world;
    this.group = k.group;
    const nav = k.nav;
    const gWalk = (x: number, z: number) => nav.walkable({ x, z, l: 0 }, true);
    const hz = hazardTex();
    const metal = new THREE.MeshLambertMaterial({ color: 0x6d7174 });
    const slat = new THREE.MeshLambertMaterial({ color: 0x4e5255 });
    const frame = new THREE.MeshLambertMaterial({ color: 0x3a3d40 });
    const glassMat = new THREE.MeshLambertMaterial({ color: 0xbfe6ef, emissive: 0x0e2a30, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const streak = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false });
    this.shardGeo.computeVertexNormals();

    for (let z = 0; z < nav.h; z++)
      for (let x = 0; x < nav.w; x++) {
        const ch = nav.gch(x, z);
        if (ch !== 'D' && ch !== 'G') continue;
        const alongZ = gWalk(x, z - 1) && gWalk(x, z + 1);
        const normal = alongZ ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        const span = alongZ ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
        const center = new THREE.Vector3(k.cx(x), 0, k.cz(z));
        const rotY = alongZ ? 0 : Math.PI / 2; // 셔터·유리 면 = 로컬 x축이 span

        if (ch === 'D') {
          // 셔터: 위아래로 움직이는 키네마틱 몸 (닫히면 길을 막음)
          const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(center.x, LOW_CEIL / 2 + openLift(), center.z));
          const hx = alongZ ? CELL / 2 - 0.05 : 0.15;
          const hzz = alongZ ? 0.15 : CELL / 2 - 0.05;
          this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, LOW_CEIL / 2, hzz).setFriction(0.6), body);
          const panel = new THREE.Group();
          const main = new THREE.Mesh(new THREE.BoxGeometry(CELL - 0.1, LOW_CEIL, 0.22), metal);
          panel.add(main);
          for (let yy = -LOW_CEIL / 2 + 0.5; yy < LOW_CEIL / 2; yy += 0.42) {
            const s = new THREE.Mesh(new THREE.BoxGeometry(CELL - 0.12, 0.05, 0.26), slat);
            s.position.y = yy;
            panel.add(s);
          }
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(CELL - 0.1, 0.3, 0.28), new THREE.MeshLambertMaterial({ map: hz }));
          stripe.position.y = -LOW_CEIL / 2 + 0.15;
          panel.add(stripe);
          panel.rotation.y = rotY;
          panel.position.set(center.x, LOW_CEIL / 2 + openLift(), center.z);
          k.group.add(panel);
          // 위 덮개 (셔터가 말려 들어가는 통) · 양옆 레일
          k.box(center.x, LOW_CEIL - 0.25, center.z, alongZ ? CELL : 0.7, 0.5, alongZ ? 0.7 : CELL, 0x4a4e52, false);
          for (const s of [-1, 1]) {
            const p = center.clone().addScaledVector(span, s * (CELL / 2 - 0.08));
            k.box(p.x, LOW_CEIL / 2, p.z, alongZ ? 0.16 : 0.4, LOW_CEIL, alongZ ? 0.4 : 0.16, frame, false);
          }
          // 레버 상자: 옆벽에, 셔터 양쪽 (어느 쪽에서 와도 닫을 수 있게)
          const levers: THREE.Vector3[] = [];
          const handles: THREE.Mesh[] = [];
          const lights: THREE.Mesh[] = [];
          for (const side of [-1, 1]) {
            const wallP = center.clone().addScaledVector(span, -(CELL / 2 - 0.08)).addScaledVector(normal, side * 1.4);
            k.box(wallP.x, 1.25, wallP.z, alongZ ? 0.14 : 0.42, 0.6, alongZ ? 0.42 : 0.14, 0xc8a12a, false);
            const hd = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.08), new THREE.MeshLambertMaterial({ color: 0x222222 }));
            hd.position.copy(wallP).addScaledVector(span, 0.14).setY(1.3);
            hd.geometry.translate(0, 0.15, 0);
            k.group.add(hd);
            const lt = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), LIGHT_GREEN);
            lt.position.copy(wallP).addScaledVector(span, 0.09).setY(1.6);
            k.group.add(lt);
            levers.push(wallP.clone().setY(1.0));
            handles.push(hd);
            lights.push(lt);
          }
          this.doors.push({
            x,
            z,
            center,
            normal,
            span,
            body,
            panel,
            levers,
            handles,
            lights,
            state: 'open',
            closedUntil: 0,
            readyAt: 0,
            h: 1,
            pushMs: 0,
            blocksNav: false,
          });
        } else {
          // 유리 칸막이: 고정 충돌체 + 얇은 유리 + 틀 + 반짝이는 줄 (있는 걸 알아보게)
          const mesh = new THREE.Group();
          const pane = new THREE.Mesh(new THREE.BoxGeometry(CELL - 0.2, LOW_CEIL - 0.1, 0.06), glassMat);
          pane.position.y = (LOW_CEIL - 0.1) / 2;
          pane.renderOrder = 3;
          mesh.add(pane);
          for (const [sx, sy, len, a] of [
            [-1.4, 1.6, 1.2, 0.7],
            [-1.0, 1.4, 0.6, 0.7],
            [1.6, 2.3, 0.9, 0.7],
          ]) {
            const st = new THREE.Mesh(new THREE.BoxGeometry(0.03, len, 0.07), streak);
            st.position.set(sx, sy, 0);
            st.rotation.z = a;
            mesh.add(st);
          }
          mesh.rotation.y = rotY;
          mesh.position.copy(center);
          k.group.add(mesh);
          // 틀 (깨져도 남음)
          k.box(center.x, 0.06, center.z, alongZ ? CELL : 0.2, 0.12, alongZ ? 0.2 : CELL, frame, false);
          k.box(center.x, LOW_CEIL - 0.08, center.z, alongZ ? CELL : 0.2, 0.16, alongZ ? 0.2 : CELL, frame, false);
          for (const s of [-1, 1]) {
            const p = center.clone().addScaledVector(span, s * (CELL / 2 - 0.08));
            k.box(p.x, LOW_CEIL / 2, p.z, alongZ ? 0.16 : 0.2, LOW_CEIL, alongZ ? 0.2 : 0.16, frame, false);
          }
          const g: Glass = { x, z, center, normal, span, collider: null, mesh, intact: false };
          this.glasses.push(g);
          this.mendGlass(g);
        }
      }
  }

  private cellKey(x: number, z: number) {
    return z * this.nav.w + x;
  }

  private glassCollider(g: Glass) {
    const alongZ = g.normal.z !== 0;
    return this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(alongZ ? CELL / 2 : 0.05, LOW_CEIL / 2, alongZ ? 0.05 : CELL / 2)
        .setTranslation(g.center.x, LOW_CEIL / 2, g.center.z)
        .setFriction(0.3),
    );
  }

  private mendGlass(g: Glass) {
    if (!g.intact) {
      g.collider = this.glassCollider(g);
      g.intact = true;
    }
    g.mesh.visible = true;
    this.nav.closed.add(this.cellKey(g.x, g.z));
  }

  /** 새 판: 문 열고 유리 새로, 파편 치움 */
  reset() {
    for (const d of this.doors) {
      d.state = 'open';
      d.closedUntil = 0;
      d.readyAt = 0;
      d.pushMs = 0;
      d.panel.visible = true;
      d.body.setEnabled(true);
      this.nav.closed.delete(this.cellKey(d.x, d.z));
      d.blocksNav = false;
    }
    for (const g of this.glasses) this.mendGlass(g);
    for (const s of this.shards) this.group.remove(s.m);
    this.shards = [];
  }

  /** p에서 가장 가까운, 쓸 수 있는 레버의 문 (range 안) */
  nearestLever(p: THREE.Vector3, range: number) {
    let best: Door | null = null;
    let bd = range;
    for (const d of this.doors) {
      if (d.state === 'broken') continue;
      for (const l of d.levers) {
        const dist = Math.hypot(l.x - p.x, l.z - p.z);
        if (dist < bd && Math.abs(p.y - 0.8) < 2.2) {
          bd = dist;
          best = d;
        }
      }
    }
    return best;
  }

  canClose(d: Door, now: number) {
    return d.state === 'open' && now >= d.readyAt;
  }

  /** 레버 당김: 셔터가 내려와 doorCloseSec 동안 막음. blockNav = AI 길찾기에서도 막을지 */
  closeDoor(d: Door, now: number, blockNav: boolean) {
    if (!this.canClose(d, now)) return false;
    d.state = 'closed';
    d.closedUntil = now + move.doorCloseSec * 1000;
    d.readyAt = now + move.doorCooldownSec * 1000;
    d.pushMs = 0;
    d.blocksNav = blockNav;
    if (blockNav) this.nav.closed.add(this.cellKey(d.x, d.z));
    return true;
  }

  /** 분쇄자가 부숨: 셔터가 날아가고 이번 판 동안 못 씀 */
  breakDoor(d: Door) {
    if (d.state === 'broken') return false;
    d.state = 'broken';
    d.panel.visible = false;
    d.body.setEnabled(false);
    this.nav.closed.delete(this.cellKey(d.x, d.z));
    // 찌그러진 셔터 조각 몇 개 (모습만)
    for (let i = 0; i < 10; i++) this.spawnShard(d.center.clone().setY(0.5 + Math.random() * 2.5), d.normal.clone().multiplyScalar((Math.random() < 0.5 ? -1 : 1) * 5), 0x6d7174, 3);
    return true;
  }

  /** 닫힌 셔터 높이 범위 안에서 셔터 면까지 거리 (몸이 셔터에 붙어 있는지) */
  pressing(d: Door, p: THREE.Vector3, r: number) {
    if (d.state !== 'closed' || d.h > 0.3) return false;
    const rel = p.clone().sub(d.center);
    return Math.abs(rel.dot(d.normal)) < r + 0.5 && Math.abs(rel.dot(d.span)) < CELL / 2;
  }

  /**
   * 유리 깨기 검사: 몸(위치·속도·반지름)이 유리로 빠르게 다가오면 깨짐. 깨진 유리 목록을 돌려줌.
   */
  checkGlass(bodies: { p: THREE.Vector3; v: THREE.Vector3; r: number }[]) {
    const out: { at: THREE.Vector3; speed: number }[] = [];
    for (const g of this.glasses) {
      if (!g.intact) continue;
      for (const b of bodies) {
        const rel = b.p.clone().sub(g.center);
        const dn = rel.dot(g.normal);
        if (Math.abs(dn) > b.r + 0.55 || Math.abs(rel.dot(g.span)) > CELL / 2 || b.p.y < -0.5 || b.p.y > LOW_CEIL) continue;
        const approach = -Math.sign(dn || 1) * b.v.dot(g.normal);
        if (approach < move.glassBreakSpeed) continue;
        this.breakGlass(g, b.p.clone().setY(Math.max(0.6, Math.min(2.5, b.p.y))), b.v);
        out.push({ at: g.center.clone().setY(1.2), speed: approach });
        break;
      }
    }
    return out;
  }

  private breakGlass(g: Glass, at: THREE.Vector3, v: THREE.Vector3) {
    g.intact = false;
    if (g.collider) this.world.removeCollider(g.collider, false);
    g.collider = null;
    g.mesh.visible = false;
    this.nav.closed.delete(this.cellKey(g.x, g.z));
    // 파편: 부딪힌 자리 중심으로 유리판 전체에서, 부딪힌 방향으로 쏟아짐
    for (let i = 0; i < 46; i++) {
      const p = g.center
        .clone()
        .addScaledVector(g.span, (Math.random() - 0.5) * (CELL - 0.4))
        .setY(0.2 + Math.random() * (LOW_CEIL - 0.4));
      p.lerp(at, Math.random() * 0.5);
      const vel = v.clone().multiplyScalar(0.35 + Math.random() * 0.45).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2.5, (Math.random() - 0.5) * 3));
      this.spawnShard(p, vel, 0, 1);
    }
  }

  private spawnShard(p: THREE.Vector3, v: THREE.Vector3, color: number, scale: number) {
    const m = new THREE.Mesh(this.shardGeo, color ? new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }) : this.shardMat);
    m.position.copy(p);
    m.scale.setScalar(scale * (0.5 + Math.random()));
    m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    this.group.add(m);
    this.shards.push({ m, v, spin: new THREE.Vector3(Math.random() * 12 - 6, Math.random() * 12 - 6, Math.random() * 12 - 6), rest: false });
    if (this.shards.length > 260) this.group.remove(this.shards.shift()!.m);
  }

  /** 물리 단계마다: 셔터 오르내리기, 시간 되면 다시 열기 */
  fixedUpdate(dt: number, now: number) {
    for (const d of this.doors) {
      if (d.state === 'broken') continue;
      if (d.state === 'closed' && now >= d.closedUntil) {
        d.state = 'open';
        if (d.blocksNav) this.nav.closed.delete(this.cellKey(d.x, d.z));
      }
      const want = d.state === 'closed' ? 0 : 1;
      const step = (move.doorSpeed * dt) / openLift();
      d.h = want < d.h ? Math.max(want, d.h - step * 1.6) : Math.min(want, d.h + step * 0.5);
      const y = LOW_CEIL / 2 + openLift() * d.h;
      d.body.setNextKinematicTranslation({ x: d.center.x, y, z: d.center.z });
      d.panel.position.y = y;
      const ready = d.state === 'open' && now >= d.readyAt;
      for (const l of d.lights) l.material = d.state === 'closed' ? LIGHT_RED : ready ? LIGHT_GREEN : LIGHT_OFF;
      for (const hd of d.handles) hd.rotation.z = d.state === 'closed' ? -1.1 : 0;
    }
  }

  /** 화면마다: 파편 날리기 */
  update(dt: number) {
    for (const s of this.shards) {
      if (s.rest) continue;
      s.v.y -= 9.8 * dt;
      s.m.position.addScaledVector(s.v, dt);
      s.m.rotation.x += s.spin.x * dt;
      s.m.rotation.y += s.spin.y * dt;
      s.m.rotation.z += s.spin.z * dt;
      const floor = this.nav.groundAt(s.m.position.x, s.m.position.z) + 0.01;
      if (s.m.position.y <= floor) {
        s.m.position.y = floor;
        if (Math.abs(s.v.y) < 1.5) {
          s.rest = true;
          s.m.rotation.set(-Math.PI / 2, 0, Math.random() * 6);
        } else {
          s.v.y *= -0.25;
          s.v.x *= 0.5;
          s.v.z *= 0.5;
        }
      }
    }
  }
}
