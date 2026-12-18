import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Prop } from './props';

/**
 * 7단계 술래 맵: "백룸" 느낌의 끝없는 사무실 미로 (사용자 결정 2026-12-18: 연구 시설 → 백룸 스타일).
 * - 원작 맵을 베끼지 않고 배치는 새로 설계. 인터넷 공포 분위기 "백룸"(누런 벽지·낡은 카펫·형광등)만 참고.
 * - 6m 격자 위에 방과 복도 (처음 4m → "좁다" 피드백으로 넓힘). 박스 플레이스홀더 (나중에 Blender 모델로 교체).
 * - 천장이 있어서 벽을 타고 넘어갈 수 없음 (벽 타기는 되지만 미로를 건너뛰지 못함).
 * - 환풍구(o): 낮고 좁은 통로 → 생존자만 지나감 (몬스터는 커서 못 들어감, 기획서 7장 "좁은 곳은 둔함").
 * - 높은 단(H) + 경사로(W): 아래층이 내려다보이는 난간 단.
 * - iPad 성능: 점광원 없음. 형광등은 스스로 빛나는 판(한 번에 그림), 밝기는 전체 조명으로.
 * - 연습장(level.ts)과 겹치지 않게 멀리(ORIGIN) 떨어진 곳에 지음.
 */

/**
 * 격자 (한 칸 = CELL m). 행 = -z(북) → +z(남), 열 = -x(서) → +x(동)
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

/** 한 칸 크기 (m). 4m는 빠른 이동에 좁다는 사용자 피드백 → 6m */
export const CELL = 6;
const WALL_H = 5.5;
const HIGH_Y = 1.5;
const VENT_H = 1.4;
const VENT_W = 1.6;
/** 연습장과 떨어진 위치 */
export const ORIGIN = new THREE.Vector3(200, 0, 0);

