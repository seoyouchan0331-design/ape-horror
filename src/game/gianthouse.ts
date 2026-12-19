import * as THREE from 'three';
import { CELL, FLOOR2, LOW_CEIL, mulberry, type BuildKit, type MapDef } from './facility';

/**
 * 8단계 새 맵: "거인의 집" (사용자 요청 "구조가 다 비슷하니 특별하게, 속도 제한하는 불쾌감 없이, 판 시간이 긴 맵").
 * - 원숭이가 생쥐만 한 크기가 된 듯한 거대한 집. 천장 16m, 문은 천장까지 뚫린 큰 틈.
 * - 느려지는 곳(물 등)은 없음. 대신 가구가 숨을 곳·오를 곳이 됨:
 *   식탁·침대·조리대 윗면은 위층(4m) — 비탈(도마·책·베개 더미)로 오름. 식탁·침대·탁자 밑은 지나갈 수 있음.
 *   소파 밑은 1.5m 틈 → 생존자(1.2m)만 기어 들어감. 욕조는 속이 비어 뛰어들어 숨음.
 * - 쥐구멍(환풍구 o) 다섯 개로 방 사이 지름길.
 * - 사냥 시간 1.5배 (huntScale).
 * - 몬스터는 욕실(M), 생존자는 거실(S)에서 시작.
 */

/** 나무 마루 무늬 (긴 판자, 판자마다 살짝 다른 색, 이음매) */
function planksMat() {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const rnd = mulberry(77);
  const rows = 4;
  const h = S / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * S * 0.5;
    while (x < S) {
      const len = S * (0.45 + rnd() * 0.4);
      const k = 0.85 + rnd() * 0.3;
      g.fillStyle = `rgb(${154 * k},${106 * k},${64 * k})`;
      g.fillRect(x, r * h, len, h);
      // 나뭇결
      g.strokeStyle = 'rgba(70,40,20,0.18)';
      g.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const y = r * h + 4 + rnd() * (h - 8);
        g.beginPath();
        g.moveTo(x, y);
        g.bezierCurveTo(x + len * 0.3, y + 3, x + len * 0.6, y - 3, x + len, y);
        g.stroke();
      }
      g.fillStyle = 'rgba(40,24,12,0.7)';
      g.fillRect(x, r * h, 2, h);
      x += len;
    }
    g.fillStyle = 'rgba(40,24,12,0.7)';
    g.fillRect(0, r * h, S, 2);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const m = new THREE.MeshLambertMaterial({ map: t });
  m.userData.tile = 8;
  return m;
}

/** 벽지 줄무늬 (세로 줄 + 작은 꽃점) */
function wallpaperMat(base: string, stripe: string, size: number) {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  g.fillStyle = stripe;
  for (let i = 0; i < 4; i++) g.fillRect(i * 64 + 26, 0, 12, S);
  g.fillStyle = 'rgba(150,90,80,0.35)';
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      g.beginPath();
      g.arc(i * 64 + 6 + (j % 2) * 4, j * 64 + 32, 4, 0, Math.PI * 2);
      g.fill();
    }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshLambertMaterial({ map: t });
  m.userData.tile = size;
  return m;
}

/** 바둑판 타일 (욕실 바닥) */
function checkerMat(a: string, b: string, n: number, size: number) {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const st = S / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      g.fillStyle = (i + j) % 2 ? a : b;
      g.fillRect(i * st, j * st, st, st);
    }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshLambertMaterial({ map: t });
  m.userData.tile = size;
  return m;
}

