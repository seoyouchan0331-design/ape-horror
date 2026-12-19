import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Prop } from './props';
import { Devices } from './devices';

/**
 * 술래 맵 (7단계~): 격자 칸으로 그린 2층 맵을 짓는 공용 도구 + AI 길찾기 그래프.
 * - 맵 하나 = MapDef (격자 글자 그림 + 색·재질 + 놓을 물건 + 맵만의 꾸밈). 여러 맵을 미리 지어 두고 판마다 골라 씀 (8단계 C).
 * - 원작 맵을 베끼지 않고 배치는 새로 설계. 박스 플레이스홀더 스타일 (기획서: 상자 모양 유지).
 * - 천장이 있어서 벽을 타고 넘어갈 수 없음 (벽 타기는 되지만 미로를 건너뛰지 못함).
 * - 환풍구(o): 낮고 좁은 통로 → 생존자만 지나감 (몬스터는 커서 못 들어감, 기획서 7장 "좁은 곳은 둔함").
 * - iPad 성능: 점광원 없음. 형광등은 스스로 빛나는 판(한 번에 그림), 밝기는 전체 조명으로.
 * - 맵마다 연습장(level.ts)·다른 맵과 겹치지 않게 멀리(origin) 떨어진 곳에 지음.
 *
 * 아래층 격자 글자 (한 칸 = CELL m). 행 = -z(북) → +z(남), 열 = -x(서) → +x(동)
 * # 벽 · . 바닥 · M 몬스터 시작 방 · S 생존자 시작 방 · o 환풍구(생존자 전용)
 * A 넓은 홀 (위가 뚫린 2층 높이 공간, 기둥) · R/r 경사로 (ramps 목록에 방향)
 * w 얕은 물 · B 홀 안 얕은 물 (기둥) · P 깊은 풀 (바닥이 파여 있음, 남북 쪽은 완만한 비탈)
 * D 철문 (레버로 셔터 내림) · G 유리 칸막이 (부딪히면 깨짐) — 벽 줄 사이 한 칸 틈에 (devices.ts)
 * K 큰 가구 자리 (바닥만 깔림, 못 지나감 — 모양·충돌은 맵의 decorate가 만듦)
 *
 * 위층 격자 (바닥 높이 FLOOR2): # 막힘 · . 바닥 · V 아래층이 뚫린 곳(난간) · v 경사로 위 뚫린 곳
 */

/** 한 칸 크기 (m). 4m는 빠른 이동에 좁다는 사용자 피드백 → 6m */
export const CELL = 6;
/** 위층 바닥 높이 · 바닥판 두께 · 맨 위 천장 높이 */
export const FLOOR2 = 4;
const SLAB = 0.3;
export const TOP = 8.5;
/** 아래층 천장 (위층 바닥판 밑면) */
export const LOW_CEIL = FLOOR2 - SLAB;
const VENT_H = 1.4;
const VENT_W = 1.6;
/** 물 높이 (얕은 물은 바닥 0에서 이 높이까지) · 깊은 풀 깊이 · 풀 남북 비탈 길이 */
export const WATER_Y = 0.24;
export const PIT_DEPTH = 1.9;
const PIT_SLOPE = 3.6;

/** 경사로: 아래 칸(bottom)에서 dx 방향으로 두 칸 올라가 위층 칸(bottom + 2dx)에 닿음. 입구는 bottom - dx */
export type Ramp = { x: number; z: number; dx: number };
export type StaticKind =
  | 'crate'
  | 'crateBig'
  | 'pillar'
  | 'locker'
  | 'desk'
  | 'lounger'
  | 'lifeguard'
  | 'bench'
  | 'towels'
  | 'planter';
/** 숨을 곳·장애물 (고정): [칸 x, 칸 z, 층, 종류, 칸 안 위치 dx, dz (칸 크기에 대한 비율 -0.5~0.5)] */
export type StaticDef = [number, number, number, StaticKind, number, number];

export interface MapColors {
  floor: number;
  wall: number;
  wall2: number;
  wallTop: number;
  base: number;
  ceiling: number;
  panel: number;
  panelDead: number;
  metal: number;
  cardboard: number;
  pillar: number;
  grate: number;
  screen: number;
  stain: number;
}

/** 면 재질 (타일 무늬 등). userData.tile(m)이 있으면 상자 크기에 맞춰 무늬가 늘어나지 않게 반복 */
export type SurfaceMats = Partial<Record<'floor' | 'wall' | 'wall2' | 'ceiling' | 'pillar' | 'pit', THREE.Material>>;

export interface MapDef {
  id: string;
  /** 화면에 보이는 이름 */
  name: string;
  ground: string;
  upper: string;
  ramps: Ramp[];
  origin: THREE.Vector3;
  colors: MapColors;
  materials?: () => SurfaceMats;
  statics: StaticDef[];
  /** 쥐고 던질 수 있는 작은 물건 [칸 x, z, 층] */
  dyn: [number, number, number][];
  dynColors: number[];
  /** 바닥 얼룩 (낡은 카펫) */
  stains: boolean;
  /** 위층 칸에서 이 방향으로는 난간을 안 둠 ("x,z,dx,dz") — 다이빙대 끝 등 */
  openRails?: string[];
  light: { hemi: number; sky: number; ground: number; dir: number; dirColor: number; bg: number; fogNear: number; fogFar: number };
  /** 맨 위 천장 높이 (기본 TOP) */
  top?: number;
  /** 위층 가장자리 난간 (기본 있음). false = 없음 (가구 윗면에서 뛰어내릴 수 있게) */
  rails?: boolean;
  /** 천장 형광등 판 (기본 있음). false = 없음 (조명은 decorate가) */
  panels?: boolean;
  /** 이 맵의 사냥 시간 배수 (기본 1) */
  huntScale?: number;
  /** 맵마다 다른 꾸밈. 매 화면 움직이는 것이 있으면 함수를 돌려줌 */
  decorate?: (k: BuildKit) => ((now: number, dt: number) => void) | void;
}

/** 칸: x·z 격자 위치 + 층 (0 = 아래층(경사로 포함), 1 = 위층) */
export type Cell = { x: number; z: number; l: number };

const WATER_CH = 'wBP';