const COLORS = {
  carpet: 0x8a7a48,
  wall: 0xc9b25a,
  wall2: 0xbfa752,
  wallTop: 0xa89346,
  base: 0x5e4a2a,
  ceiling: 0xd6cc9c,
  panel: 0xfff4cf,
  panelDead: 0x8d8566,
  metal: 0x9a9277,
  cardboard: 0xa47c48,
  pillar: 0xc4ad56,
  grate: 0x3a3424,
  screen: 0x9fe0c0,
  stain: 0x7d6a36,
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
  group.visible = false; // 술래 판에 들어갈 때만 보임
  scene.add(group);
  const mats = new Map<number, THREE.Material>();
  // 램버트 재질: 스탠더드보다 가벼움 (iPad)
  const mat = (c: number) => {
    if (!mats.has(c)) mats.set(c, new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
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

  // 바닥(낡은 카펫) · 천장(텍스 타일)
  box(ORIGIN.x, -0.25, ORIGIN.z, W, 0.5, D, COLORS.carpet);
  box(ORIGIN.x, WALL_H + 0.2, ORIGIN.z, W, 0.4, D, COLORS.ceiling);
  // 천장 타일 줄눈 (2m 간격, 선 하나로 그림)
  const ceilGrid = new THREE.GridHelper(Math.max(W, D), Math.max(nav.w, nav.h) * 2, 0xb3a87a, 0xb3a87a);
  ceilGrid.position.set(ORIGIN.x, WALL_H - 0.01, ORIGIN.z);
  group.add(ceilGrid);

  // 벽: 가로로 이어진 # 칸을 한 상자로 합침 (충돌체·그리기 수 줄이기) + 걸레받이 + 위쪽 몰딩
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
      box(mx, WALL_H / 2, cz(z), len, WALL_H, CELL, (x + z) % 2 === 0 ? COLORS.wall : COLORS.wall2);
      box(mx, 0.1, cz(z), len + 0.05, 0.2, CELL + 0.05, COLORS.base, false); // 걸레받이
      box(mx, WALL_H - 0.12, cz(z), len + 0.04, 0.08, CELL + 0.04, COLORS.wallTop, false); // 몰딩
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
        // 높은 단 (카펫 깔린 단) + 단 가장자리 난간 (경사로 쪽·단끼리는 열림)
        box(X, HIGH_Y / 2, Z, CELL, HIGH_Y, CELL, COLORS.wall2);
        box(X, HIGH_Y - 0.02, Z, CELL - 0.06, 0.06, CELL - 0.06, COLORS.carpet, false);
        const rail = (dx: number, dz: number) => {
          if (neighborIs(x + dx, z + dz, 'HW#')) return;
          const along = dx === 0;
          const rx = X + dx * (CELL / 2 - 0.05);
          const rz = Z + dz * (CELL / 2 - 0.05);
          box(rx, HIGH_Y + 0.95, rz, along ? CELL : 0.08, 0.08, along ? 0.08 : CELL, COLORS.metal, false);
          box(rx, HIGH_Y + 0.5, rz, along ? CELL : 0.1, 1.0, along ? 0.1 : CELL, new THREE.MeshBasicMaterial({ visible: false }));
          for (const t of [-CELL * 0.4, 0, CELL * 0.4]) box(rx + (along ? t : 0), HIGH_Y + 0.47, rz + (along ? 0 : t), 0.07, 0.95, 0.07, COLORS.metal, false);
        };
        rail(1, 0);
        rail(-1, 0);
        rail(0, 1);
        rail(0, -1);
      } else if (c === 'W') {
        // 경사로: 서쪽(-x)이 높음
        const ang = Math.atan2(HIGH_Y, CELL);
        const len = Math.hypot(HIGH_Y, CELL);
        box(X, HIGH_Y / 2 - 0.12, Z, len, 0.3, CELL - 0.4, COLORS.carpet, true, -ang);
        for (const s of [-1, 1]) box(X, HIGH_Y / 2 + 0.05, Z + s * (CELL / 2 - 0.15), len, 0.06, 0.12, COLORS.metal, false, -ang);
      } else if (c === 'o') {
        // 환풍구: 양옆을 막아 좁게, 위를 낮게 (생존자만 통과)
        const alongX = neighborIs(x - 1, z, '.MSHW') || neighborIs(x + 1, z, '.MSHW');
        const side = (CELL - VENT_W) / 2;
        for (const s of [-1, 1]) {
          if (alongX) box(X, WALL_H / 2, Z + s * (VENT_W / 2 + side / 2), CELL, WALL_H, side, COLORS.wall);
          else box(X + s * (VENT_W / 2 + side / 2), WALL_H / 2, Z, side, WALL_H, CELL, COLORS.wall);
        }
        const topH = WALL_H - VENT_H;
        box(X, VENT_H + topH / 2, Z, alongX ? CELL : VENT_W, topH, alongX ? VENT_W : CELL, COLORS.wall2);
        // 통로 안은 어두운 철판 바닥 + 입구 테두리
        box(X, 0.02, Z, alongX ? CELL : VENT_W, 0.04, alongX ? VENT_W : CELL, COLORS.grate, false);
        for (const s of [-1, 1]) {
          const ex = alongX ? X + s * (CELL / 2 - 0.05) : X;
          const ez = alongX ? Z : Z + s * (CELL / 2 - 0.05);
          box(ex, VENT_H + 0.08, ez, alongX ? 0.1 : VENT_W + 0.2, 0.16, alongX ? VENT_W + 0.2 : 0.1, COLORS.grate, false);
        }
      } else if (c !== '#') {
        // 카펫 얼룩 (가끔)
        if ((x * 7 + z * 13) % 5 === 0) {
          const st = new THREE.Mesh(new THREE.CircleGeometry(0.6 + ((x + z) % 3) * 0.3, 7), mat(COLORS.stain));
          st.rotation.x = -Math.PI / 2;
          st.position.set(X + ((x % 3) - 1) * 0.8, (c === 'H' ? HIGH_Y : 0) + 0.012, Z + ((z % 3) - 1) * 0.8);
          group.add(st);
        }
      }
    }
  }

  // 형광등 판: 걸을 수 있는 칸마다 하나 (가끔 꺼진 것). 인스턴스로 한 번에 그림 → 가벼움
  const lit: THREE.Matrix4[] = [];
  const dead: THREE.Matrix4[] = [];
  for (const cell of nav.cells(false)) {
    if (nav.ch(cell.x, cell.z) === 'o') continue;
    for (const off of [-1.5, 1.5]) {
      const m = new THREE.Matrix4().makeTranslation(cx(cell.x) + off, WALL_H - 0.03, cz(cell.z));
      ((cell.x * 5 + cell.z * 3 + (off > 0 ? 1 : 0)) % 9 === 0 ? dead : lit).push(m);
    }
  }
  const panelGeo = new THREE.BoxGeometry(1.2, 0.05, 0.6);
  for (const [list, color] of [
    [lit, COLORS.panel],
    [dead, COLORS.panelDead],
  ] as const) {
    const inst = new THREE.InstancedMesh(panelGeo, glow(color), list.length);
    list.forEach((m, i) => inst.setMatrixAt(i, m));
    group.add(inst);
  }

  // 숨을 곳·장애물 (고정): [칸 x, 칸 z, 종류, 칸 안 위치 dx, dz]
  // 백룸 느낌: 기둥, 쌓인 종이 상자, 서류함, 버려진 책상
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
    // 칸 안 위치는 4m 칸 기준으로 적었으니 칸 크기에 맞춰 늘림
    const X = cx(x) + (dx * CELL) / 4;
    const Z = cz(z) + (dz * CELL) / 4;
    if (k === 'crate') {
      box(X, 0.45, Z, 0.9, 0.9, 0.9, COLORS.cardboard);
      box(X, 0.9, Z, 0.92, 0.04, 0.2, COLORS.base, false); // 테이프
    } else if (k === 'crateBig') {
      // 종이 상자 더미
      box(X, 0.5, Z, 1.6, 1.0, 1.4, COLORS.cardboard);
      box(X + 0.15, 1.35, Z - 0.1, 1.0, 0.7, 0.9, 0xb38a52);
    } else if (k === 'barrel') {
      // 네모 기둥 (바닥~천장): 시야를 가림
      box(X, WALL_H / 2, Z, 0.8, WALL_H, 0.8, COLORS.pillar);
      box(X, 0.1, Z, 0.84, 0.2, 0.84, COLORS.base, false);
    } else if (k === 'locker') {
      // 서류함
      box(X, 0.75, Z, 0.9, 1.5, 0.7, COLORS.metal);
      for (const h of [0.4, 0.85, 1.3]) box(X, h, Z + 0.36, 0.3, 0.05, 0.02, COLORS.grate, false);
    } else if (k === 'terminal') {
      // 버려진 책상 + 낡은 모니터
      box(X, 0.72, Z, 1.6, 0.06, 0.8, COLORS.cardboard);
      for (const sx of [-0.7, 0.7]) box(X + sx, 0.35, Z, 0.08, 0.7, 0.7, COLORS.metal);
      box(X, 0.98, Z, 0.5, 0.45, 0.45, COLORS.metal, false);
      box(X, 1.0, Z + (dz < 0 ? 0.23 : -0.23), 0.36, 0.28, 0.02, glow(COLORS.screen), false);
    }
  }

  // 쥐고 던질 수 있는 작은 종이 상자 (움직임)
  const props: Prop[] = [];
  const DYN: [number, number, number, number][] = [
    [5, 2, 0.8, 0.8], [12, 2, -0.8, 0.5], [3, 6, 0.5, -0.5], [11, 7, 0, 0], [4, 10, 0.5, 0.8], [11, 13, -0.6, -0.6], [8, 4, 0, 0],
  ];
  for (const [x, z, dx, dz] of DYN) {
    const p = new THREE.Vector3(cx(x) + (dx * CELL) / 4, 0.3, cz(z) + (dz * CELL) / 4);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setCcdEnabled(true).setAngularDamping(0.3));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25).setMass(5).setFriction(0.7).setRestitution(0.1), body);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat(0xb38a52));
    scene.add(mesh);
    props.push({ body, mesh, home: p.clone() });
  }

  const monsterSpawn = nav.roomCenter('M').setY(1.4);
  const survivorSpawn = nav.roomCenter('S').setY(0.7);

  return {
    nav,
    monsterSpawn,
    survivorSpawn,
    props,
    enter(sc: THREE.Scene) {
      group.visible = true;
      // 형광등 아래 누런 실내: 점광원은 끄고(연습장 등 포함), 전체 조명을 밝고 따뜻하게
      sc.traverse((o) => {
        if (o instanceof THREE.PointLight) o.visible = false;
        if (o instanceof THREE.HemisphereLight) {
          o.intensity = 1.6;
          o.color.setHex(0xfff2c8);
          o.groundColor.setHex(0x6b5a32);
        }
        if (o instanceof THREE.DirectionalLight) {
          // 위에서 내리쬐는 형광등 느낌 (그림자 없음, 면마다 밝기 차이만)
          o.intensity = 0.55;
          o.color.setHex(0xfff0c0);
          o.position.set(3, 20, 6);
        }
      });
      sc.background = new THREE.Color(0xb3a46a);
      sc.fog = new THREE.Fog(0xb3a46a, 20, 60);
    },
  };
}
