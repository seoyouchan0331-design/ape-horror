import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Prop } from './props';

/**
 * 7단계 술래 맵: 버려진 연구 시설 (기획서 7단계, 기준 이미지 style_guide.png · map_kit.png).
 * - 4m 격자(기획서 2.2) 위에 방과 복도를 미로처럼 배치. 배치는 새로 설계 (원작 맵을 베끼지 않음).
 * - 색: 어두운 청록 / 녹슨 주황 / 노란 비상등, 로우폴리 단색. 박스 플레이스홀더 (나중에 Blender 모델로 교체).
 * - 천장이 있어서 벽을 타고 넘어갈 수 없음 (벽 타기는 되지만 미로를 건너뛰지 못함).
 * - 환풍구(o): 낮고 좁은 통로 → 생존자만 지나감 (몬스터는 커서 못 들어감, 기획서 7장 "좁은 곳은 둔함").
 * - 높은 단(H) + 경사로(W): 아래층이 내려다보이는 난간 단.
 * - 연습장(level.ts)과 겹치지 않게 멀리(ORIGIN) 떨어진 곳에 지음.
 */

/**
 * 격자 (한 칸 = 4m). 행 = -z(북) → +z(남), 열 = -x(서) → +x(동)
 * # 벽 · . 바닥 · M 몬스터 시작 방 · S 생존자 시작 방 · o 환풍구(생존자 전용)
 * H 높은 단(1.5m) · W 경사로 (서쪽(-x)으로 올라감, 동쪽이 바닥 · 서쪽이 단)
 */
const LAYOUT = `
###############
#MMM#.....#...#
#MMM#.....o...#
#.###.###.#.###
#.....#.....#.#
###.#.#.HH..#.#
#...#...HHW...#
#.###.#.....#.#
#...o.#.###.#.#
###.###.#...#.#
#.......#.#...#
#.###.#.#.###.#
#.#SSS#...#.#.#
#...SSS.....o.#
###############
`;

export const CELL = 4;
const WALL_H = 4.5;
const HIGH_Y = 1.5;
const VENT_H = 1.4;
const VENT_W = 1.6;
/** 연습장과 떨어진 위치 */
export const ORIGIN = new THREE.Vector3(200, 0, 0);

const COLORS = {
  floor: 0x1a2a2b,
  wall: 0x22393a,
  wallDark: 0x162627,
  rust: 0x8a3f1f,
  rustLight: 0xa04a24,
  metal: 0x2c3436,
  lamp: 0xf2c94c,
  red: 0xff2a1a,
  grate: 0x111a1b,
  screen: 0x6fe0b0,
};

export type Cell = { x: number; z: number };

/** 맵 칸 그래프: AI 길찾기용 (기획서 12장 메모: 복잡한 맵에는 길 그래프 필요) */
export class Nav {
  readonly rows: string[];
  readonly w: number;
  readonly h: number;

  constructor(layout: string) {
    this.rows = layout.trim().split('\n');
    this.h = this.rows.length;
    this.w = this.rows[0].length;
  }

  ch(x: number, z: number) {
    return this.rows[z]?.[x] ?? '#';
  }

  /** 걸을 수 있는 칸인지. vent = 환풍구 포함 (생존자만) */
  walkable(x: number, z: number, vent: boolean) {
    const c = this.ch(x, z);
    return '.MSHW'.includes(c) || (vent && c === 'o');
  }

  center(x: number, z: number, out = new THREE.Vector3()) {
    const c = this.ch(x, z);
    const y = c === 'H' ? HIGH_Y : c === 'W' ? HIGH_Y / 2 : 0;
    return out.set(ORIGIN.x + (x - this.w / 2 + 0.5) * CELL, y + 0.6, ORIGIN.z + (z - this.h / 2 + 0.5) * CELL);
  }

  cellOf(p: THREE.Vector3): Cell {
    return {
      x: Math.floor((p.x - ORIGIN.x) / CELL + this.w / 2),
      z: Math.floor((p.z - ORIGIN.z) / CELL + this.h / 2),
    };
  }