/** 깔개 무늬 (테두리 + 마름모) */
function rugMat() {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#7a2a2a';
  g.fillRect(0, 0, S, S);
  g.strokeStyle = '#d9b36a';
  g.lineWidth = 10;
  g.strokeRect(14, 14, S - 28, S - 28);
  g.fillStyle = '#2f4a6a';
  g.beginPath();
  g.moveTo(S / 2, 40);
  g.lineTo(S - 40, S / 2);
  g.lineTo(S / 2, S - 40);
  g.lineTo(40, S / 2);
  g.closePath();
  g.fill();
  g.fillStyle = '#d9b36a';
  g.beginPath();
  g.arc(S / 2, S / 2, 24, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshLambertMaterial({ map: t });
}

function decorate(k: BuildKit) {
  const { box, cx, cz, group, mat, glow, invisible } = k;
  const H = CELL / 2;
  /** 칸 범위 [x0..x1]×[z0..z1] 를 덮는 세계 좌표 중심·크기 */
  const area = (x0: number, z0: number, x1: number, z1: number) => ({
    X: (cx(x0) + cx(x1)) / 2,
    Z: (cz(z0) + cz(z1)) / 2,
    W: (x1 - x0 + 1) * CELL,
    D: (z1 - z0 + 1) * CELL,
    xa: cx(x0) - H,
    xb: cx(x1) + H,
    za: cz(z0) - H,
    zb: cz(z1) + H,
  });
  /** 원기둥 (보이는 것) + 상자 충돌체 */
  const cyl = (x: number, y: number, z: number, r: number, h: number, color: number | THREE.Material, collide = true, seg = 16) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), typeof color === 'number' ? mat(color) : color);
    m.position.set(x, y, z);
    group.add(m);
    if (collide) box(x, y, z, r * 1.6, h, r * 1.6, invisible);
    return m;
  };
  const ball = (x: number, y: number, z: number, r: number, color: number, collide = true) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), mat(color));
    m.position.set(x, y, z);
    group.add(m);
    if (collide) box(x, y, z, r * 1.5, r * 1.5, r * 1.5, invisible);
    return m;
  };

  const WOOD = 0x8a5a34;
  const WOOD_D = 0x5e3a20;
  const WHITE = 0xf2f1ec;
  const PORCELAIN = 0xf4f6f6;

  // 0) 높은 흰 걸레받이 (거인 크기)
  for (const [x0, x1, z] of k.wallRuns) box((cx(x0) + cx(x1)) / 2, 0.6, cz(z), (x1 - x0 + 1) * CELL + 0.3, 1.2, CELL + 0.3, 0xf4efe4, false);
  // 위층 높이 벽 띠 (몰딩)
  for (const [x0, x1, z] of k.upperWallRuns) box((cx(x0) + cx(x1)) / 2, 11, cz(z), (x1 - x0 + 1) * CELL + 0.2, 0.4, CELL + 0.2, 0xe8dcc0, false);

  // ===== 부엌 (북서) =====
  {
    // 조리대: 윗면이 위층 바닥 (x1..7, z1). 몸통 + 서랍 줄 + 대리석 윗판
    const a = area(1, 1, 7, 1);
    box(a.X, LOW_CEIL / 2, a.Z - 0.3, a.W, LOW_CEIL, a.D - 0.6, 0xc9b38a);
    box(a.X, 0.4, a.zb - 0.5, a.W, 0.8, 0.2, 0x3a2a1c, false); // 발판 그늘
    for (let i = 0; i < 7; i++) {
      const X = cx(1 + i);
      box(X, 2.3, a.zb - 0.58, CELL - 0.4, 2.4, 0.06, 0xd8c49c, false);
      box(X, 3.35, a.zb - 0.58, CELL - 0.4, 0.5, 0.06, 0xd8c49c, false);
      box(X, 2.9, a.zb - 0.52, 1.2, 0.15, 0.12, 0x9aa0a4, false);
    }
    box(a.X, FLOOR2 + 0.02, a.Z, a.W + 0.4, 0.06, a.D, 0xe6e2da, false);
    // 조리대 위: 큰 컵 (몸 숨기기), 토스터, 과일 그릇
    cyl(cx(2), FLOOR2 + 1.6, cz(1) - 0.5, 1.3, 3.2, 0x5c8fc0);
    box(cx(5), FLOOR2 + 1.4, cz(1) - 0.6, 3.6, 2.8, 2.2, 0xb8c0c4);
    box(cx(5), FLOOR2 + 2.82, cz(1) - 0.6, 2.8, 0.05, 0.4, 0x222222, false);
    cyl(cx(3.6), FLOOR2 + 0.4, cz(1), 2.0, 0.8, 0xe8e0d0, false);
    ball(cx(3.4), FLOOR2 + 1.3, cz(1) + 0.2, 0.9, 0xd8322a);
    ball(cx(3.9), FLOOR2 + 1.2, cz(1) - 0.5, 0.8, 0xf2c94c);
    // 비탈(x8~9) = 기대 놓은 큰 도마: 위에 칼자국 줄
    for (let i = 0; i < 4; i++) box(cx(8.5) - 3 + i * 2, FLOOR2 / 2 + 0.02, cz(1), 0.1, 0.02, 3, 0x6b4426, false, Math.atan2(FLOOR2, 2 * CELL) * -1);
    // 위 찬장 (벽에 붙은)
    const up = area(1, 1, 7, 1);
    box(up.X, 11.5, up.za + 1.2, up.W, 5, 2.4, 0xc9b38a);
    for (let i = 0; i < 7; i++) box(cx(1 + i), 11.5, up.za + 2.42, CELL - 0.5, 4.4, 0.05, 0xd8c49c, false);

    // 냉장고 (1, 6~7): 10m
    const f = area(1, 6, 1, 7);
    box(f.X - 0.4, 5, f.Z, f.W - 0.8, 10, f.D - 0.6, 0xeef0f0);
    box(f.xb - 0.78, 3.5, f.Z, 0.06, 0.08, f.D - 0.6, 0xb0b6b8, false);
    box(f.xb - 0.72, 5.2, f.Z - 3, 0.2, 3, 0.3, 0xb0b6b8, false);
    box(f.xb - 0.72, 1.8, f.Z - 3, 0.2, 2, 0.3, 0xb0b6b8, false);
    // 자석 메모
    box(f.xb - 0.78, 7, f.Z + 2, 0.02, 1.6, 1.2, 0xf2e28a, false);
    box(f.xb - 0.78, 6.2, f.Z - 0.5, 0.02, 1.2, 1.4, 0x9ad0f2, false);

    // 식탁: 윗면 = 위층 (x4..7, z4..5). 다리 + 식탁보 + 접시·컵·사과
    const t = area(4, 4, 7, 5);
    for (const sx of [t.xa + 1.2, t.xb - 1.2]) for (const sz of [t.za + 1.2, t.zb - 1.2]) box(sx, LOW_CEIL / 2, sz, 0.9, LOW_CEIL, 0.9, WOOD);
    box(t.X, LOW_CEIL - 0.3, t.Z, t.W - 1, 0.6, t.D - 1, WOOD_D, false); // 상판 밑 테두리
    box(t.X, FLOOR2 + 0.02, t.Z, t.W + 0.3, 0.05, t.D + 0.3, 0xe8ecf2, false); // 식탁보
    for (const s of [-1, 1]) box(t.X, FLOOR2 - 0.7, s < 0 ? t.za - 0.15 : t.zb + 0.15, t.W + 0.3, 1.4, 0.06, 0xe8ecf2, false);
    cyl(cx(5.5), FLOOR2 + 0.08, cz(4.5), 2.4, 0.16, 0xfafafa, false, 24);
    cyl(cx(5.5), FLOOR2 + 0.18, cz(4.5), 1.6, 0.06, 0xd9a05a, false, 24);
    cyl(cx(7), FLOOR2 + 1.3, cz(4), 0.9, 2.6, 0xd85a4a);
    ball(cx(6.6), FLOOR2 + 1.0, cz(5.1), 1.0, 0xc8302a);
    box(cx(6.6), FLOOR2 + 2.1, cz(5.1), 0.12, 0.6, 0.12, 0x5a3a1a, false);
    // 의자 4개 (앉는 판 2.3m — 밑으로 지나감, 점프로 올라 식탁으로)
    const chair = (x: number, z: number, back: -1 | 1) => {
      const X = cx(x);
      const Z = cz(z);
      box(X, 2.3, Z, 4.4, 0.3, 4.4, WOOD);
      for (const sx of [-1.9, 1.9]) for (const sz of [-1.9, 1.9]) box(X + sx, 1.1, Z + sz, 0.4, 2.2, 0.4, WOOD_D);
      box(X, 4.6, Z + back * 2.05, 4.4, 4.3, 0.3, WOOD);
      for (const sx of [-1.2, 0, 1.2]) box(X + sx, 4.4, Z + back * 2.05, 0.5, 3.2, 0.34, WOOD_D, false);
    };
    chair(5, 3, -1);
    chair(6, 3, -1);
    chair(5, 6, 1);
    chair(6, 6, 1);
  }

  // ===== 욕실 (북동) — 몬스터 시작 =====
  {
    const b = area(12, 1, 22, 7);
    box(b.X, 0.012, b.Z, b.W, 0.02, b.D, checkerMat('#e8eef0', '#7fa7b5', 4, 4), false);
    // 벽 타일 (허리 높이까지)
    box(b.X, 3, b.za + 0.05, b.W, 6, 0.1, checkerMat('#dfe9ec', '#c7d7dc', 4, 2), false);
    // 변기 (13,1)
    const X = cx(13);
    const Z = cz(1);
    box(X, 1.3, Z + 0.6, 3.2, 2.6, 3.6, PORCELAIN);
    cyl(X, 2.75, Z + 0.8, 1.9, 0.3, PORCELAIN, false, 20);
    box(X, 4.2, Z - 2.0, 4.2, 3.4, 1.8, PORCELAIN);
    box(X + 1.6, 5.7, Z - 2.0, 0.8, 0.2, 0.3, 0xb0b6b8, false);
    // 세면대 (16~17, 1): 수납장 + 대야 + 거울
    const s = area(16, 1, 17, 1);
    box(s.X, 2.6, s.Z - 0.6, s.W - 1, 5.2, s.D - 1.2, 0xe7e2d6);
    box(s.X, 5.3, s.Z - 0.4, s.W - 0.6, 0.3, s.D - 0.6, PORCELAIN);
    cyl(s.X, 5.5, s.Z - 0.2, 2.0, 0.2, 0xc8d4d8, false, 20);
    box(s.X, 6.6, s.za + 1.0, 0.4, 1.6, 1.2, 0xb0b6b8, false);
    box(s.X, 10, s.za + 0.12, s.W - 2, 5, 0.1, glow(0x7c8a96), false);
    // 욕조 (19~22, 1~2): 속이 빈 상자 (뛰어들어 숨기)
    const tb = area(19, 1, 22, 2);
    const wh = 2.4;
    const th = 0.6;
    box(tb.X, wh / 2, tb.zb - 0.4 - th / 2, tb.W - 0.8, wh, th, PORCELAIN);
    box(tb.X, wh / 2, tb.za + th / 2, tb.W - 0.8, wh, th, PORCELAIN);
    box(tb.xa + 0.4 + th / 2, wh / 2, tb.Z - 0.2, th, wh, tb.D - 0.4, PORCELAIN);
    box(tb.xb - th / 2, wh / 2, tb.Z - 0.2, th, wh, tb.D - 0.4, PORCELAIN);
    box(tb.X, 0.12, tb.Z - 0.2, tb.W - 2, 0.2, tb.D - 1.6, 0xcfe0e6, false);
    // 수도꼭지 + 고무 오리
    box(tb.xb - 1.2, wh + 1.2, tb.Z, 0.4, 0.4, 2.0, 0xb0b6b8, false);
    ball(cx(20), 0.9, tb.Z, 0.7, 0xf2c94c);
    ball(cx(20) + 0.6, 1.4, tb.Z, 0.4, 0xf2c94c, false);
    // 세탁기 (22, 6~7)
    const w = area(22, 6, 22, 7);
    box(w.X + 0.3, 3.6, w.Z, w.W - 0.6, 7.2, w.D - 1.2, WHITE);
    const door = new THREE.Mesh(new THREE.CircleGeometry(2.2, 24), mat(0x3a4a58));
    door.position.set(w.xa + 0.04, 3.2, w.Z);
    door.rotation.y = -Math.PI / 2;
    group.add(door);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.18, 6, 24), mat(0xb0b6b8));
    rim.position.set(w.xa + 0.05, 3.2, w.Z);
    rim.rotation.y = Math.PI / 2;
    group.add(rim);
    // 수건 걸이 + 발매트
    box(cx(18), 7, b.za + 0.3, 6, 0.2, 0.2, 0xb0b6b8, false);
    box(cx(18), 5.5, b.za + 0.35, 4, 3, 0.1, 0x6cc2cf, false);
    box(cx(17), 0.03, cz(4), 6, 0.04, 4, 0x9ed0c8, false);
  }

  // ===== 거실 (남서) — 생존자 시작 =====
  {
    // 깔개
    const r = area(4, 10, 10, 15);
    box(r.X, 0.015, r.Z, r.W - 2, 0.03, r.D - 2, rugMat(), false);
    // TV 장 (1, 11~13) + TV
    const tv = area(1, 11, 1, 13);
    box(tv.X - 0.3, 1.6, tv.Z, tv.W - 1.2, 3.2, tv.D - 0.6, WOOD_D);
    box(tv.X - 1, 6.2, tv.Z, 0.6, 6, 14, 0x1a1a1e);
    box(tv.X - 0.68, 6.2, tv.Z, 0.02, 5.4, 13.2, glow(0x3c5a86), false);
    box(tv.X - 1, 3.5, tv.Z, 1.6, 0.6, 3, 0x1a1a1e, false);
    // 소파 (3~7, 16): 다리 위에 떠 있음 (밑 1.5m — 생존자만 기어 들어감)
    const so = area(3, 16, 7, 16);
    const RED = 0x9a3b34;
    const lift = 1.5;
    for (const sx of [so.xa + 1, so.X, so.xb - 1]) for (const sz of [so.za + 1, so.zb - 1]) box(sx, lift / 2, sz, 0.5, lift, 0.5, WOOD_D);
    box(so.X, lift + 0.6, so.Z, so.W - 0.4, 1.2, so.D - 0.6, RED);
    for (let i = 0; i < 3; i++) box(so.xa + (so.W / 3) * (i + 0.5), lift + 1.5, so.Z - 0.6, so.W / 3 - 0.4, 0.6, so.D - 2.2, 0xb24a42, false);
    box(so.X, lift + 3.4, so.zb - 1.0, so.W - 0.4, 4.6, 1.4, RED);
    for (const sx of [so.xa + 0.7, so.xb - 0.7]) box(sx, lift + 2.0, so.Z - 0.2, 1.2, 2.6, so.D - 0.8, RED);
    // 쿠션 (던지기 아님, 장식)
    box(so.xa + 4, lift + 2.6, so.zb - 2.2, 2.4, 2, 0.6, 0xe0b04b, false, 0, -0.2);
    // 책장 (10~13, 16): 12m, 칸마다 책
    const bs = area(10, 16, 13, 16);
    const depth = 3;
    const bz = bs.zb - depth / 2;
    box(bs.X, 6, bs.zb - 0.2, bs.W, 12, 0.4, WOOD_D);
    for (const sx of [bs.xa + 0.3, bs.xb - 0.3]) box(sx, 6, bz, 0.6, 12, depth, WOOD);
    for (const hy of [0.3, 3.2, 6.2, 9.2, 11.9]) box(bs.X, hy, bz, bs.W, 0.4, depth, WOOD);
    const bookCols = [0x8a2f2f, 0x2f5a8a, 0x3a7a4a, 0xc9a14a, 0x6a3a7a, 0xd8d0c0];
    const rnd = mulberry(5);
    for (const hy of [0.5, 3.4, 6.4, 9.4]) {
      let x = bs.xa + 0.8;
      while (x < bs.xb - 1.2) {
        const w = 0.5 + rnd() * 0.7;
        const hh = 1.6 + rnd() * 0.9;
        if (rnd() < 0.85) box(x + w / 2, hy + hh / 2, bz + 0.2, w - 0.06, hh, depth - 0.6, bookCols[Math.floor(rnd() * bookCols.length)], false);
        x += w;
      }
    }
    // 1인용 안락의자 (13, 10)
    const ac = area(13, 10, 13, 10);
    for (const sx of [-2.2, 2.2]) for (const sz of [-2.2, 2.2]) box(ac.X + sx, 0.4, ac.Z + sz, 0.4, 0.8, 0.4, WOOD_D);
    box(ac.X, 1.4, ac.Z, 5.2, 1.2, 5.2, 0x4a6a5a);
    box(ac.X, 4.0, ac.za + 0.8, 5.2, 4.2, 1.2, 0x4a6a5a);
    for (const sx of [-2.3, 2.3]) box(ac.X + sx, 2.6, ac.Z + 0.3, 0.8, 1.6, 4.6, 0x557a68);
    // 낮은 탁자 (6~8, 12~13): 윗판 2.0~2.3 — 밑으로 지나감
    const ct = area(6, 12, 8, 13);
    box(ct.X, 2.15, ct.Z, ct.W - 3, 0.3, ct.D - 3, 0xa87548);
    for (const sx of [ct.xa + 2, ct.xb - 2]) for (const sz of [ct.za + 2, ct.zb - 2]) box(sx, 1.0, sz, 0.5, 2.0, 0.5, WOOD_D);
    cyl(ct.X - 2, 2.3 + 0.9, ct.Z, 0.8, 1.8, 0xf2f1ec);
    box(ct.X + 3, 2.45, ct.Z + 1, 3, 0.3, 2.2, 0x2f5a8a, false);
    // 큰 장난감 블록 (벽 가까이)
    const blk = (x: number, z: number, ox: number, oz: number, s: number, c: number, y = 0) =>
      box(cx(x) + ox, y + s / 2, cz(z) + oz, s, s, s, c);
    blk(1, 15, -1.2, 1.2, 2.2, 0xd8322a);
    blk(1, 15, -1.2, 1.2, 1.6, 0x2e7fd0, 2.2);
    blk(2, 16, 1.0, 1.4, 1.8, 0xf2c94c);
    blk(14, 14, 1.4, 1.4, 2.0, 0x3a9a4a);
  }

  // ===== 침실 (남동) =====
  {
    // 침대: 윗면 = 위층 (18~21, 12~15). 다리 + 매트리스 무늬 + 베개 + 머리판
    const bd = area(18, 12, 21, 15);
    for (const sx of [bd.xa + 1, bd.xb - 1]) for (const sz of [bd.za + 1, bd.zb - 1]) box(sx, LOW_CEIL / 2, sz, 1.0, LOW_CEIL, 1.0, WOOD_D);
    box(bd.X, LOW_CEIL - 0.5, bd.Z, bd.W - 0.6, 1.0, bd.D - 0.6, WOOD, false);
    box(bd.X, FLOOR2 + 0.04, bd.Z, bd.W, 0.08, bd.D, 0xf0ece2, false);
    box(bd.X - 2, FLOOR2 + 0.09, bd.Z, bd.W - 9, 0.06, bd.D + 0.4, 0x5a7ab0, false); // 이불
    for (const s of [-1, 1]) box(bd.X - 2, FLOOR2 - 1.0, s < 0 ? bd.za - 0.2 : bd.zb + 0.2, bd.W - 9, 2.2, 0.08, 0x5a7ab0, false);
    for (const sz of [bd.Z - 5, bd.Z + 5]) box(bd.xb - 3, FLOOR2 + 0.7, sz, 3.6, 1.4, 6, 0xfafaf4);
    box(bd.xb - 0.3, 5, bd.Z, 0.6, 10, bd.D, WOOD_D);
    box(bd.xb - 0.62, 7.5, bd.Z, 0.06, 2.5, bd.D - 4, WOOD, false);
    // 옷장 (22, 9~10): 13m
    const wd = area(22, 9, 22, 10);
    box(wd.X + 0.4, 6.5, wd.Z, wd.W - 0.8, 13, wd.D - 0.4, WOOD);
    box(wd.xa + 0.38, 6.5, wd.Z, 0.05, 12, 0.1, WOOD_D, false);
    for (const s of [-1, 1]) box(wd.xa + 0.3, 6.5, wd.Z + s * 0.9, 0.2, 1.6, 0.25, 0xd9b36a, false);
    // 책상 (22, 15~16) + 스탠드 (빛)
    const dk = area(22, 15, 22, 16);
    box(dk.X + 0.3, 3.4, dk.Z, dk.W - 0.6, 0.4, dk.D - 0.6, WOOD);
    for (const sz of [dk.za + 0.6, dk.zb - 0.6]) box(dk.X + 0.3, 1.6, sz, dk.W - 1.2, 3.2, 0.4, WOOD_D);
    cyl(dk.X + 1, 3.6 + 2, dk.Z - 3, 0.12, 4, 0x333333, false, 8);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(1.4, 1.6, 16, 1, true), mat(0xe8c07a));
    shade.position.set(dk.X + 1, 3.6 + 4.2, dk.Z - 3);
    group.add(shade);
    ball(dk.X + 1, 3.6 + 3.7, dk.Z - 3, 0.5, 0xfff0c0, false).material = glow(0xfff0c0);
    box(dk.X + 0.6, 3.6 + 0.4, dk.Z + 2, 3, 0.8, 4, 0x3a7a4a, false);
    // 바닥 장난감 공
    ball(cx(17), 1.4, cz(10), 1.4, 0xd8322a);
  }

  // ===== 창문 (달빛) · 천장 등 =====
  const win = glow(0x8fa4cc);
  const frame = mat(0xf4efe4);
  const moonWin = (X: number, Z: number, alongX: boolean) => {
    const w = 10;
    const h = 8;
    box(X, 9.5, Z, alongX ? w : 0.05, h, alongX ? 0.05 : w, win, false);
    box(X, 9.5, Z, alongX ? 0.3 : 0.12, h, alongX ? 0.12 : 0.3, frame, false);
    box(X, 9.5, Z, alongX ? w : 0.12, 0.3, alongX ? 0.12 : w, frame, false);
    box(X, 5.4, Z, alongX ? w + 1.2 : 0.8, 0.3, alongX ? 0.8 : w + 1.2, frame, false);
  };
  const north = cz(0) + H + 0.05;
  const south = cz(17) - H - 0.05;
  const west = cx(0) + H + 0.05;
  const east = cx(23) - H - 0.05;
  moonWin(cx(16.5), north, true);
  moonWin(cx(4.5), south, true);
  moonWin(cx(19.5), south, true);
  moonWin(west, cz(3), false);
  moonWin(east, cz(12.5), false);

  const lamp = (x: number, z: number) => {
    const X = cx(x);
    const Z = cz(z);
    box(X, 15, Z, 0.08, 2, 0.08, 0x333333, false);
    const sh = new THREE.Mesh(new THREE.ConeGeometry(2.2, 1.6, 20, 1, true), mat(0xe9dcc0));
    sh.position.set(X, 13.6, Z);
    group.add(sh);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), glow(0xfff2c8));
    bulb.position.set(X, 13.2, Z);
    group.add(bulb);
  };
  lamp(5.5, 3.5);
  lamp(17, 4);
  lamp(7, 12.5);
  lamp(19.5, 11);
}

