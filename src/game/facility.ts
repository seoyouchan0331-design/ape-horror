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
 * 빠르게 달리는 게임이라 길고 넓게 (사용자 피드백 "빠른 속도를 쓸 수 있는 구조, 길고 넓게"):
 * 맵 둘레를 도는 2칸(12m) 폭 순환로(직선 약 110m) + 가운데 큰 홀(42×30m, 2층 높이) + 동서남북 연결로 + 네 귀퉁이 방.
 * 위층: 홀을 둘러싼 발코니 + 북·남 긴 위층 복도, 경사로 2개로 오르내림.
 *
 * 아래층 격자 (한 칸 = CELL m). 행 = -z(북) → +z(남), 열 = -x(서) → +x(동)
 * # 벽 · . 바닥 · M 몬스터 시작 방 · S 생존자 시작 방 · o 환풍구(생존자 전용)
 * A 넓은 홀 (2층 높이로 뚫린 큰 공간, 기둥) · R/r 경사로 (RAMPS 목록에 방향)
 */
const GROUND = `
#####################
#MM.................#
#MM.................#
#..##o###...###.##..#
#..#....#...#....#..#
#..#....#...#....#..#
#..####AAAAAAA.###..#
#...RR.AAAAAAA......#
#......AAAAAAA......#
#......AAAAAAA.RR...#
#..##o#AAAAAAA.###..#
#..#....#...#....#..#
#..#....#...#....#..#
#..##.###...###o##..#
#.................SS#
#.................SS#
#####################
`;
/**
 * 위층 격자 (바닥 높이 FLOOR2). # 막힘 · . 바닥 · V 홀 위 뚫린 곳(난간) · v 경사로 위 뚫린 곳
 * 홀을 빙 둘러싼 발코니 + 위층 복도. 아래층 방·연결로 위를 지남 (진짜 2층)
 */
const UPPER = `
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
`;
/** 경사로: 아래 칸(bottom)에서 d 방향으로 두 칸 올라가 위층 칸(bottom + 2d)에 닿음. 입구는 bottom - d */
const RAMPS: { x: number; z: number; dx: number }[] = [
  { x: 4, z: 7, dx: 1 },
  { x: 16, z: 9, dx: -1 },
];

/** 한 칸 크기 (m). 4m는 빠른 이동에 좁다는 사용자 피드백 → 6m */
export const CELL = 6;
/** 위층 바닥 높이 · 바닥판 두께 · 맨 위 천장 높이 */
const FLOOR2 = 4;
const SLAB = 0.3;
const TOP = 8.5;
/** 아래층 천장 (위층 바닥판 밑면) */
const LOW_CEIL = FLOOR2 - SLAB;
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

/** 칸: x·z 격자 위치 + 층 (0 = 아래층(경사로 포함), 1 = 위층) */
export type Cell = { x: number; z: number; l: number };

/** 맵 칸 그래프: AI 길찾기용 (아래층·위층·경사로를 잇는 3D 격자) */
export class Nav {
  readonly g: string[];
  readonly u: string[];
  readonly w: number;
  readonly h: number;
  /** 경사로 칸 → [아래 칸인지, 방향] */
  private ramp = new Map<number, { bottom: boolean; r: (typeof RAMPS)[number] }>();

  constructor() {
    this.g = GROUND.trim().split('\n');
    this.u = UPPER.trim().split('\n');
    this.h = this.g.length;
    this.w = this.g[0].length;
    for (const r of RAMPS) {
      this.ramp.set(r.z * this.w + r.x, { bottom: true, r });
      this.ramp.set(r.z * this.w + r.x + r.dx, { bottom: false, r });
    }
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
    return '.MSARr'.includes(ch) || (vent && ch === 'o');
  }

  /** 칸 바닥 높이 (경사로는 칸 가운데 높이) */
  floorY(c: Cell) {
    if (c.l === 1) return FLOOR2;
    const rp = this.ramp.get(c.z * this.w + c.x);
    if (rp) return FLOOR2 * (rp.bottom ? 0.25 : 0.75);
    return 0;
  }

  center(c: Cell, out = new THREE.Vector3()) {
    return out.set(ORIGIN.x + (c.x - this.w / 2 + 0.5) * CELL, this.floorY(c) + 0.6, ORIGIN.z + (c.z - this.h / 2 + 0.5) * CELL);
  }

