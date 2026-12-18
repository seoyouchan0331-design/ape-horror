import * as THREE from 'three';
import { CELL, FLOOR2, LOW_CEIL, PIT_DEPTH, TOP, WATER_Y, mulberry, type BuildKit, type MapDef } from './facility';

/**
 * 8단계 C 새 맵: "물에 잠긴 수영장" (사용자 요청 "신규맵 만들어줘. 수준 높게").
 * - 인터넷 공포 분위기 "풀룸"(끝없는 하얀 타일·얕은 물·밝고 텅 빈 실내)만 참고, 배치는 새로 설계.
 * - 물: 얕은 물(w)은 달리면 느려짐(물 저항) → 빠른 마른 길(바깥 순환로) vs 짧은 물길 선택.
 *   가운데 큰 홀 한가운데 깊은 풀(P, 1.9m): 물속에 잠긴 생존자는 멀리서 안 보임. 남북은 완만한 비탈로 걸어 나옴.
 * - 위층 발코니에서 풀 위로 튀어나온 다이빙대 (4m 높이에서 뛰어내려 도망).
 * - 북쪽 물 갤러리·남쪽 라운지는 2층 높이로 뚫려 있고 천장에 긴 채광창.
 * - 몬스터는 북서쪽 기계실(M), 생존자는 남동쪽 탈의실(S)에서 시작.
 */

/** 타일 무늬 재질 (n×n 타일, 줄눈, 타일마다 살짝 다른 색). size = 무늬 한 장이 덮는 크기(m) */
function tileMat(base: string, grout: string, n: number, size: number, vary = 0.05, accent?: (i: number, j: number) => string | null) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = grout;
  g.fillRect(0, 0, S, S);
  const rnd = mulberry(n * 31 + base.length);
  const c = new THREE.Color(base);
  const step = S / n;
  const gw = Math.max(1.5, step * 0.06);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const a = accent?.(i, j);
      const k = 1 + (rnd() - 0.5) * vary * 2;
      g.fillStyle = a ?? `rgb(${Math.min(255, c.r * 255 * k)},${Math.min(255, c.g * 255 * k)},${Math.min(255, c.b * 255 * k)})`;
      g.fillRect(i * step + gw / 2, j * step + gw / 2, step - gw, step - gw);
      // 유약 반짝임 (타일 윗부분 밝게)
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(i * step + gw / 2, j * step + gw / 2, step - gw, (step - gw) * 0.35);
    }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshLambertMaterial({ map: t });
  m.userData.tile = size;
  return m;
}

/** 글자 판 (벽 표지) */
function signMat(text: string, bg: string, fg: string) {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.strokeStyle = fg;
  g.lineWidth = 8;
  g.strokeRect(10, 10, 492, 108);
  g.fillStyle = fg;
  g.font = 'bold 64px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshLambertMaterial({ map: t });
}