/** 맵 칸 그래프: AI 길찾기용 (아래층·위층·경사로를 잇는 3D 격자) */
export class Nav {
  readonly g: string[];
  readonly u: string[];
  readonly w: number;
  readonly h: number;
  readonly origin: THREE.Vector3;
  /** 깊은 풀 범위 (칸, 포함) */
  readonly pit: { x0: number; x1: number; z0: number; z1: number } | null = null;
  /** 경사로 칸 → [아래 칸인지, 방향] */
  private ramp = new Map<number, { bottom: boolean; r: Ramp }>();
  /** 지금 막힌 아래층 칸 (닫힌 철문·안 깨진 유리, z*w+x) */
  readonly closed = new Set<number>();

  constructor(readonly def: MapDef) {
    this.g = def.ground.trim().split('\n');
    this.u = def.upper.trim().split('\n');
    this.h = this.g.length;
    this.w = this.g[0].length;
    this.origin = def.origin;
    for (const r of def.ramps) {
      this.ramp.set(r.z * this.w + r.x, { bottom: true, r });
      this.ramp.set(r.z * this.w + r.x + r.dx, { bottom: false, r });
    }
    let pit: { x0: number; x1: number; z0: number; z1: number } | null = null;
    for (let z = 0; z < this.h; z++)
      for (let x = 0; x < this.w; x++) {
        if (this.gch(x, z) !== 'P') continue;
        if (!pit) pit = { x0: x, x1: x, z0: z, z1: z };
        pit.x0 = Math.min(pit.x0, x);
        pit.x1 = Math.max(pit.x1, x);
        pit.z0 = Math.min(pit.z0, z);
        pit.z1 = Math.max(pit.z1, z);
      }
    this.pit = pit;
  }

  gch(x: number, z: number) {
    return this.g[z]?.[x] ?? '#';
  }
  uch(x: number, z: number) {
    return this.u[z]?.[x] ?? '#';
  }
  isRamp(x: number, z: number) {
    return this.ramp.has(z * this.w + x);
  }

  /** 걸을 수 있는 칸인지. vent = 환풍구 포함 (생존자만) */
  walkable(c: Cell, vent: boolean) {
    if (c.x < 0 || c.z < 0 || c.x >= this.w || c.z >= this.h) return false;
    if (c.l === 1) return this.uch(c.x, c.z) === '.';
    const ch = this.gch(c.x, c.z);
    if (this.closed.has(c.z * this.w + c.x)) return false;
    return '.MSARrwBPDG'.includes(ch) || (vent && ch === 'o');
  }

  /** 세계 x·z → 칸 */
  wx(x: number) {
    return this.origin.x + (x - this.w / 2 + 0.5) * CELL;
  }
  wz(z: number) {
    return this.origin.z + (z - this.h / 2 + 0.5) * CELL;
  }

  /** 아래층 바닥 높이 (깊은 풀은 파인 바닥, 남북 가장자리는 비탈) */
  groundAt(x: number, z: number) {
    const cx = Math.floor((x - this.origin.x) / CELL + this.w / 2);
    const cz = Math.floor((z - this.origin.z) / CELL + this.h / 2);
    if (this.gch(cx, cz) !== 'P' || !this.pit) return 0;
    const z0 = this.wz(this.pit.z0) - CELL / 2;
    const z1 = this.wz(this.pit.z1) + CELL / 2;
    const d = Math.min(z - z0, z1 - z);
    return -PIT_DEPTH * Math.max(0, Math.min(1, d / PIT_SLOPE));
  }

  /** 칸 바닥 높이 (경사로는 칸 가운데 높이) */
  floorY(c: Cell) {
    if (c.l === 1) return FLOOR2;
    const rp = this.ramp.get(c.z * this.w + c.x);
    if (rp) return FLOOR2 * (rp.bottom ? 0.25 : 0.75);
    if (this.gch(c.x, c.z) === 'P') return this.groundAt(this.wx(c.x), this.wz(c.z));
    return 0;
  }

  center(c: Cell, out = new THREE.Vector3()) {
    return out.set(this.wx(c.x), this.floorY(c) + 0.6, this.wz(c.z));
  }

  cellOf(p: THREE.Vector3): Cell {
    const x = Math.floor((p.x - this.origin.x) / CELL + this.w / 2);
    const z = Math.floor((p.z - this.origin.z) / CELL + this.h / 2);
    if (this.isRamp(x, z)) return { x, z, l: 0 };
    // 아래층에 있는 몸은 천장(LOW_CEIL)에 막혀 몸 중심이 이 높이를 못 넘음
    return { x, z, l: p.y > FLOOR2 - 0.4 ? 1 : 0 };
  }

  /** 그 점이 물 칸(아래층) 위인지 */
  inWater(p: THREE.Vector3) {
    if (p.y > FLOOR2 - 0.4) return false;
    const x = Math.floor((p.x - this.origin.x) / CELL + this.w / 2);
    const z = Math.floor((p.z - this.origin.z) / CELL + this.h / 2);
    return WATER_CH.includes(this.gch(x, z));
  }

  /** 그 자리 물 깊이 (물이 아니면 0) */
  waterDepth(p: THREE.Vector3) {
    return this.inWater(p) ? WATER_Y - this.groundAt(p.x, p.z) : 0;
  }

  key(c: Cell) {
    return (c.l * this.h + c.z) * this.w + c.x;
  }
  fromKey(k: number): Cell {
    const x = k % this.w;
    const r = Math.floor(k / this.w);
    return { x, z: r % this.h, l: Math.floor(r / this.h) };
  }