  /** 이웃 칸 (단은 경사로로만 오르내림) */
  *neighbors(x: number, z: number, vent: boolean): Generator<Cell> {
    const a = this.ch(x, z);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const X = x + dx;
      const Z = z + dz;
      if (!this.walkable(X, Z, vent)) continue;
      const b = this.ch(X, Z);
      if (a === 'W' || b === 'W') {
        // 경사로: 동서 방향으로만, 서쪽은 단(H) · 동쪽은 바닥
        if (dz !== 0) continue;
        const rampX = a === 'W' ? x : X;
        const otherX = a === 'W' ? X : x;
        const other = a === 'W' ? b : a;
        if (otherX === rampX - 1 && other !== 'H') continue;
        if (otherX === rampX + 1 && other === 'H') continue;
      } else if ((a === 'H') !== (b === 'H')) continue;
      yield { x: X, z: Z };
    }
  }

  /** 한 칸에서 모든 칸까지 걸음 수 (못 가면 없음) */
  distances(from: Cell, vent: boolean) {
    const d = new Map<number, number>();
    if (!this.walkable(from.x, from.z, vent)) return d;
    const key = (c: Cell) => c.z * this.w + c.x;
    d.set(key(from), 0);
    const q = [from];
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      const dc = d.get(key(c))!;
      for (const n of this.neighbors(c.x, c.z, vent)) {
        if (d.has(key(n))) continue;
        d.set(key(n), dc + 1);
        q.push(n);
      }
    }
    return d;
  }

  key(c: Cell) {
    return c.z * this.w + c.x;
  }

  /** 가장 가까운 걸을 수 있는 칸 (벽 속·환풍구 등에 있을 때) */
  nearestWalkable(p: THREE.Vector3, vent: boolean): Cell {
    const c = this.cellOf(p);
    if (this.walkable(c.x, c.z, vent)) return c;
    let best = c;
    let bd = 1e9;
    for (let z = 0; z < this.h; z++)
      for (let x = 0; x < this.w; x++) {
        if (!this.walkable(x, z, vent)) continue;
        const d = this.center(x, z).distanceTo(p);
        if (d < bd) {
          bd = d;
          best = { x, z };
        }
      }
    return best;
  }

  /**
   * 길 찾기 (너비 우선): from → to 칸 중심점 목록 (from 칸 제외, to 칸 포함).
   * 못 가는 곳이면 갈 수 있는 칸 중 목표에 가장 가까운 칸까지 (예: 몬스터는 환풍구 입구까지).
   */
  path(fromP: THREE.Vector3, toP: THREE.Vector3, vent: boolean): THREE.Vector3[] {
    const from = this.nearestWalkable(fromP, vent);
    let to = this.cellOf(toP);
    const prev = new Map<number, number>();
    const seen = new Set<number>([this.key(from)]);
    const q: Cell[] = [from];
    let best = from;
    let bestD = this.center(from.x, from.z).distanceTo(toP);
    let found = false;
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      if (c.x === to.x && c.z === to.z) {
        found = true;
        break;
      }
      const d = this.center(c.x, c.z).distanceTo(toP);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
      for (const n of this.neighbors(c.x, c.z, vent)) {
        const k = this.key(n);
        if (seen.has(k)) continue;
        seen.add(k);
        prev.set(k, this.key(c));
        q.push(n);
      }
    }
    if (!found) to = best;
    const out: THREE.Vector3[] = [];
    let k = this.key(to);
    while (k !== this.key(from)) {
      out.push(this.center(k % this.w, Math.floor(k / this.w)));
      const p = prev.get(k);
      if (p === undefined) break;
      k = p;
    }
    return out.reverse();
  }

  /** 걸을 수 있는 모든 칸 */
  cells(vent: boolean) {
    const out: Cell[] = [];
    for (let z = 0; z < this.h; z++) for (let x = 0; x < this.w; x++) if (this.walkable(x, z, vent)) out.push({ x, z });
    return out;
  }

  /** 그 글자 칸들의 가운데 (시작 위치) */
  roomCenter(ch: string) {
    const v = new THREE.Vector3();
    let n = 0;
    for (let z = 0; z < this.h; z++)
      for (let x = 0; x < this.w; x++)
        if (this.ch(x, z) === ch) {
          v.add(this.center(x, z));
          n++;
        }
    return v.divideScalar(Math.max(1, n));
  }
}

export interface Facility {
  nav: Nav;
  monsterSpawn: THREE.Vector3;
  survivorSpawn: THREE.Vector3;
  /** 손으로 쥐고 던질 수 있는 물건 (상자 등) */
  props: Prop[];
  /** 술래 판 분위기로 (어둡게, 연습장 조명 끔) */
  enter(scene: THREE.Scene): void;
}