export const GIANT_HOUSE: MapDef = {
  id: 'house',
  name: '거인의 집',
  // 24 × 18 칸 (칸 6m). K = 큰 가구 (decorate가 모양·충돌을 만듦)
  ground: `
########################
#KKKKKKKRR.#.K..KK.KKKK#
#..........#.......KKKK#
#..........#...........#
#.RR..........MM.......#
#.............MM.......#
#K.........#..........K#
#K.........o..........K#
#####..##o###o####..#o##
#.SS...........#......K#
#.SS.........K.#......K#
#K.............#.......#
#K.....................#
#K..............RR.....#
#..............#.......#
#..............#......K#
#..KKKKK..KKKK.o......K#
########################
`,
  upper: `
########################
#.......vvV#VVVVVVVVVVV#
#VVVVVVVVVV#VVVVVVVVVVV#
#VVVVVVVVVV#VVVVVVVVVVV#
#Vvv....VVVVVVVVVVVVVVV#
#VVV....VVVVVVVVVVVVVVV#
#VVVVVVVVVV#VVVVVVVVVVV#
#VVVVVVVVVV#VVVVVVVVVVV#
#####VV###########VV####
#VVVVVVVVVVVVVV#VVVVVVV#
#VVVVVVVVVVVVVV#VVVVVVV#
#VVVVVVVVVVVVVV#VVVVVVV#
#VVVVVVVVVVVVVVVVV....V#
#VVVVVVVVVVVVVVVvv....V#
#VVVVVVVVVVVVVV#VV....V#
#VVVVVVVVVVVVVV#VV....V#
#VVVVVVVVVVVVVV#VVVVVVV#
########################
`,
  ramps: [
    { x: 9, z: 1, dx: -1 },
    { x: 2, z: 4, dx: 1 },
    { x: 16, z: 13, dx: 1 },
  ],
  origin: new THREE.Vector3(0, 0, -240),
  top: 16,
  rails: false,
  panels: false,
  huntScale: 1.5,
  colors: {
    floor: 0x9a6a40,
    wall: 0xd9cfb6,
    wall2: 0xcfc3a6,
    wallTop: 0xbfb294,
    base: 0xf4efe4,
    ceiling: 0xf0ead8,
    panel: 0xfff2c8,
    panelDead: 0x8a8070,
    metal: 0xb0b6b8,
    cardboard: 0xc9a46a,
    pillar: 0xd9cfb6,
    grate: 0x3a2a1c,
    screen: 0x9fe0c0,
    stain: 0x7a5a3a,
  },
  materials: () => ({
    floor: planksMat(),
    wall: wallpaperMat('#d9cfb6', '#cbbf9f', 6),
    wall2: wallpaperMat('#d3c7aa', '#c5b894', 6),
    ceiling: new THREE.MeshLambertMaterial({ color: 0xf0ead8 }),
  }),
  statics: [],
  dyn: [
    [8, 10, 0], [12, 13, 0], [19, 10, 0], [5, 2, 0], [14, 6, 0], [20, 4, 0], [5, 4, 1], [19, 13, 1], [3, 1, 1],
  ],
  // 장난감 색 (빨강·파랑·노랑·초록)
  dynColors: [0xd8322a, 0x2e7fd0, 0xf2c94c, 0x3a9a4a],
  stains: false,
  light: { hemi: 1.25, sky: 0xffe6c4, ground: 0x5a4030, dir: 0.45, dirColor: 0xc8d4ff, bg: 0x241c16, fogNear: 40, fogFar: 150 },
  decorate,
};