  /** 이웃 칸 (경사로는 길 방향으로만 오르내림) */
  *neighbors(c: Cell, vent: boolean): Generator<Cell> {
    const here = c.l === 0 ? this.ramp.get(c.z * this.w + c.x) : undefined;
    if (here) {
      const { r, bottom } = here;
      // 아래 칸: 입구(아래층) ↔ 위 칸 / 위 칸: 아래 칸 ↔ 꼭대기(위층)
      if (bottom) {
        yield { x: c.x - r.dx, z: c.z, l: 0 };
        yield { x: c.x + r.dx, z: c.z, l: 0 };
      } else {
        yield { x: c.x - r.dx, z: c.z, l: 0 };
        yield { x: c.x + r.dx, z: c.z, l: 1 };
      }
      return;
    }
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const X = c.x + dx;
      const Z = c.z + dz;
      const rp = this.ramp.get(Z * this.w + X);
      if (rp) {
        // 경사로에는 입구(아래층) 또는 꼭대기(위층)에서만 들어감
        if (c.l === 0 && rp.bottom && X - rp.r.dx === c.x && dz === 0) yield { x: X, z: Z, l: 0 };
        if (c.l === 1 && !rp.bottom && X + rp.r.dx === c.x && dz === 0) yield { x: X, z: Z, l: 0 };
        continue;
      }
      const n = { x: X, z: Z, l: c.l };
      if (this.walkable(n, vent)) yield n;
    }
  }

  /** 한 칸에서 모든 칸까지 걸음 수 (못 가면 없음) */
  distances(from: Cell, vent: boolean) {
    const d = new Map<number, number>();
    if (!this.walkable(from, vent)) return d;
    d.set(this.key(from), 0);
    const q = [from];
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      const dc = d.get(this.key(c))!;
      for (const n of this.neighbors(c, vent)) {
        if (d.has(this.key(n))) continue;
        d.set(this.key(n), dc + 1);
        q.push(n);
      }
    }
    return d;
  }

  /** 걸을 수 있는 모든 칸 */
  cells(vent: boolean) {
    const out: Cell[] = [];
    for (let l = 0; l < 2; l++)
      for (let z = 0; z < this.h; z++) for (let x = 0; x < this.w; x++) if (this.walkable({ x, z, l }, vent)) out.push({ x, z, l });
    return out;
  }

  /** 가장 가까운 걸을 수 있는 칸 (벽 속·환풍구 등에 있을 때) */
  nearestWalkable(p: THREE.Vector3, vent: boolean): Cell {
    const c = this.cellOf(p);
    if (this.walkable(c, vent)) return c;
    let best = c;
    let bd = 1e9;
    const v = new THREE.Vector3();
    for (const n of this.cells(vent)) {
      const d = this.center(n, v).distanceTo(p);
      if (d < bd) {
        bd = d;
        best = n;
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
    const goal = this.cellOf(toP);
    const gk = this.key(goal);
    const prev = new Map<number, number>();
    const fk = this.key(from);
    const seen = new Set<number>([fk]);
    const q: Cell[] = [from];
    let best = fk;
    let bestD = this.center(from).distanceTo(toP);
    let found = false;
    const v = new THREE.Vector3();
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      const k = this.key(c);
      if (k === gk) {
        found = true;
        break;
      }
      const d = this.center(c, v).distanceTo(toP);
      if (d < bestD) {
        bestD = d;
        best = k;
      }
      for (const n of this.neighbors(c, vent)) {
        const nk = this.key(n);
        if (seen.has(nk)) continue;
        seen.add(nk);
        prev.set(nk, k);
        q.push(n);
      }
    }
    let k = found ? gk : best;
    const out: THREE.Vector3[] = [];
    while (k !== fk) {
      out.push(this.center(this.fromKey(k)));
      const p = prev.get(k);
      if (p === undefined) break;
      k = p;
    }
    return out.reverse();
  }

  /** 그 글자 칸들(아래층)의 가운데 (시작 위치) */
  roomCenter(ch: string) {
    const v = new THREE.Vector3();
    let n = 0;
    for (let z = 0; z < this.h; z++)
      for (let x = 0; x < this.w; x++)
        if (this.gch(x, z) === ch) {
          v.add(this.center({ x, z, l: 0 }));
          n++;
        }
    return v.divideScalar(Math.max(1, n));
  }
}

/** 상자 UV를 실제 크기에 맞춤 (타일 무늬가 늘어나지 않게, tile = 무늬 한 장의 크기 m) */
function worldUV(geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, tile: number) {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // BoxGeometry 면 순서: +x, -x, +y, -y, +z, -z (면마다 점 4개)
  const scale: [number, number][] = [
    [sz, sy],
    [sz, sy],
    [sx, sz],
    [sx, sz],
    [sx, sy],
    [sx, sy],
  ];
  for (let f = 0; f < 6; f++)
    for (let i = 0; i < 4; i++) {
      const j = f * 4 + i;
      uv.setXY(j, (uv.getX(j) * scale[f][0]) / tile, (uv.getY(j) * scale[f][1]) / tile);
    }
  uv.needsUpdate = true;
}

/** 맵 꾸밈 함수에 넘기는 도구 */
export interface BuildKit {
  def: MapDef;
  nav: Nav;
  world: RAPIER.World;
  scene: THREE.Scene;
  group: THREE.Group;
  mat: (c: number) => THREE.Material;
  glow: (c: number) => THREE.Material;
  invisible: THREE.Material;
  /** 보이는 상자 + (collide면) 고정 충돌체 */
  box: (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    color: number | THREE.Material | THREE.Material[],
    collide?: boolean,
    rotZ?: number,
    rotX?: number,
  ) => THREE.Mesh;
  /** 칸 중심 (세계 좌표) */
  cx: (x: number) => number;
  cz: (z: number) => number;
  /** 아래층 벽 칸을 한 줄씩 이어 붙인 목록 [x0, x1, z] */
  wallRuns: [number, number, number][];
  upperWallRuns: [number, number, number][];
}

export interface Facility {
  id: string;
  name: string;
  nav: Nav;
  monsterSpawn: THREE.Vector3;
  survivorSpawn: THREE.Vector3;
  /** 손으로 쥐고 던질 수 있는 물건 (상자 등) */
  props: Prop[];
  /** 이 맵으로 들어감 (보이게 + 맵 조명). 다른 맵은 exit */
  enter(scene: THREE.Scene): void;
  exit(): void;
  /** near 근처 형광등 하나를 깜빡이기 시작. 그 등 위치를 돌려줌 (없으면 null) */
  flicker(near: THREE.Vector3): THREE.Vector3 | null;
  /** 철문·유리 (맵 장치) */
  devices: Devices;
  /** 정전: 불이 다 꺼짐 (켜면 원래대로) */
  setDark(scene: THREE.Scene, on: boolean): void;
  readonly dark: boolean;
  /** 이 맵의 사냥 시간 배수 */
  huntScale: number;
  /** 깜빡임·물결 등 (매 화면) */
  updateFlicker(now: number, dt?: number): void;
  /** 카메라가 물속인지에 따라 화면 색 (물속이면 푸르고 뿌옇게) */
  underwaterView(scene: THREE.Scene, on: boolean): void;
}

