import * as THREE from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

/**
 * 볼록한 덩어리(점 모음)를 평면으로 두 조각 내기 — 식칼로 궤적대로 자르기 (8단계, 사용자 요청).
 * 인형 부위는 상자에서 시작해 잘릴 때마다 볼록 다면체가 됨. 점은 부위 기준(로컬) 좌표.
 */

/** 점들의 볼록 껍질 모서리 (점 쌍) */
function hullEdges(points: THREE.Vector3[]) {
  const hull = new ConvexHull().setFromPoints(points);
  const edges: [THREE.Vector3, THREE.Vector3][] = [];
  const seen = new Set<string>();
  const key = (v: THREE.Vector3) => `${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)}`;
  for (const f of hull.faces) {
    let e = f.edge;
    do {
      const a = e.head().point;
      const b = e.tail().point;
      const k = [key(a), key(b)].sort().join('|');
      if (!seen.has(k)) {
        seen.add(k);
        edges.push([a.clone(), b.clone()]);
      }
      e = e.next;
    } while (e !== f.edge);
  }
  return { hull, edges };
}

/** 볼록 껍질 부피 (m³) */
export function hullVolume(points: THREE.Vector3[]) {
  if (points.length < 4) return 0;
  const hull = new ConvexHull().setFromPoints(points);
  const c = new THREE.Vector3();
  for (const p of points) c.add(p);
  c.divideScalar(points.length);
  let v = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const f of hull.faces) {
    // 면을 부채꼴 삼각형으로
    const pts: THREE.Vector3[] = [];
    let e = f.edge;
    do {
      pts.push(e.head().point);
      e = e.next;
    } while (e !== f.edge);
    for (let i = 1; i + 1 < pts.length; i++) {
      a.subVectors(pts[i], pts[0]);
      b.subVectors(pts[i + 1], pts[0]);
      v += Math.abs(a.cross(b).dot(new THREE.Vector3().subVectors(pts[0], c))) / 6;
    }
  }
  return v;
}

export interface Split {
  /** 평면 앞쪽(법선 쪽) 조각의 점 */
  front: THREE.Vector3[];
  /** 뒤쪽 조각의 점 */
  back: THREE.Vector3[];
  /** 잘린 면 (돌아가며 정렬된 다각형) */
  cap: THREE.Vector3[];
  capCenter: THREE.Vector3;
}

/** points(볼록)를 plane으로 자름. 한쪽이 비면 null */
export function splitConvex(points: THREE.Vector3[], plane: THREE.Plane): Split | null {
  const { edges } = hullEdges(points);
  const front: THREE.Vector3[] = [];
  const back: THREE.Vector3[] = [];
  const cap: THREE.Vector3[] = [];
  const EPS = 1e-5;
  for (const p of points) {
    const d = plane.distanceToPoint(p);
    if (d > EPS) front.push(p.clone());
    else if (d < -EPS) back.push(p.clone());
    else {
      front.push(p.clone());
      back.push(p.clone());
      cap.push(p.clone());
    }
  }
  for (const [a, b] of edges) {
    const da = plane.distanceToPoint(a);
    const db = plane.distanceToPoint(b);
    if ((da > EPS && db < -EPS) || (da < -EPS && db > EPS)) {
      const q = a.clone().lerp(b, da / (da - db));
      front.push(q);
      back.push(q.clone());
      cap.push(q.clone());
    }
  }
  if (cap.length < 3 || front.length < 4 || back.length < 4) return null;
  // 잘린 면 다각형: 중심 기준 각도 순으로
  const c = new THREE.Vector3();
  for (const p of cap) c.add(p);
  c.divideScalar(cap.length);
  const n = plane.normal;
  const u = new THREE.Vector3().subVectors(cap[0], c).normalize();
  const w = new THREE.Vector3().crossVectors(n, u);
  cap.sort((p, q) => {
    const dp = new THREE.Vector3().subVectors(p, c);
    const dq = new THREE.Vector3().subVectors(q, c);
    return Math.atan2(dp.dot(w), dp.dot(u)) - Math.atan2(dq.dot(w), dq.dot(u));
  });
  return { front, back, cap, capCenter: c };
}

/** 정렬된 다각형 → 평평한 면 모양 (법선 n 쪽을 바라봄) */
export function capGeometry(cap: THREE.Vector3[], center: THREE.Vector3, n: THREE.Vector3) {
  const pos: number[] = [];
  for (let i = 0; i < cap.length; i++) {
    const a = cap[i];
    const b = cap[(i + 1) % cap.length];
    // 삼각형 감기 방향을 n 쪽으로
    const tri = [center, a, b];
    const nrm = new THREE.Vector3().subVectors(a, center).cross(new THREE.Vector3().subVectors(b, center));
    if (nrm.dot(n) < 0) tri.reverse();
    for (const p of tri) pos.push(p.x, p.y, p.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** 상자 꼭짓점 8개 */
export function boxPoints(size: [number, number, number]) {
  const [x, y, z] = size.map((v) => v / 2);
  const out: THREE.Vector3[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) out.push(new THREE.Vector3(sx * x, sy * y, sz * z));
  return out;
}