  cellOf(p: THREE.Vector3): Cell {
    const x = Math.floor((p.x - ORIGIN.x) / CELL + this.w / 2);
    const z = Math.floor((p.z - ORIGIN.z) / CELL + this.h / 2);
    if (this.isRamp(x, z)) return { x, z, l: 0 };
    // 아래층에 있는 몸은 천장(LOW_CEIL)에 막혀 몸 중심이 이 높이를 못 넘음
    return { x, z, l: p.y > FLOOR2 - 0.4 ? 1 : 0 };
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

export interface Facility {
  nav: Nav;
  monsterSpawn: THREE.Vector3;
  survivorSpawn: THREE.Vector3;
  /** 손으로 쥐고 던질 수 있는 물건 (상자 등) */
  props: Prop[];
  /** 술래 판 분위기로 (연습장 조명 끔, 형광등 아래 누런 실내) */
  enter(scene: THREE.Scene): void;
  /** near 근처 형광등 하나를 깜빡이기 시작. 그 등 위치를 돌려줌 (없으면 null) */
  flicker(near: THREE.Vector3): THREE.Vector3 | null;
  /** 깜빡임 진행 (매 화면) */
  updateFlicker(now: number): void;
}

export function buildFacility(scene: THREE.Scene, world: RAPIER.World): Facility {
  const nav = new Nav();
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
  /** 보이는 상자 + (collide면) 고정 충돌체. color에 재질 배열(면마다 다른 색)도 가능 */
  const box = (
    x: number, y: number, z: number, sx: number, sy: number, sz: number,
    color: number | THREE.Material | THREE.Material[], collide = true, rotZ = 0,
  ) => {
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

  // 바닥(낡은 카펫) · 맨 위 천장
  box(ORIGIN.x, -0.25, ORIGIN.z, W, 0.5, D, COLORS.carpet);
  box(ORIGIN.x, TOP + 0.2, ORIGIN.z, W, 0.4, D, COLORS.ceiling);

  // 아래층 벽 (바닥 ~ 위층 바닥판 밑) + 걸레받이 + 몰딩
  runs(
    (x, z) => nav.gch(x, z) === '#',
    (x0, x1, z) => {
      runBox(x0, x1, z, 0, LOW_CEIL, (x0 + z) % 2 === 0 ? COLORS.wall : COLORS.wall2);
      box((cx(x0) + cx(x1)) / 2, 0.1, cz(z), (x1 - x0 + 1) * CELL + 0.05, 0.2, CELL + 0.05, COLORS.base, false);
    },
  );
  // 위층 바닥판 (위는 카펫, 밑은 천장색): 홀·경사로 위만 뚫림
  const sideM = mat(COLORS.wallTop);
  const slabMats = [sideM, sideM, mat(COLORS.carpet), mat(COLORS.ceiling), sideM, sideM];
  runs((x, z) => !voidAbove(x, z), (x0, x1, z) => runBox(x0, x1, z, LOW_CEIL, FLOOR2, slabMats));
  // 위층 벽 (위층 바닥 ~ 맨 위 천장)
  runs(
    (x, z) => nav.uch(x, z) === '#',
    (x0, x1, z) => {
      runBox(x0, x1, z, FLOOR2, TOP, (x0 + z) % 2 === 0 ? COLORS.wall2 : COLORS.wall);
      box((cx(x0) + cx(x1)) / 2, FLOOR2 + 0.1, cz(z), (x1 - x0 + 1) * CELL + 0.05, 0.2, CELL + 0.05, COLORS.base, false);
    },
  );
  // 위층 천장: 위층 칸은 맨 위 천장(TOP)을 씀. 홀은 2층 높이로 뚫림

  // 난간: 위층 칸에서 뚫린 곳(홀·경사로) 쪽 가장자리. 경사로 꼭대기 입구는 열어 둠
  const rampTop = new Set(RAMPS.map((r) => `${r.x + 2 * r.dx},${r.z}`));
  const rail = (x: number, z: number, y: number, dx: number, dz: number) => {
    const along = dx === 0;
    const rx = cx(x) + dx * (CELL / 2 - 0.05);
    const rz = cz(z) + dz * (CELL / 2 - 0.05);
    box(rx, y + 0.95, rz, along ? CELL : 0.08, 0.08, along ? 0.08 : CELL, COLORS.metal, false);
    box(rx, y + 0.5, rz, along ? CELL : 0.1, 1.0, along ? 0.1 : CELL, invisible);
    for (const t of [-CELL * 0.4, 0, CELL * 0.4]) box(rx + (along ? t : 0), y + 0.47, rz + (along ? 0 : t), 0.07, 0.95, 0.07, COLORS.metal, false);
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
        rail(x, z, FLOOR2, dx, dz);
      }
    }

  // 경사로: 두 칸에 걸친 비탈 (아래층 바닥 → 위층 바닥). 옆이 뚫려 있으면 비탈 따라 난간
  for (const r of RAMPS) {
    const len = 2 * CELL;
    const ang = Math.atan2(FLOOR2, len);
    const mx = (cx(r.x) + cx(r.x + r.dx)) / 2;
    const Z = cz(r.z);
    const rot = r.dx > 0 ? ang : -ang;
    const hyp = Math.hypot(FLOOR2, len);
    box(mx, FLOOR2 / 2 - 0.15, Z, hyp, 0.3, CELL - 0.2, COLORS.carpet, true, rot);
    for (const s of [-1, 1]) {
      const open = gWalk(r.x, r.z + s) || gWalk(r.x + r.dx, r.z + s);
      const ez = Z + s * (CELL / 2 - 0.1);
      box(mx, FLOOR2 / 2 + 0.55, ez, hyp, 0.08, 0.08, COLORS.metal, false, rot);
      if (open) box(mx, FLOOR2 / 2 + 0.3, ez, hyp, 1.0, 0.12, invisible, true, rot);
    }
    // 비탈 밑은 막음 (밑으로 기어들어가 끼는 것 방지)
    const shape = new THREE.Shape();
    shape.moveTo(-len / 2, 0);
    shape.lineTo(len / 2, 0);
    shape.lineTo(r.dx > 0 ? len / 2 : -len / 2, FLOOR2 - 0.3);
    shape.closePath();
    const wedge = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: CELL - 0.4, bevelEnabled: false }), mat(COLORS.wall2));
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
        if (alongX) box(X, LOW_CEIL / 2, Z + s * (VENT_W / 2 + side / 2), CELL, LOW_CEIL, side, COLORS.wall);
        else box(X + s * (VENT_W / 2 + side / 2), LOW_CEIL / 2, Z, side, LOW_CEIL, CELL, COLORS.wall);
      }
      const topH = LOW_CEIL - VENT_H;
      box(X, VENT_H + topH / 2, Z, alongX ? CELL : VENT_W, topH, alongX ? VENT_W : CELL, COLORS.wall2);
      box(X, 0.02, Z, alongX ? CELL : VENT_W, 0.04, alongX ? VENT_W : CELL, COLORS.grate, false);
      for (const s of [-1, 1]) {
        const ex = alongX ? X + s * (CELL / 2 - 0.05) : X;
        const ez = alongX ? Z : Z + s * (CELL / 2 - 0.05);
        box(ex, VENT_H + 0.08, ez, alongX ? 0.1 : VENT_W + 0.2, 0.16, alongX ? VENT_W + 0.2 : 0.1, COLORS.grate, false);
      }
    }

  // 큰 홀 기둥: 칸 모서리에 (길 가운데를 안 막음). 2층 높이
  for (let z = 0; z < nav.h; z++)
    for (let x = 0; x < nav.w; x++) {
      const a = (X: number, Z: number) => nav.gch(X, Z) === 'A';
      if (!(a(x, z) && a(x + 1, z) && a(x, z + 1) && a(x + 1, z + 1))) continue;
      if ((x + z) % 2 !== 0) continue;
      const X = cx(x) + CELL / 2;
      const Z = cz(z) + CELL / 2;
      box(X, TOP / 2, Z, 1.2, TOP, 1.2, COLORS.pillar);
      box(X, 0.1, Z, 1.26, 0.2, 1.26, COLORS.base, false);
    }

  // 카펫 얼룩 (가끔)
  for (const c of nav.cells(false)) {
    if (nav.isRamp(c.x, c.z) || (c.x * 7 + c.z * 13 + c.l * 3) % 6 !== 0) continue;
    const st = new THREE.Mesh(new THREE.CircleGeometry(0.8 + ((c.x + c.z) % 3) * 0.4, 7), mat(COLORS.stain));
    st.rotation.x = -Math.PI / 2;
    st.position.set(cx(c.x) + ((c.x % 3) - 1) * 1.2, nav.floorY(c) + 0.012, cz(c.z) + ((c.z % 3) - 1) * 1.2);
    group.add(st);
  }

  // 형광등 판: 칸마다 둘 (가끔 꺼진 것). 아래층 칸은 낮은 천장, 홀·위층·경사로는 맨 위 천장. 인스턴스로 한 번에 그림
  const lit: THREE.Matrix4[] = [];
  const dead: THREE.Matrix4[] = [];
  for (const c of nav.cells(false)) {
    if (c.l === 0 && !voidAbove(c.x, c.z) && nav.gch(c.x, c.z) === 'o') continue;
    const y = c.l === 0 && !voidAbove(c.x, c.z) ? LOW_CEIL - 0.03 : TOP - 0.03;
    for (const off of [-1.5, 1.5]) {
      const m = new THREE.Matrix4().makeTranslation(cx(c.x) + off, y, cz(c.z));
      ((c.x * 5 + c.z * 3 + c.l + (off > 0 ? 1 : 0)) % 9 === 0 ? dead : lit).push(m);
    }
  }
  const panelGeo = new THREE.BoxGeometry(1.2, 0.05, 0.6);
  let litInst: THREE.InstancedMesh | null = null;
  for (const [list, color] of [
    [lit, COLORS.panel],
    [dead, COLORS.panelDead],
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

  // 숨을 곳·장애물 (고정): [칸 x, 칸 z, 층, 종류, 칸 안 위치 dx, dz (칸 크기에 대한 비율 -0.5~0.5)]
  // 백룸 느낌: 기둥, 쌓인 종이 상자, 서류함, 버려진 책상. 긴 순환로는 비워 둠 (달리는 길)
  type Kind = 'crate' | 'crateBig' | 'pillar' | 'locker' | 'desk';
  const STATIC: [number, number, number, Kind, number, number][] = [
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
  ];
  for (const [x, z, l, k, dx, dz] of STATIC) {
    if (!nav.walkable({ x, z, l }, false) || nav.isRamp(x, z)) continue;
    const X = cx(x) + dx * CELL;
    const Z = cz(z) + dz * CELL;
    const y0 = l === 1 ? FLOOR2 : 0;
    const ceil = l === 1 || voidAbove(x, z) ? TOP : LOW_CEIL;
    if (k === 'crate') {
      box(X, y0 + 0.45, Z, 0.9, 0.9, 0.9, COLORS.cardboard);
      box(X, y0 + 0.9, Z, 0.92, 0.04, 0.2, COLORS.base, false);
    } else if (k === 'crateBig') {
      box(X, y0 + 0.5, Z, 1.6, 1.0, 1.4, COLORS.cardboard);
      box(X + 0.15, y0 + 1.35, Z - 0.1, 1.0, 0.7, 0.9, 0xb38a52);
    } else if (k === 'pillar') {
      box(X, (y0 + ceil) / 2, Z, 0.9, ceil - y0, 0.9, COLORS.pillar);
      box(X, y0 + 0.1, Z, 0.94, 0.2, 0.94, COLORS.base, false);
    } else if (k === 'locker') {
      box(X, y0 + 0.75, Z, 0.9, 1.5, 0.7, COLORS.metal);
      for (const hh of [0.4, 0.85, 1.3]) box(X, y0 + hh, Z + 0.36, 0.3, 0.05, 0.02, COLORS.grate, false);
    } else if (k === 'desk') {
      box(X, y0 + 0.72, Z, 1.6, 0.06, 0.8, COLORS.cardboard);
      for (const sx of [-0.7, 0.7]) box(X + sx, y0 + 0.35, Z, 0.08, 0.7, 0.7, COLORS.metal);
      box(X, y0 + 0.98, Z, 0.5, 0.45, 0.45, COLORS.metal, false);
      box(X, y0 + 1.0, Z + 0.23, 0.36, 0.28, 0.02, glow(COLORS.screen), false);
    }
  }

  // 쥐고 던질 수 있는 작은 종이 상자 (움직임)
  const props: Prop[] = [];
  const DYN: [number, number, number][] = [
    [5, 4, 0], [15, 5, 0], [5, 12, 0], [15, 11, 0], [9, 6, 0], [11, 10, 0], [4, 8, 0], [10, 4, 1], [10, 12, 1],
  ];
  for (const [x, z, l] of DYN) {
    const c = nav.center({ x, z, l });
    const p = new THREE.Vector3(c.x + 0.8, c.y - 0.3, c.z + 0.8);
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
    flicker(near: THREE.Vector3) {
      if (flick) return null;
      const close = litPos.map((p, i) => [p.distanceTo(near), i]).filter(([d]) => d < 25);
      if (!close.length) return null;
      const i = close[Math.floor(Math.random() * close.length)][1];
      const now = performance.now();
      flick = { i, until: now + 400 + Math.random() * 700, next: now, on: true };
      return litPos[i];
    },
    updateFlicker(now: number) {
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
      // 형광등 아래 누런 실내: 점광원은 끄고(연습장 등 포함), 전체 조명을 밝고 따뜻하게
      sc.traverse((o) => {
        if (o instanceof THREE.PointLight) o.visible = false;
        if (o instanceof THREE.HemisphereLight) {
          o.intensity = 1.6;
          o.color.setHex(0xfff2c8);
          o.groundColor.setHex(0x8a7a4c);
        }
        if (o instanceof THREE.DirectionalLight) {
          // 위에서 내리쬐는 형광등 느낌 (그림자 없음, 면마다 밝기 차이만)
          o.intensity = 0.55;
          o.color.setHex(0xfff0c0);
          o.position.set(3, 20, 6);
        }
      });
      sc.background = new THREE.Color(0xb3a46a);
      sc.fog = new THREE.Fog(0xb3a46a, 30, 90);
    },
  };
}