export function buildFacility(scene: THREE.Scene, world: RAPIER.World, def: MapDef): Facility {
  const nav = new Nav(def);
  const C = def.colors;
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
  const invisible = new THREE.MeshBasicMaterial({ visible: false });
  const surf = def.materials?.() ?? {};
  const M = (k: keyof SurfaceMats, c: number) => surf[k] ?? mat(c);
  const tileOf = (m: THREE.Material | THREE.Material[]) => {
    const list = Array.isArray(m) ? m : [m];
    for (const x of list) if (x.userData.tile) return x.userData.tile as number;
    return 0;
  };

  const box: BuildKit['box'] = (x, y, z, sx, sy, sz, color, collide = true, rotZ = 0, rotX = 0) => {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const material = typeof color === 'number' ? mat(color) : color;
    const t = tileOf(material);
    if (t) worldUV(geo, sx, sy, sz, t);
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.rotation.set(rotX, 0, rotZ);
    group.add(m);
    if (collide) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, 0, rotZ));
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2)
          .setTranslation(x, y, z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setFriction(0.8),
      );
    }
    return m;
  };
  const cx = (x: number) => nav.wx(x);
  const cz = (z: number) => nav.wz(z);
  const gWalk = (x: number, z: number) => nav.walkable({ x, z, l: 0 }, true);
  const uWalk = (x: number, z: number) => nav.walkable({ x, z, l: 1 }, true);
  const voidAbove = (x: number, z: number) => 'Vv'.includes(nav.uch(x, z));

  /** 한 줄씩 같은 조건인 칸을 이어 붙여 상자 하나로 (그리기·충돌체 수 줄이기) */
  const runs = (test: (x: number, z: number) => boolean, each: (x0: number, x1: number, z: number) => void) => {
    for (let z = 0; z < nav.h; z++) {
      let x = 0;
      while (x < nav.w) {
        if (!test(x, z)) {
          x++;
          continue;
        }
        let x2 = x;
        while (x2 + 1 < nav.w && test(x2 + 1, z)) x2++;
        each(x, x2, z);
        x = x2 + 1;
      }
    }
  };
  const runBox = (x0: number, x1: number, z: number, y0: number, y1: number, color: number | THREE.Material | THREE.Material[], collide = true) =>
    box((cx(x0) + cx(x1)) / 2, (y0 + y1) / 2, cz(z), (x1 - x0 + 1) * CELL, y1 - y0, CELL, color, collide);

  const W = nav.w * CELL;
  const D = nav.h * CELL;
  const TOPV = def.top ?? TOP;
  const O = def.origin;
  // 바닥 (깊은 풀 자리는 비움) · 맨 위 천장
  runs(
    (x, z) => nav.gch(x, z) !== 'P',
    (x0, x1, z) => runBox(x0, x1, z, -0.5, 0, M('floor', C.floor)),
  );
  box(O.x, TOPV + 0.2, O.z, W, 0.4, D, M('ceiling', C.ceiling));

  // 아래층 벽 (바닥 ~ 위층 바닥판 밑) + 걸레받이
  const wallRuns: [number, number, number][] = [];
  runs(
    (x, z) => nav.gch(x, z) === '#',
    (x0, x1, z) => {
      wallRuns.push([x0, x1, z]);
      runBox(x0, x1, z, 0, LOW_CEIL, (x0 + z) % 2 === 0 ? M('wall', C.wall) : M('wall2', C.wall2));
      box((cx(x0) + cx(x1)) / 2, 0.1, cz(z), (x1 - x0 + 1) * CELL + 0.05, 0.2, CELL + 0.05, C.base, false);
    },
  );
  // 위층 바닥판 (위는 바닥, 밑은 천장색): 홀·경사로 위만 뚫림
  const sideM = mat(C.wallTop);
  const slabMats = [sideM, sideM, M('floor', C.floor), M('ceiling', C.ceiling), sideM, sideM];
  runs((x, z) => !voidAbove(x, z), (x0, x1, z) => runBox(x0, x1, z, LOW_CEIL, FLOOR2, slabMats));
  // 위층 벽 (위층 바닥 ~ 맨 위 천장)
  const upperWallRuns: [number, number, number][] = [];
  runs(
    (x, z) => nav.uch(x, z) === '#',
    (x0, x1, z) => {
      upperWallRuns.push([x0, x1, z]);
      runBox(x0, x1, z, FLOOR2, TOPV, (x0 + z) % 2 === 0 ? M('wall2', C.wall2) : M('wall', C.wall));
      box((cx(x0) + cx(x1)) / 2, FLOOR2 + 0.1, cz(z), (x1 - x0 + 1) * CELL + 0.05, 0.2, CELL + 0.05, C.base, false);
    },
  );

  // 난간: 위층 칸에서 뚫린 곳(홀·경사로) 쪽 가장자리. 경사로 꼭대기 입구는 열어 둠
  const rampTop = new Set(def.ramps.map((r) => `${r.x + 2 * r.dx},${r.z}`));
  const openRails = new Set(def.openRails ?? []);
  const rail = (x: number, z: number, y: number, dx: number, dz: number) => {
    const along = dx === 0;
    const rx = cx(x) + dx * (CELL / 2 - 0.05);
    const rz = cz(z) + dz * (CELL / 2 - 0.05);
    box(rx, y + 0.95, rz, along ? CELL : 0.08, 0.08, along ? 0.08 : CELL, C.metal, false);
    box(rx, y + 0.5, rz, along ? CELL : 0.1, 1.0, along ? 0.1 : CELL, invisible);
    for (const t of [-CELL * 0.4, 0, CELL * 0.4]) box(rx + (along ? t : 0), y + 0.47, rz + (along ? 0 : t), 0.07, 0.95, 0.07, C.metal, false);
  };
  for (let z = 0; z < nav.h; z++)
    for (let x = 0; x < nav.w; x++) {
      if (!uWalk(x, z)) continue;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        if (!voidAbove(x + dx, z + dz)) continue;
        if (rampTop.has(`${x},${z}`) && dz === 0 && nav.uch(x + dx, z) === 'v') continue;
        if (openRails.has(`${x},${z},${dx},${dz}`) || def.rails === false) continue;
        rail(x, z, FLOOR2, dx, dz);
      }
    }

  // 경사로: 두 칸에 걸친 비탈 (아래층 바닥 → 위층 바닥). 옆이 뚫려 있으면 비탈 따라 난간
  for (const r of def.ramps) {
    const len = 2 * CELL;
    const ang = Math.atan2(FLOOR2, len);
    const mx = (cx(r.x) + cx(r.x + r.dx)) / 2;
    const Z = cz(r.z);
    const rot = r.dx > 0 ? ang : -ang;
    const hyp = Math.hypot(FLOOR2, len);
    box(mx, FLOOR2 / 2 - 0.15, Z, hyp, 0.3, CELL - 0.2, M('floor', C.floor), true, rot);
    for (const s of [-1, 1]) {
      const open = gWalk(r.x, r.z + s) || gWalk(r.x + r.dx, r.z + s);
      const ez = Z + s * (CELL / 2 - 0.1);
      box(mx, FLOOR2 / 2 + 0.55, ez, hyp, 0.08, 0.08, C.metal, false, rot);
      if (open) box(mx, FLOOR2 / 2 + 0.3, ez, hyp, 1.0, 0.12, invisible, true, rot);
    }
    // 비탈 밑은 막음 (밑으로 기어들어가 끼는 것 방지)
    const shape = new THREE.Shape();
    shape.moveTo(-len / 2, 0);
    shape.lineTo(len / 2, 0);
    shape.lineTo(r.dx > 0 ? len / 2 : -len / 2, FLOOR2 - 0.3);
    shape.closePath();
    const wedge = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: CELL - 0.4, bevelEnabled: false }), mat(C.wall2));
    wedge.position.set(mx, 0, Z - (CELL - 0.4) / 2);
    group.add(wedge);
    const hx = len / 2;
    const pts = new Float32Array([
      -hx, 0, -CELL / 2 + 0.2, hx, 0, -CELL / 2 + 0.2, r.dx > 0 ? hx : -hx, FLOOR2 - 0.3, -CELL / 2 + 0.2,
      -hx, 0, CELL / 2 - 0.2, hx, 0, CELL / 2 - 0.2, r.dx > 0 ? hx : -hx, FLOOR2 - 0.3, CELL / 2 - 0.2,
    ]);
    const hull = RAPIER.ColliderDesc.convexHull(pts);
    if (hull) world.createCollider(hull.setTranslation(mx, 0, Z).setFriction(0.8));
  }

  // 환풍구 (아래층): 양옆을 막아 좁게, 위를 낮게 (생존자만 통과)
  for (let z = 0; z < nav.h; z++)
    for (let x = 0; x < nav.w; x++) {
      if (nav.gch(x, z) !== 'o') continue;
      const X = cx(x);
      const Z = cz(z);
      const alongX = !(gWalk(x, z - 1) || gWalk(x, z + 1));
      const side = (CELL - VENT_W) / 2;
      for (const s of [-1, 1]) {
        if (alongX) box(X, LOW_CEIL / 2, Z + s * (VENT_W / 2 + side / 2), CELL, LOW_CEIL, side, M('wall', C.wall));
        else box(X + s * (VENT_W / 2 + side / 2), LOW_CEIL / 2, Z, side, LOW_CEIL, CELL, M('wall', C.wall));
      }
      const topH = LOW_CEIL - VENT_H;
      box(X, VENT_H + topH / 2, Z, alongX ? CELL : VENT_W, topH, alongX ? VENT_W : CELL, M('wall2', C.wall2));
      box(X, 0.02, Z, alongX ? CELL : VENT_W, 0.04, alongX ? VENT_W : CELL, C.grate, false);
      for (const s of [-1, 1]) {
        const ex = alongX ? X + s * (CELL / 2 - 0.05) : X;
        const ez = alongX ? Z : Z + s * (CELL / 2 - 0.05);
        box(ex, VENT_H + 0.08, ez, alongX ? 0.1 : VENT_W + 0.2, 0.16, alongX ? VENT_W + 0.2 : 0.1, C.grate, false);
      }
    }

  // 큰 홀 기둥: 칸 모서리에 (길 가운데를 안 막음). 2층 높이. 물 홀(B)에도, 깊은 풀(P)에는 없음
  for (let z = 0; z < nav.h; z++)
    for (let x = 0; x < nav.w; x++) {
      const a = (X: number, Z: number) => 'AB'.includes(nav.gch(X, Z));
      if (!(a(x, z) && a(x + 1, z) && a(x, z + 1) && a(x + 1, z + 1))) continue;
      if ((x + z) % 2 !== 0) continue;
      const X = cx(x) + CELL / 2;
      const Z = cz(z) + CELL / 2;
      box(X, TOPV / 2, Z, 1.2, TOPV, 1.2, M('pillar', C.pillar));
      box(X, 0.1, Z, 1.26, 0.2, 1.26, C.base, false);
    }

  // ---- 물 (얕은 물 w·B, 깊은 풀 P) ----
  let waterTex: THREE.CanvasTexture | null = null;
  let causticTex: THREE.CanvasTexture | null = null;
  const hasWater = def.ground.split('').some((ch) => WATER_CH.includes(ch));
  if (hasWater) {
    waterTex = rippleTexture(false);
    causticTex = rippleTexture(true);
    const waterMat = new THREE.MeshLambertMaterial({
      color: 0x74d4dc,
      emissive: 0x0d3a40,
      map: waterTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    waterMat.userData.tile = 4;
    const causticMat = new THREE.MeshBasicMaterial({
      map: causticTex,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    causticMat.userData.tile = 3;
    // 얕은 물: 물 덩어리 (위·옆이 보이는 투명 상자) + 바닥의 일렁이는 빛
    runs(
      (x, z) => 'wB'.includes(nav.gch(x, z)),
      (x0, x1, z) => {
        const m = runBox(x0, x1, z, 0.005, WATER_Y, waterMat, false);
        m.renderOrder = 2;
        const c = box((cx(x0) + cx(x1)) / 2, 0.012, cz(z), (x1 - x0 + 1) * CELL, 0.004, CELL, causticMat, false);
        c.renderOrder = 1;
      },
    );
    // 깊은 풀: 파인 바닥 + 남북 비탈 + 동서 벽 + 물 덩어리
    const pit = nav.pit;
    if (pit) {
      const X0 = cx(pit.x0) - CELL / 2;
      const X1 = cx(pit.x1) + CELL / 2;
      const Z0 = cz(pit.z0) - CELL / 2;
      const Z1 = cz(pit.z1) + CELL / 2;
      const PW = X1 - X0;
      const pitM = M('pit', C.floor);
      box((X0 + X1) / 2, -PIT_DEPTH - 0.25, (Z0 + Z1) / 2, PW, 0.5, Z1 - Z0, pitM);
      const th = 0.4;
      const ang = Math.atan2(PIT_DEPTH, PIT_SLOPE);
      const L = Math.hypot(PIT_DEPTH, PIT_SLOPE);
      for (const s of [1, -1]) {
        // 북쪽(s=1): Z0에서 +z로 내려감 · 남쪽(s=-1): Z1에서 -z로 내려감
        const zTop = s > 0 ? Z0 : Z1;
        const a = s > 0 ? ang : -ang;
        const n = new THREE.Vector3(0, Math.cos(a), Math.sin(a));
        const mid = new THREE.Vector3((X0 + X1) / 2, -PIT_DEPTH / 2, zTop + (s * PIT_SLOPE) / 2).addScaledVector(n, -th / 2);
        box(mid.x, mid.y, mid.z, PW, th, L + 0.3, pitM, true, 0, a);
      }
      for (const s of [-1, 1]) {
        const X = s < 0 ? X0 - 0.25 : X1 + 0.25;
        box(X, -PIT_DEPTH / 2, (Z0 + Z1) / 2, 0.5, PIT_DEPTH, Z1 - Z0, pitM);
      }
      const pw = box((X0 + X1) / 2, (WATER_Y - PIT_DEPTH) / 2, (Z0 + Z1) / 2, PW, WATER_Y + PIT_DEPTH, Z1 - Z0, waterMat, false);
      pw.renderOrder = 2;
      const pc = box((X0 + X1) / 2, -PIT_DEPTH + 0.012, (Z0 + Z1) / 2, PW, 0.004, Z1 - Z0 - PIT_SLOPE * 2, causticMat, false);
      pc.renderOrder = 1;
    }
  }

  // 카펫 얼룩 (가끔)
  if (def.stains)
    for (const c of nav.cells(false)) {
      if (nav.isRamp(c.x, c.z) || (c.x * 7 + c.z * 13 + c.l * 3) % 6 !== 0) continue;
      const st = new THREE.Mesh(new THREE.CircleGeometry(0.8 + ((c.x + c.z) % 3) * 0.4, 7), mat(C.stain));
      st.rotation.x = -Math.PI / 2;
      st.position.set(cx(c.x) + ((c.x % 3) - 1) * 1.2, nav.floorY(c) + 0.012, cz(c.z) + ((c.z % 3) - 1) * 1.2);
      group.add(st);
    }

  // 형광등 판: 칸마다 둘 (가끔 꺼진 것). 아래층 칸은 낮은 천장, 홀·위층·경사로는 맨 위 천장. 인스턴스로 한 번에 그림
  const lit: THREE.Matrix4[] = [];
  const dead: THREE.Matrix4[] = [];
  for (const c of nav.cells(false)) {
    if (c.l === 0 && !voidAbove(c.x, c.z) && nav.gch(c.x, c.z) === 'o') continue;
    if (def.panels === false) break;
    const y = c.l === 0 && !voidAbove(c.x, c.z) ? LOW_CEIL - 0.03 : TOPV - 0.03;
    for (const off of [-1.5, 1.5]) {
      const m = new THREE.Matrix4().makeTranslation(cx(c.x) + off, y, cz(c.z));
      ((c.x * 5 + c.z * 3 + c.l + (off > 0 ? 1 : 0)) % 9 === 0 ? dead : lit).push(m);
    }
  }
  const panelGeo = new THREE.BoxGeometry(1.2, 0.05, 0.6);
  let litInst: THREE.InstancedMesh | null = null;
  for (const [list, color] of [
    [lit, C.panel],
    [dead, C.panelDead],
  ] as const) {
    const inst = new THREE.InstancedMesh(panelGeo, glow(color), list.length);
    list.forEach((m, i) => inst.setMatrixAt(i, m));
    group.add(inst);
    if (list === lit) litInst = inst;
  }
  const litPos = lit.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  /** 지금 깜빡이는 등: 번호 · 끝나는 시각 · 다음 바뀌는 시각 · 켜져 있는지 */
  let flick: { i: number; until: number; next: number; on: boolean } | null = null;
  const showPanel = (i: number, on: boolean) => {
    litInst!.setMatrixAt(i, on ? lit[i] : hidden);
    litInst!.instanceMatrix.needsUpdate = true;
  };

  // 숨을 곳·장애물 (고정)
  for (const [x, z, l, k, dx, dz] of def.statics) {
    if (!nav.walkable({ x, z, l }, false) || nav.isRamp(x, z)) continue;
    const X = cx(x) + dx * CELL;
    const Z = cz(z) + dz * CELL;
    const y0 = l === 1 ? FLOOR2 : nav.groundAt(X, Z);
    const ceil = l === 1 || voidAbove(x, z) ? TOPV : LOW_CEIL;
    if (k === 'crate') {
      box(X, y0 + 0.45, Z, 0.9, 0.9, 0.9, C.cardboard);
      box(X, y0 + 0.9, Z, 0.92, 0.04, 0.2, C.base, false);
    } else if (k === 'crateBig') {
      box(X, y0 + 0.5, Z, 1.6, 1.0, 1.4, C.cardboard);
      box(X + 0.15, y0 + 1.35, Z - 0.1, 1.0, 0.7, 0.9, 0xb38a52);
    } else if (k === 'pillar') {
      box(X, (y0 + ceil) / 2, Z, 0.9, ceil - y0, 0.9, M('pillar', C.pillar));
      box(X, y0 + 0.1, Z, 0.94, 0.2, 0.94, C.base, false);
    } else if (k === 'locker') {
      box(X, y0 + 0.75, Z, 0.9, 1.5, 0.7, C.metal);
      for (const hh of [0.4, 0.85, 1.3]) box(X, y0 + hh, Z + 0.36, 0.3, 0.05, 0.02, C.grate, false);
    } else if (k === 'desk') {
      box(X, y0 + 0.72, Z, 1.6, 0.06, 0.8, C.cardboard);
      for (const sx of [-0.7, 0.7]) box(X + sx, y0 + 0.35, Z, 0.08, 0.7, 0.7, C.metal);
      box(X, y0 + 0.98, Z, 0.5, 0.45, 0.45, C.metal, false);
      box(X, y0 + 1.0, Z + 0.23, 0.36, 0.28, 0.02, glow(C.screen), false);
    } else if (k === 'lounger') {
      // 선베드: 낮은 흰 틀 + 비스듬한 등받이 + 줄무늬 쿠션
      box(X, y0 + 0.32, Z, 0.8, 0.08, 1.5, 0xe9e6dc);
      for (const sz of [-0.65, 0.65]) for (const sx of [-0.35, 0.35]) box(X + sx, y0 + 0.15, Z + sz, 0.06, 0.3, 0.06, 0xc9c6bc, false);
      box(X, y0 + 0.37, Z + 0.1, 0.72, 0.05, 1.1, 0x3aa6b9, false);
      box(X, y0 + 0.62, Z - 0.78, 0.8, 0.08, 0.7, 0xe9e6dc, true, 0, -0.9);
      box(X, y0 + 0.64, Z - 0.74, 0.72, 0.05, 0.6, 0x3aa6b9, false, 0, -0.9);
    } else if (k === 'lifeguard') {
      // 감시탑 의자: 높은 다리 4개 + 의자 + 발판 + 빨간 구명 튜브
      for (const sx of [-0.45, 0.45]) for (const sz of [-0.4, 0.4]) box(X + sx, y0 + 0.9, Z + sz, 0.09, 1.8, 0.09, 0xf2f0ea);
      box(X, y0 + 1.8, Z, 1.0, 0.1, 0.9, 0xf2f0ea);
      box(X, y0 + 2.2, Z - 0.42, 1.0, 0.7, 0.08, 0xf2f0ea, false);
      for (const hh of [0.45, 0.9, 1.35]) box(X, y0 + hh, Z + 0.45, 0.9, 0.06, 0.12, 0xf2f0ea, false);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 6, 12), mat(0xd8322a));
      ring.position.set(X + 0.5, y0 + 1.3, Z);
      ring.rotation.y = Math.PI / 2;
      group.add(ring);
    } else if (k === 'bench') {
      box(X, y0 + 0.42, Z, 2.2, 0.08, 0.5, 0xa9845a);
      for (const sx of [-0.9, 0.9]) box(X + sx, y0 + 0.2, Z, 0.1, 0.4, 0.45, C.metal);
    } else if (k === 'towels') {
      // 수건 더미 카트
      box(X, y0 + 0.4, Z, 1.0, 0.8, 0.6, C.metal);
      const cols = [0xf4f1e8, 0x6cc2cf, 0xf4f1e8, 0xe7b04b];
      cols.forEach((c, i) => box(X + (i % 2 ? 0.05 : -0.04), y0 + 0.86 + i * 0.12, Z, 0.8, 0.11, 0.5, c, false));
    } else if (k === 'planter') {
      // 타일 화분 + 둥근 잎 덩어리
      box(X, y0 + 0.4, Z, 1.0, 0.8, 1.0, M('wall', C.wall));
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 0), mat(0x4f8a4a));
      leaf.position.set(X, y0 + 1.35, Z);
      group.add(leaf);
      const leaf2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 0), mat(0x6aa35a));
      leaf2.position.set(X + 0.35, y0 + 1.75, Z - 0.2);
      group.add(leaf2);
    }
  }

  const kit: BuildKit = { def, nav, world, scene, group, mat, glow, invisible, box, cx, cz, wallRuns, upperWallRuns };
  const tick = def.decorate?.(kit);
  const devices = new Devices(kit);

  // 쥐고 던질 수 있는 작은 물건 (움직임)
  const props: Prop[] = [];
  def.dyn.forEach(([x, z, l], i) => {
    const c = nav.center({ x, z, l });
    const p = new THREE.Vector3(c.x + 0.8, c.y - 0.3 + (WATER_CH.includes(nav.gch(x, z)) && l === 0 ? WATER_Y : 0), c.z + 0.8);
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setCcdEnabled(true).setAngularDamping(0.3));
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25).setMass(5).setFriction(0.7).setRestitution(0.1), body);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat(def.dynColors[i % def.dynColors.length]));
    mesh.visible = false;
    scene.add(mesh);
    props.push({ body, mesh, home: p.clone() });
  });

  const monsterSpawn = nav.roomCenter('M').setY(1.4);
  const survivorSpawn = nav.roomCenter('S').setY(0.7);
  const L = def.light;
  let dark = false;
  let uw = false;
  const applyFog = (sc: THREE.Scene) => {
    const c = uw ? 0x1f7d8c : dark ? 0x050403 : L.bg;
    sc.background = new THREE.Color(c);
    sc.fog = uw ? new THREE.Fog(c, 0.5, 16) : dark ? new THREE.Fog(c, 1, 22) : new THREE.Fog(c, L.fogNear, L.fogFar);
  };
  const applyLight = (sc: THREE.Scene) => {
    if (litInst) litInst.visible = !dark;
    sc.traverse((o) => {
      if (o instanceof THREE.PointLight) o.visible = false;
      if (o instanceof THREE.HemisphereLight) {
        o.intensity = dark ? 0.22 : L.hemi;
        o.color.setHex(dark ? 0x8a94b0 : L.sky);
        o.groundColor.setHex(dark ? 0x101010 : L.ground);
      }
      if (o instanceof THREE.DirectionalLight) {
        // 위에서 내리쬐는 형광등 느낌 (그림자 없음, 면마다 밝기 차이만)
        o.intensity = dark ? 0.04 : L.dir;
        o.color.setHex(L.dirColor);
        o.position.set(3, 20, 6);
      }
    });
    applyFog(sc);
  };

  return {
    devices,
    get dark() {
      return dark;
    },
    setDark(sc: THREE.Scene, on: boolean) {
      dark = on;
      applyLight(sc);
    },
    id: def.id,
    name: def.name,
    huntScale: def.huntScale ?? 1,
    nav,
    monsterSpawn,
    survivorSpawn,
    props,
    flicker(near: THREE.Vector3) {
      if (flick) return null;
      const close = litPos.map((p, i) => [p.distanceTo(near), i]).filter(([d]) => d < 25);
      if (!close.length) return null;
      const i = close[Math.floor(Math.random() * close.length)][1];
      const now = performance.now();
      flick = { i, until: now + 400 + Math.random() * 700, next: now, on: true };
      return litPos[i];
    },
    updateFlicker(now: number, dt = 1 / 60) {
      if (!group.visible) return;
      if (waterTex && causticTex) {
        const t = now / 1000;
        waterTex.offset.set(t * 0.03, t * 0.018);
        causticTex.offset.set(Math.sin(t * 0.35) * 0.2, t * 0.045);
      }
      tick?.(now, dt);
      devices.update(dt);
      if (!flick) return;
      if (now >= flick.until) {
        showPanel(flick.i, true);
        flick = null;
        return;
      }
      if (now >= flick.next) {
        flick.on = !flick.on;
        showPanel(flick.i, flick.on);
        flick.next = now + 40 + Math.random() * 110;
      }
    },
    enter(sc: THREE.Scene) {
      group.visible = true;
      for (const p of props) p.mesh.visible = true;
      dark = false;
      uw = false;
      devices.reset();
      applyLight(sc);
    },
    exit() {
      group.visible = false;
      for (const p of props) p.mesh.visible = false;
    },
    underwaterView(sc: THREE.Scene, on: boolean) {
      uw = on;
      applyFog(sc);
    },
  };
}