export function buildFacility(scene: THREE.Scene, world: RAPIER.World): Facility {
  const nav = new Nav(LAYOUT);
  const group = new THREE.Group();
  scene.add(group);
  const mats = new Map<number, THREE.MeshStandardMaterial>();
  const mat = (c: number) => {
    if (!mats.has(c)) mats.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true }));
    return mats.get(c)!;
  };
  const glow = (c: number) => new THREE.MeshBasicMaterial({ color: c });
  /** 보이는 상자 + (collide면) 고정 충돌체 */
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number | THREE.Material, collide = true, rotZ = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), typeof color === 'number' ? mat(color) : color);
    m.position.set(x, y, z);
    m.rotation.z = rotZ;
    group.add(m);
    if (collide) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rotZ));
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
          .setTranslation(x, y, z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setFriction(0.8),
      );
    }
    return m;
  };
  const W = nav.w * CELL;
  const D = nav.h * CELL;
  const cx = (x: number) => ORIGIN.x + (x - nav.w / 2 + 0.5) * CELL;
  const cz = (z: number) => ORIGIN.z + (z - nav.h / 2 + 0.5) * CELL;

  // 바닥 · 천장
  box(ORIGIN.x, -0.25, ORIGIN.z, W, 0.5, D, COLORS.floor);
  box(ORIGIN.x, WALL_H + 0.2, ORIGIN.z, W, 0.4, D, COLORS.wallDark);
  // 바닥 격자선 (4m)
  const grid = new THREE.GridHelper(Math.max(W, D), Math.max(nav.w, nav.h), 0x2c4a48, 0x22393a);
  grid.position.set(ORIGIN.x, 0.01, ORIGIN.z);
  group.add(grid);

  // 벽: 가로로 이어진 # 칸을 한 상자로 합침 (충돌체 수 줄이기) + 녹슨 띠
  for (let z = 0; z < nav.h; z++) {
    let x = 0;
    while (x < nav.w) {
      if (nav.ch(x, z) !== '#') {
        x++;
        continue;
      }
      let x2 = x;
      while (x2 + 1 < nav.w && nav.ch(x2 + 1, z) === '#') x2++;
      const len = (x2 - x + 1) * CELL;
      const mx = (cx(x) + cx(x2)) / 2;
      box(mx, WALL_H / 2, cz(z), len, WALL_H, CELL, (x + z) % 3 === 0 ? COLORS.wallDark : COLORS.wall);
      box(mx, 0.9, cz(z), len + 0.04, 0.35, CELL + 0.04, COLORS.rust, false); // 녹슨 주황 띠
      box(mx, 0.12, cz(z), len + 0.06, 0.24, CELL + 0.06, COLORS.wallDark, false); // 걸레받이
      x = x2 + 1;
    }
  }

  const neighborIs = (x: number, z: number, chars: string) => chars.includes(nav.ch(x, z));
  for (let z = 0; z < nav.h; z++) {
    for (let x = 0; x < nav.w; x++) {
      const c = nav.ch(x, z);
      const X = cx(x);
      const Z = cz(z);
      if (c === 'H') {
        // 높은 단 + 단 가장자리 난간 (경사로 쪽·단끼리는 열림)
        box(X, HIGH_Y / 2, Z, CELL, HIGH_Y, CELL, COLORS.metal);
        box(X, HIGH_Y - 0.05, Z, CELL - 0.1, 0.1, CELL - 0.1, COLORS.rust, false);
        const rail = (dx: number, dz: number) => {
          if (neighborIs(x + dx, z + dz, 'HW#')) return;
          const along = dx === 0;
          box(X + dx * (CELL / 2 - 0.05), HIGH_Y + 0.5, Z + dz * (CELL / 2 - 0.05), along ? CELL : 0.08, 0.08, along ? 0.08 : CELL, COLORS.rustLight, false);
          box(X + dx * (CELL / 2 - 0.05), HIGH_Y + 0.5, Z + dz * (CELL / 2 - 0.05), along ? CELL : 0.1, 1.0, along ? 0.1 : CELL, new THREE.MeshBasicMaterial({ visible: false }));
          for (const t of [-1.6, 0, 1.6]) box(X + dx * (CELL / 2 - 0.05) + (along ? t : 0), HIGH_Y + 0.25, Z + dz * (CELL / 2 - 0.05) + (along ? 0 : t), 0.07, 0.5, 0.07, COLORS.metal, false);
        };
        rail(1, 0);
        rail(-1, 0);
        rail(0, 1);
        rail(0, -1);
      } else if (c === 'W') {
        // 경사로: 서쪽(-x)이 높음
        const ang = Math.atan2(HIGH_Y, CELL);
        const len = Math.hypot(HIGH_Y, CELL);
        box(X, HIGH_Y / 2 - 0.12, Z, len, 0.3, CELL - 0.4, COLORS.metal, true, -ang);
        for (let i = 0; i < 5; i++) {
          const t = (i + 0.5) / 5;
          box(X + CELL / 2 - t * CELL, t * HIGH_Y + 0.05, Z, 0.12, 0.05, CELL - 0.6, COLORS.rust, false);
        }
      } else if (c === 'o') {
        // 환풍구: 양옆을 막아 좁게, 위를 낮게 (생존자만 통과)
        const alongX = neighborIs(x - 1, z, '.MSHW') || neighborIs(x + 1, z, '.MSHW');
        const side = (CELL - VENT_W) / 2;
        for (const s of [-1, 1]) {
          if (alongX) box(X, WALL_H / 2, Z + s * (VENT_W / 2 + side / 2), CELL, WALL_H, side, COLORS.wall);
          else box(X + s * (VENT_W / 2 + side / 2), WALL_H / 2, Z, side, WALL_H, CELL, COLORS.wall);
        }
        const topH = WALL_H - VENT_H;
        box(X, VENT_H + topH / 2, Z, alongX ? CELL : VENT_W, topH, alongX ? VENT_W : CELL, COLORS.wallDark);
        // 입구 철창 테두리 (보이기만)
        for (const s of [-1, 1]) {
          const ex = alongX ? X + s * (CELL / 2 - 0.05) : X;
          const ez = alongX ? Z : Z + s * (CELL / 2 - 0.05);
          box(ex, VENT_H + 0.08, ez, alongX ? 0.1 : VENT_W + 0.2, 0.16, alongX ? VENT_W + 0.2 : 0.1, COLORS.grate, false);
        }
      }
    }
  }

  // 숨을 곳·장애물 (고정): [칸 x, 칸 z, 종류, 칸 안 위치 dx, dz]
  type Kind = 'crate' | 'crateBig' | 'barrel' | 'locker' | 'terminal';
  const STATIC: [number, number, Kind, number, number][] = [
    [5, 1, 'crateBig', -0.9, -0.9], [6, 1, 'crate', 0.6, -1.2], [9, 2, 'barrel', 1.2, 1.2], [7, 2, 'terminal', 0, 1.3],
    [11, 1, 'locker', 0, -1.5], [12, 1, 'locker', 0, -1.5], [13, 2, 'crate', 1, 1],
    [1, 4, 'barrel', -1.2, -1.2], [5, 4, 'crate', 1.2, -1.2], [10, 4, 'crateBig', 0.8, -0.8],
    [7, 6, 'barrel', -1.3, 1.3], [11, 6, 'crate', 1.2, -1.2], [13, 6, 'barrel', 1.2, 1.3],
    [1, 6, 'locker', -1.5, 0], [3, 8, 'crate', -1.1, 1.1], [10, 9, 'crateBig', 1, 1], [9, 7, 'barrel', -1.2, 1.2],
    [1, 10, 'barrel', -1.2, 1.2], [5, 10, 'crate', 1.2, -1.2], [7, 10, 'terminal', 0, -1.3],
    [9, 12, 'crateBig', 1, 1], [12, 10, 'locker', 0, -1.5], [13, 12, 'barrel', 1.2, -1.2], [1, 13, 'crate', -1, 1],
    [8, 13, 'crate', 0, 1.2], [9, 13, 'barrel', 0, 1.3],
  ];
  for (const [x, z, k, dx, dz] of STATIC) {
    const X = cx(x) + dx;
    const Z = cz(z) + dz;
    if (k === 'crate') box(X, 0.55, Z, 1.1, 1.1, 1.1, COLORS.metal);
    else if (k === 'crateBig') {
      box(X, 0.8, Z, 1.6, 1.6, 1.6, COLORS.wallDark);
      box(X, 0.8, Z, 1.64, 0.2, 1.64, COLORS.rust, false);
    } else if (k === 'barrel') {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.2, 8), mat(COLORS.metal));
      m.position.set(X, 0.6, Z);
      group.add(m);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.2, 8), mat(COLORS.rust));
      band.position.set(X, 0.75, Z);
      group.add(band);
      world.createCollider(RAPIER.ColliderDesc.cylinder(0.6, 0.45).setTranslation(X, 0.6, Z).setFriction(0.8));
    } else if (k === 'locker') {
      box(X, 1.1, Z, 1.0, 2.2, 0.7, COLORS.wall);
      for (const s of [-0.25, 0.25]) box(X + s, 1.6, Z + 0.36, 0.3, 0.06, 0.02, COLORS.grate, false);
    } else if (k === 'terminal') {
      box(X, 0.5, Z, 1.2, 1.0, 0.8, COLORS.metal);
      box(X, 1.25, Z, 0.7, 0.5, 0.1, COLORS.wallDark);
      box(X, 1.25, Z + (dz < 0 ? 0.06 : -0.06), 0.55, 0.35, 0.02, glow(COLORS.screen), false);
    }
  }

  // 쥐고 던질 수 있는 작은 상자 (움직임)
  const props: Prop[] = [];
  /** 점광원은 술래 판에 들어갈 때만 켬 (연습장에서 불필요한 조명 계산 줄이기) */
  const lights: THREE.Light[] = [];
  const DYN: [number, number, number, number][] = [
    [5, 2, 0.8, 0.8], [12, 2, -0.8, 0.5], [3, 6, 0.5, -0.5], [11, 7, 0, 0], [4, 10, 0.5, 0.8], [11, 13, -0.6, -0.6], [8, 4, 0, 0],
  ];
  for (const [x, z, dx, dz] of DYN) {
    const p = new THREE.Vector3(cx(x) + dx, 0.3, cz(z) + dz);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setCcdEnabled(true).setAngularDamping(0.3));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25).setMass(5).setFriction(0.7).setRestitution(0.1), body);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 0.8, flatShading: true }));
    scene.add(mesh);
    props.push({ body, mesh, home: p.clone() });
  }

  // 조명: 천장 노란 등 (빛 기둥 느낌) + 빨간 경고등. iPad 성능 때문에 점광원은 적게
  const LAMPS: [number, number][] = [
    [2, 1], [7, 1], [12, 2], [3, 4], [9, 5], [13, 8], [5, 10], [4, 12], [10, 13], [9, 10],
  ];
  for (const [x, z] of LAMPS) {
    const X = cx(x);
    const Z = cz(z);
    box(X, WALL_H - 0.06, Z, 1.4, 0.1, 0.3, glow(COLORS.lamp), false);
    const light = new THREE.PointLight(COLORS.lamp, 22, 10, 1.6);
    light.position.set(X, WALL_H - 0.4, Z);
    lights.push(light);
    // 빛 기둥 (반투명)
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(1.6, WALL_H - 0.2, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: COLORS.lamp, transparent: true, opacity: 0.045, depthWrite: false, side: THREE.DoubleSide }),
    );
    cone.position.set(X, (WALL_H - 0.2) / 2, Z);
    group.add(cone);
  }
  const REDS: [number, number, number, number][] = [
    [1, 2, -1, 0], [13, 4, 1, 0], [6, 8, 0, 1], [8, 11, 0, 1], [13, 13, 1, 0],
  ];
  for (const [x, z, sx, sz] of REDS) {
    const X = cx(x) + sx * (CELL / 2 - 0.05);
    const Z = cz(z) + sz * (CELL / 2 - 0.05);
    box(X, 2.4, Z, sx ? 0.08 : 0.3, 0.3, sz ? 0.08 : 0.3, glow(COLORS.red), false);
    const red = new THREE.PointLight(COLORS.red, 5, 5, 1.8);
    red.position.set(X - sx * 0.4, 2.3, Z - sz * 0.4);
    lights.push(red);
  }

  const monsterSpawn = nav.roomCenter('M').setY(1.4);
  const survivorSpawn = nav.roomCenter('S').setY(0.7);

  return {
    nav,
    monsterSpawn,
    survivorSpawn,
    props,
    enter(sc: THREE.Scene) {
      for (const l of lights) group.add(l);
      // 연습장 밝은 조명을 낮추고, 어두운 청록 분위기로
      sc.traverse((o) => {
        if (o instanceof THREE.HemisphereLight) {
          o.intensity = 0.45;
          o.color.setHex(0x4a8a84);
          o.groundColor.setHex(0x050b0c);
        }
        if (o instanceof THREE.DirectionalLight) o.intensity = 0;
      });
      sc.background = new THREE.Color(0x05090a);
      sc.fog = new THREE.Fog(0x05090a, 6, 30);
    },
  };
}