/** 맵만의 꾸밈: 벽 띠 타일, 홀 기둥 들보, 다이빙대, 사다리, 레인 줄, 채광창, 표지 */
function decorate(k: BuildKit) {
  const { box, nav, cx, cz, group, mat, glow } = k;
  const TEAL = 0x2b9bb0;
  const DEEP = 0x1f6f80;

  // 1) 벽 띠: 허리 높이 청록 타일 줄 (아래층·위층 벽)
  const band = tileMat('#2b9bb0', '#1d6f7e', 8, 2, 0.08);
  for (const [x0, x1, z] of k.wallRuns) {
    const w = (x1 - x0 + 1) * CELL + 0.04;
    box((cx(x0) + cx(x1)) / 2, 1.15, cz(z), w, 0.22, CELL + 0.04, band, false);
    box((cx(x0) + cx(x1)) / 2, 1.32, cz(z), w, 0.05, CELL + 0.04, DEEP, false);
  }
  for (const [x0, x1, z] of k.upperWallRuns) {
    box((cx(x0) + cx(x1)) / 2, FLOOR2 + 1.15, cz(z), (x1 - x0 + 1) * CELL + 0.04, 0.22, CELL + 0.04, band, false);
  }

  // 2) 홀 기둥 사이 들보 (천장 아래 아치 느낌): 기둥 규칙은 facility.ts와 같음
  const pillars = new Set<string>();
  for (let z = 0; z < nav.h; z++)
    for (let x = 0; x < nav.w; x++) {
      const a = (X: number, Z: number) => 'AB'.includes(nav.gch(X, Z));
      if (a(x, z) && a(x + 1, z) && a(x, z + 1) && a(x + 1, z + 1) && (x + z) % 2 === 0) pillars.add(`${x},${z}`);
    }
  for (const key of pillars) {
    const [x, z] = key.split(',').map(Number);
    const X = cx(x) + CELL / 2;
    const Z = cz(z) + CELL / 2;
    for (const [dx, dz] of [
      [2, 0],
      [0, 2],
    ])
      if (pillars.has(`${x + dx},${z + dz}`)) {
        const len = 2 * CELL;
        box(X + (dx * CELL) / 2, TOP - 0.5, Z + (dz * CELL) / 2, dx ? len : 0.7, 0.9, dz ? len : 0.7, 0xe6eef0, false);
        box(X + (dx * CELL) / 2, TOP - 0.98, Z + (dz * CELL) / 2, dx ? len : 0.74, 0.08, dz ? len : 0.74, TEAL, false);
      }
    // 기둥 아래 청록 띠
    box(X, 1.15, Z, 1.26, 0.22, 1.26, TEAL, false);
  }

  let lanesRef: THREE.InstancedMesh | null = null;
  const pit = nav.pit;
  if (pit) {
    const X0 = cx(pit.x0) - CELL / 2;
    const X1 = cx(pit.x1) + CELL / 2;
    const Z0 = cz(pit.z0) - CELL / 2;
    const Z1 = cz(pit.z1) + CELL / 2;
    const Zm = (Z0 + Z1) / 2;

    // 3) 풀 바닥 레인 선 (짙은 파랑) + 동서 벽 위 테두리
    for (const t of [-1, 0, 1]) box((X0 + X1) / 2, -PIT_DEPTH + 0.01, Zm + t * 2.2, X1 - X0 - 4, 0.01, 0.3, DEEP, false);
    for (const t of [-1, 0, 1]) for (const s of [-1, 1]) box(s < 0 ? X0 + 1.2 : X1 - 1.2, -PIT_DEPTH + 0.01, Zm + t * 2.2, 0.3, 0.01, 1.4, DEEP, false);

    // 4) 사다리 (동서 벽): 손잡이 두 줄 + 발판
    for (const s of [-1, 1]) {
      const X = s < 0 ? X0 + 0.12 : X1 - 0.12;
      for (const zz of [-1.6, 1.6]) {
        for (const r of [-0.3, 0.3]) {
          box(X, -0.5, Zm + zz + r, 0.06, 2.2, 0.06, 0xd8dee0, false);
          box(X - s * 0.25, 0.6, Zm + zz + r, 0.5, 0.06, 0.06, 0xd8dee0, false);
          box(X - s * 0.5, 0.3, Zm + zz + r, 0.06, 0.6, 0.06, 0xd8dee0, false);
        }
        for (const hh of [-1.4, -0.9, -0.4]) box(X, hh, Zm + zz, 0.14, 0.05, 0.6, 0xd8dee0, false);
      }
    }

    // 5) 레인 줄 (빨강·하양 부표가 물 위에 떠 있음, 살짝 출렁임)
    const segs = Math.floor((X1 - X0) / 0.5);
    const lanes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.09, 0.42, 8).rotateZ(Math.PI / 2), new THREE.MeshLambertMaterial(), segs * 2);
    const m4 = new THREE.Matrix4();
    const red = new THREE.Color(0xd8322a);
    const white = new THREE.Color(0xf4f4ee);
    const blue = new THREE.Color(0x2e5fd0);
    let n = 0;
    for (const zz of [Zm - 1.1, Zm + 1.1])
      for (let i = 0; i < segs; i++) {
        m4.makeTranslation(X0 + 0.25 + i * 0.5, WATER_Y, zz);
        lanes.setMatrixAt(n, m4);
        lanes.setColorAt(n, i < 6 || i >= segs - 6 ? red : i % 2 ? white : blue);
        n++;
      }
    group.add(lanes);
    lanesRef = lanes;
    for (const zz of [Zm - 1.1, Zm + 1.1]) box((X0 + X1) / 2, WATER_Y, zz, X1 - X0, 0.02, 0.02, 0x888888, false);

    // 6) 다이빙대: 위층 발코니에서 튀어나온 부두(openRails 자리) 끝에 판 하나 더
    for (const r of k.def.openRails ?? []) {
      const [x, z, , dz] = r.split(',').map(Number);
      const edge = cz(z) + (dz * CELL) / 2;
      const X = cx(x);
      box(X, FLOOR2 + 0.22, edge + dz * 1.4, 0.8, 0.1, 3.0, 0x3aa6b9);
      box(X, FLOOR2 + 0.29, edge + dz * 1.4, 0.82, 0.02, 3.0, 0xe9f6f8, false);
      box(X, FLOOR2 + 0.1, edge - dz * 0.2, 0.9, 0.2, 0.8, 0xd5dcdc);
      // 양옆 손잡이 (끝까지는 안 감)
      for (const s of [-1, 1]) {
        box(X + s * 0.6, FLOOR2 + 0.95, edge - dz * 1.2, 0.06, 0.06, 2.0, 0xd8dee0, false);
        box(X + s * 0.6, FLOOR2 + 0.47, edge - dz * 0.25, 0.06, 0.95, 0.06, 0xd8dee0, false);
      }
      // 다이빙대 밑 표지
      const sg = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.28), signMat('수심 1.9m', '#f4fbfb', '#1f6f80'));
      sg.position.set(X, FLOOR2 - 0.15, edge + dz * 0.02);
      if (dz < 0) sg.rotation.y = Math.PI;
      group.add(sg);
    }
  }

  // 7) 채광창: 2층 높이로 뚫린 갤러리·라운지·홀 천장에 긴 빛 판
  const sky = glow(0xeefcff);
  const frame = mat(0xc9d3d4);
  const voids: { x0: number; x1: number; z: number }[] = [];
  for (let z = 0; z < nav.h; z++) {
    let x = 0;
    while (x < nav.w) {
      if (nav.uch(x, z) !== 'V') {
        x++;
        continue;
      }
      let x2 = x;
      while (x2 + 1 < nav.w && nav.uch(x2 + 1, z) === 'V') x2++;
      voids.push({ x0: x, x1: x2, z });
      x = x2 + 1;
    }
  }
  for (const v of voids) {
    const len = (v.x1 - v.x0 + 1) * CELL - 1.2;
    const X = (cx(v.x0) + cx(v.x1)) / 2;
    const Z = cz(v.z);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.04, 1.6), sky);
    m.position.set(X, TOP - 0.02, Z);
    group.add(m);
    for (const s of [-1, 1]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(len + 0.2, 0.3, 0.14), frame);
      f.position.set(X, TOP - 0.15, Z + s * 0.87);
      group.add(f);
    }
  }

  // 8) 벽 표지 (안내판): 갤러리 북쪽 벽, 라운지 남쪽 벽
  const signs: [string, number, number, number][] = [
    ['뛰지 마시오', 11, 0, 1],
    ['샤워 후 입수', 11, 18, -1],
  ];
  for (const [text, x, z, dz] of signs) {
    if (nav.gch(x, z) !== '#') continue;
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), signMat(text, '#f4fbfb', '#c0392b'));
    sg.position.set(cx(x), 2.6, cz(z) + dz * (CELL / 2 + 0.02));
    if (dz < 0) sg.rotation.y = Math.PI;
    group.add(sg);
  }

  // 9) 아래층 천장 환기구 (낮은 천장 방에 가끔): 어두운 격자
  const grate = mat(0x9aa6a8);
  for (const c of nav.cells(false)) {
    if (c.l !== 0 || 'Vv'.includes(nav.uch(c.x, c.z)) || (c.x * 3 + c.z * 5) % 7 !== 0) continue;
    const g = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.03, 0.9), grate);
    g.position.set(cx(c.x), LOW_CEIL - 0.02, cz(c.z) + 1.6);
    group.add(g);
  }

  // 물 위 레인 줄 출렁임
  return (now: number) => {
    if (lanesRef) lanesRef.position.y = Math.sin(now / 900) * 0.025;
  };
}