/** 물결 무늬 (물 표면) / 일렁이는 빛 무늬 (물 바닥) — 그림 파일 없이 캔버스로 */
function rippleTexture(caustic: boolean) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = caustic ? '#000' : '#cfeff2';
  g.fillRect(0, 0, S, S);
  // 반복되게 그리기 위해 9칸에 같은 선을 그림
  const rnd = mulberry(caustic ? 7 : 3);
  g.lineCap = 'round';
  for (let i = 0; i < (caustic ? 26 : 34); i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = (caustic ? 8 : 6) + rnd() * (caustic ? 18 : 14);
    const a0 = rnd() * Math.PI * 2;
    g.strokeStyle = caustic ? `rgba(190,255,250,${0.35 + rnd() * 0.5})` : `rgba(255,255,255,${0.35 + rnd() * 0.45})`;
    g.lineWidth = caustic ? 1.5 + rnd() * 2.5 : 1 + rnd() * 1.6;
    for (const ox of [-S, 0, S])
      for (const oy of [-S, 0, S]) {
        g.beginPath();
        g.arc(x + ox, y + oy, r, a0, a0 + 1.4 + rnd() * 2);
        g.stroke();
      }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 늘 같은 결과가 나오는 난수 (무늬가 매번 같게) */
export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ======================================================================== 맵 1: 노란 사무실 (백룸 스타일)

/**
 * 7단계 술래 맵: "백룸" 느낌의 끝없는 사무실 미로 (사용자 결정 2026-12-18: 연구 시설 → 백룸 스타일).
 * - 인터넷 공포 분위기 "백룸"(누런 벽지·낡은 카펫·형광등)만 참고.
 * - 빠르게 달리는 게임이라 길고 넓게 (사용자 피드백 "빠른 속도를 쓸 수 있는 구조, 길고 넓게"):
 *   맵 둘레를 도는 2칸(12m) 폭 순환로(직선 약 110m) + 가운데 큰 홀(42×30m, 2층 높이) + 동서남북 연결로 + 네 귀퉁이 방.
 *   위층: 홀을 둘러싼 발코니 + 북·남 긴 위층 복도, 경사로 2개로 오르내림.
 */
export const BACKROOMS: MapDef = {
  id: 'office',
  name: '노란 사무실',
  ground: `
#####################
#MM.................#
#MM.................#
#..##o###...###D##..#
#..G....G...G....#..#
#..#....#...#....#..#
#..####AAAAAAA.###..#
#...RR.AAAAAAA......#
#......AAAAAAA......#
#......AAAAAAA.RR...#
#..##o#AAAAAAA.###..#
#..#....#...#....#..#
#..#....G...G....G..#
#..##D###...###o##..#
#.................SS#
#.................SS#
#####################
`,
  upper: `
#####################
#####################
#####################
#####################
####.............####
######.........######
######.VVVVVVV.######
####vv.VVVVVVV.######
######.VVVVVVV.######
######.VVVVVVV.vv####
######.VVVVVVV.######
######.........######
####.............####
#####################
#####################
#####################
#####################
`,
  ramps: [
    { x: 4, z: 7, dx: 1 },
    { x: 16, z: 9, dx: -1 },
  ],
  origin: new THREE.Vector3(200, 0, 0),
  colors: {
    floor: 0x8a7a48,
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
  },
  // 백룸 느낌: 기둥, 쌓인 종이 상자, 서류함, 버려진 책상. 긴 순환로는 비워 둠 (달리는 길)
  statics: [
    // 네 귀퉁이 방
    [4, 4, 0, 'crateBig', -0.25, -0.25], [6, 5, 0, 'desk', 0, 0.3], [4, 5, 0, 'locker', -0.35, 0],
    [16, 4, 0, 'crateBig', 0.25, -0.25], [14, 4, 0, 'crate', 0, -0.25], [16, 5, 0, 'locker', 0.35, 0],
    [4, 12, 0, 'crateBig', -0.25, 0.25], [6, 11, 0, 'crate', 0.2, -0.2], [7, 12, 0, 'desk', 0, 0.3],
    [16, 12, 0, 'crateBig', 0.25, 0.25], [14, 12, 0, 'locker', 0, 0.35], [13, 11, 0, 'crate', -0.2, -0.2],
    // 연결로·홀
    [10, 4, 0, 'pillar', -0.3, 0], [10, 12, 0, 'pillar', 0.3, 0], [3, 8, 0, 'crate', 0, 0.3], [17, 7, 0, 'crate', 0, -0.3],
    [8, 7, 0, 'desk', 0, 0], [12, 9, 0, 'desk', 0, 0], [10, 8, 0, 'crateBig', 0, 0],
    // 순환로 바깥 모서리 (구석에 조금만)
    [19, 1, 0, 'crate', 0.25, -0.25], [1, 15, 0, 'crate', -0.25, 0.25], [19, 8, 0, 'locker', 0.35, 0], [1, 8, 0, 'locker', -0.35, 0],
    // 위층
    [4, 4, 1, 'crateBig', -0.2, 0], [16, 4, 1, 'crate', 0.2, 0], [4, 12, 1, 'locker', -0.3, 0], [16, 12, 1, 'crateBig', 0.2, 0],
    [8, 5, 1, 'desk', 0, -0.25], [12, 11, 1, 'desk', 0, 0.25], [14, 6, 1, 'crate', 0.25, 0],
  ],
  dyn: [
    [5, 4, 0], [15, 5, 0], [5, 12, 0], [15, 11, 0], [9, 6, 0], [11, 10, 0], [4, 8, 0], [10, 4, 1], [10, 12, 1],
  ],
  dynColors: [0xb38a52],
  stains: true,
  light: { hemi: 1.6, sky: 0xfff2c8, ground: 0x8a7a4c, dir: 0.55, dirColor: 0xfff0c0, bg: 0xb3a46a, fogNear: 30, fogFar: 90 },
};
