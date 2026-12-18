import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/**
 * 캐릭터 모델 불러오기 (7단계 모델링).
 * Blender 스크립트(tools/blender/make_models.py)가 만든 public/models/ape.glb, monster.glb를 읽음.
 * 파일이 없거나 못 읽으면 예전 상자 모양을 그대로 씀 (게임은 안 멈춤).
 *
 * 부품 이름 (Blender에서 이름을 바꾸면 안 됨):
 *   유인원: torso, head, armL, armR, legL, legR (부위 인형) + arm, hand (달릴 때 팔·손)
 *   몬스터: body (몸 전체) + arm, hand
 * 각 부품의 "자리"는 무시하고 모양(원점 기준)과 회전·크기만 씀.
 */
export interface ModelSet {
  ape: Record<string, THREE.Object3D>;
  monster: Record<string, THREE.Object3D>;
}

let loaded: ModelSet | null = null;
const waiting: ((m: ModelSet) => void)[] = [];

function partsOf(root: THREE.Object3D) {
  const out: Record<string, THREE.Object3D> = {};
  for (const c of root.children) {
    const o = c.clone(true);
    o.position.set(0, 0, 0);
    o.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const conv = mats.map((src) => {
        const s = src as THREE.MeshStandardMaterial;
        // 맵이 밝은 편이라 단순한 Lambert로 (빠름). 색만 가져옴
        return new THREE.MeshLambertMaterial({ color: s.color ?? 0xffffff, flatShading: true, name: s.name });
      });
      mesh.material = Array.isArray(mesh.material) ? conv : conv[0];
    });
    out[c.name] = o;
  }
  return out;
}

/** 게임 시작할 때 한 번 부름 */
export function loadModels() {
  const loader = new GLTFLoader();
  const base = import.meta.env.BASE_URL;
  const get = (f: string) =>
    loader.loadAsync(`${base}models/${f}`).then(
      (g) => partsOf(g.scene),
      (e) => {
        console.warn(`모델 ${f}을(를) 못 읽음 — 상자 모양으로`, e);
        return null;
      },
    );
  void Promise.all([get('ape.glb'), get('monster.glb')]).then(([ape, monster]) => {
    if (!ape || !monster) return;
    loaded = { ape, monster };
    for (const cb of waiting.splice(0)) cb(loaded);
  });
}

/** 모델이 준비되면 (이미 준비됐으면 바로) cb 실행 */
export function onModels(cb: (m: ModelSet) => void) {
  if (loaded) cb(loaded);
  else waiting.push(cb);
}

/**
 * 부품 하나를 복제 (재질도 따로 → 사람마다 색을 바꿔도 안 섞임).
 * 돌려주는 tints: 원래 색 기억 (맞으면 번쩍, 다치면 어두워짐에 씀)
 */
export function cloneModel(src: THREE.Object3D) {
  const o = src.clone(true);
  const tints: { mat: THREE.MeshLambertMaterial; base: THREE.Color }[] = [];
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    const conv = (x: THREE.Material) => {
      const c = (x as THREE.MeshLambertMaterial).clone();
      tints.push({ mat: c, base: c.color.clone() });
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(conv) : conv(mesh.material);
  });
  return { obj: o, tints };
}