export const POOLROOMS: MapDef = {
  id: 'pool',
  name: '물에 잠긴 수영장',
  ground: `
#######################
#MMM#wwwwwwwwwwwww#...#
#MMM.wwwwwwwwwwwww....#
#...#wwwwwwwwwwwww#...#
#.###.###o###o###.###.#
#.#.....#.....#.....#.#
#.#.ww..#.....#..ww.#.#
#.#.....AAAAAAA.....#.#
#...RR.ABBBBBBBA.RR...#
#.#....ABPPPPPBA....#.#
#.#....ABPPPPPBA....#.#
#.#....ABBBBBBBA....#.#
#.#.ww..AAAAAAA..ww.#.#
#.#.....#.....#.....#.#
#.###.###o###o###.###.#
#...#....wwwww....#...#
#...o....wwwww.....SSS#
#...#....wwwww....#SSS#
#######################
`,
  upper: `
#######################
#####VVVVVVVVVVVVV#####
#####VVVVVVVVVVVVV#####
#####VVVVVVVVVVVVV#####
#######################
#######################
######...........######
######..VVV.VVV..######
####vv.VVVV.VVVV.vv####
######.VVVVVVVVV.######
######.VVVVVVVVV.######
######.VVVVVVVVV.######
######..VVVVVVV..######
######...........######
#######################
#####VVVVVVVVVVVVV#####
#####VVVVVVVVVVVVV#####
#####VVVVVVVVVVVVV#####
#######################
`,
  ramps: [
    { x: 4, z: 8, dx: 1 },
    { x: 18, z: 8, dx: -1 },
  ],
  origin: new THREE.Vector3(-230, 0, 0),
  openRails: ['11,8,0,1'],
  colors: {
    floor: 0xe9e4d6,
    wall: 0xf2f4f1,
    wall2: 0xe6eef0,
    wallTop: 0xd5dcdc,
    base: 0x2f7f8e,
    ceiling: 0xeef2f2,
    panel: 0xf4fdff,
    panelDead: 0x9aa6a8,
    metal: 0xb9c2c4,
    cardboard: 0xd9cdb0,
    pillar: 0xe6eef0,
    grate: 0x2b3a3d,
    screen: 0x9fe0c0,
    stain: 0xd0cabb,
  },
  materials: () => ({
    floor: tileMat('#e9e4d6', '#b9b2a2', 4, 2, 0.04),
    wall: tileMat('#f2f4f1', '#c4cccc', 8, 2, 0.03),
    wall2: tileMat('#e6eef0', '#b9c6c9', 8, 2, 0.03),
    ceiling: tileMat('#eef2f2', '#cfd6d6', 2, 2, 0.02),
    pillar: tileMat('#e6eef0', '#9fb3b6', 8, 2, 0.03, (i) => (i === 0 ? '#7fc4cf' : null)),
    pit: tileMat('#8fd3dc', '#5aa7b3', 4, 2, 0.06),
  }),
  statics: [
    // 기계실 (몬스터 시작)·탈의실 (생존자 시작)
    [1, 1, 0, 'locker', -0.3, -0.3], [3, 3, 0, 'crateBig', 0.2, 0.2], [2, 1, 0, 'locker', 0, -0.35],
    [21, 17, 0, 'locker', 0.35, 0.3], [20, 17, 0, 'locker', 0, 0.35], [20, 15, 0, 'bench', 0, -0.3], [19, 1, 0, 'bench', 0, -0.3],
    // 물 갤러리 기둥 줄 (2층 높이)
    [7, 2, 0, 'pillar', 0, 0], [11, 2, 0, 'pillar', 0, 0], [15, 2, 0, 'pillar', 0, 0],
    // 서쪽·동쪽 날개 (작은 온탕 방)
    [3, 5, 0, 'bench', 0.2, -0.3], [7, 5, 0, 'planter', 0.3, -0.3], [19, 6, 0, 'planter', 0.3, 0.2], [16, 5, 0, 'bench', 0, -0.3],
    [3, 13, 0, 'planter', -0.3, 0.3], [6, 13, 0, 'bench', 0, 0.3], [19, 13, 0, 'bench', 0, 0.3], [15, 12, 0, 'towels', -0.2, 0.2],
    [5, 10, 0, 'lounger', 0, 0], [17, 10, 0, 'lounger', 0, 0], [4, 11, 0, 'towels', -0.3, 0],
    // 북·남 광장
    [9, 5, 0, 'planter', -0.3, -0.3], [13, 5, 0, 'planter', 0.3, -0.3], [11, 6, 0, 'bench', 0, -0.1],
    [9, 13, 0, 'planter', -0.3, 0.3], [13, 13, 0, 'planter', 0.3, 0.3],
    // 큰 홀: 감시탑 의자 (물 안), 선베드 줄
    [8, 9, 0, 'lifeguard', 0, 0.35], [14, 10, 0, 'lifeguard', 0, -0.35],
    [9, 7, 0, 'lounger', 0, -0.2], [10, 7, 0, 'lounger', 0, -0.2], [12, 7, 0, 'lounger', 0, -0.2], [13, 7, 0, 'lounger', 0, -0.2],
    [9, 12, 0, 'lounger', 0, 0.2], [13, 12, 0, 'lounger', 0, 0.2], [11, 12, 0, 'towels', 0, 0.3],
    // 남쪽 라운지
    [6, 15, 0, 'lounger', 0, -0.2], [7, 15, 0, 'lounger', 0, -0.2], [15, 17, 0, 'lounger', 0, 0.2], [16, 17, 0, 'lounger', 0, 0.2],
    [5, 17, 0, 'planter', -0.3, 0.3], [17, 15, 0, 'planter', 0.3, -0.3], [8, 17, 0, 'towels', 0, 0.3],
    // 서쪽 끝 방 (환풍구 너머)
    [1, 17, 0, 'crate', -0.3, 0.3], [2, 15, 0, 'crateBig', 0, -0.25],
    // 위층 발코니
    [6, 6, 1, 'lounger', 0, -0.2], [16, 6, 1, 'towels', 0.3, -0.3], [6, 13, 1, 'bench', 0, 0.3], [16, 13, 1, 'planter', 0.3, 0.3],
    [9, 13, 1, 'lounger', 0, 0.2], [13, 6, 1, 'lounger', 0, -0.2],
  ],
  dyn: [
    [6, 2, 0], [14, 1, 0], [10, 16, 0], [3, 9, 0], [19, 11, 0], [11, 5, 0], [11, 13, 0], [7, 6, 1], [15, 12, 1], [20, 2, 0],
  ],
  // 킥판 색 (주황·파랑·노랑)
  dynColors: [0xf08a2a, 0x2e7fd0, 0xf2c94c],
  stains: false,
  light: { hemi: 1.75, sky: 0xf2fbff, ground: 0x86b9bf, dir: 0.6, dirColor: 0xffffff, bg: 0xd6eeee, fogNear: 32, fogFar: 115 },
  decorate,
};
