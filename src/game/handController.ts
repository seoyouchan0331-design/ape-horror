import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { touchConfig } from '../config/input';
import type { Gesture, TouchInput } from '../input/touch';
import type { Player, Side } from './player';
import type { Feedback } from './feedback';
import { QUERY_NO_HANDS } from './physicsGroups';
import { findProp, type Prop } from './props';
import type { HoldKind } from './hand';
import type { Handhold } from './level';

interface Aim {
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  shoulder: THREE.Vector3;
  /** 손이 갈 곳 (팔 길이 안으로 제한됨) */
  target: THREE.Vector3;
  surface: { point: THREE.Vector3; normal: THREE.Vector3; collider: RAPIER.Collider } | null;
  sx: number;
  sy: number;
}

/**
 * 터치 제스처 → 손 동작 (기획서 3.2, 2026-12-18 변경: "누르고 끌기"로 한 번에 쥐기).
 * - 누르는 순간: 조준점 근처(조준 보조)에 손이 닿는 물건이 있으면 바로 쥐러 감.
 *   물건이 없고 허리보다 높은 벽·철봉이면 그곳을 쥠. 둘 다 없으면 손만 뻗음.
 * - 그대로 끌기: 쥔 물건은 "처음 잡은 깊이"를 유지한 채 손가락을 따라옴 → 깊이가 튀지 않음.
 * - 손가락 떼기: 계속 쥐고 있음 / 빠르게 끌다 떼기: 던지기 / 더블탭: 놓기 / 쥔 채 꾹: 쥐어짜기
 * - Shift: 조작할 손 전환
 * 손가락으로 터치할 때만 조준점을 손가락보다 위에 띄움 (마우스는 커서 위치 그대로).
 */
export class HandController {
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private lastHold: Record<Side, HoldKind> = { left: 'none', right: 'none' };
  /** 끌 때 유지할 카메라로부터의 깊이 (null이면 광선이 맞은 곳으로) */
  private dragDepth: number | null = null;
  private marker: THREE.Mesh;
  /** 팔이 안 닿는 대상을 가리키는 중이면 그 위치 (빨간 표시, 테스트용으로도 읽음) */
  farTarget: THREE.Vector3 | null = null;
  /** 화면에 그릴 조준점 (손가락이 닿아 있을 때만) */
  cursor: { x: number; y: number } | null = null;
  /** 던질 때 같이 날아갈 몸들 (인형 부위를 던지면 붙어 있는 인형 전체). game.ts에서 연결 */
  throwGroup: (body: RAPIER.RigidBody) => RAPIER.RigidBody[] = () => [];
  /** true면 손가락은 무기 조종 전용 (무기를 든 동안). game.ts에서 연결 */
  captured: () => boolean = () => false;
  /** 물체마다 조준 보조: 화면 반경 배율, 팔 닿는 거리 추가(m). 술래 판에서 내가 몬스터일 때 생존자 몸 (round.ts) */
  grabBoost: (body: RAPIER.RigidBody) => { px: number; reach: number } | null = () => null;
  /** 화면을 눌러 벽·철봉을 잡을 수 있나 (술래 판 몬스터는 안 잡음) */
  allowStatic: () => boolean = () => true;
  /** 던지기 세기·최대 속도 배율 (술래 판 몬스터) */
  throwScale: () => number = () => 1;
  /** 지금 화면에 닿아 있는 손가락 위치 — 손가락이 멈춰 있어도 매 프레임 손이 따라가게 */
  private finger: { x: number; y: number } | null = null;

  constructor(
    private world: RAPIER.World,
    private camera: THREE.PerspectiveCamera,
    private player: Player,
    private props: Prop[],
    private handholds: Handhold[],
    private fx: Feedback,
    private touch: TouchInput,
    scene: THREE.Scene,
  ) {
    // 손이 가려는 목표 지점 표시 (반투명 노란 구)
    this.marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.07, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xf2c94c, transparent: true, opacity: 0.55, depthTest: false }),
    );
    this.marker.renderOrder = 10;
    this.marker.visible = false;
    scene.add(this.marker);
  }

  /** 팔이 닿는 거리 (몸이 크면 그만큼 김) */
  private get reach() {
    return move.armReach * this.player.size;
  }

  get active() {
    return this.player.hands[this.player.activeSide];
  }

  switchHand() {
    this.player.activeSide = this.player.activeSide === 'right' ? 'left' : 'right';
    this.dragDepth = null;
  }

  /**
   * 손 자동 선택 (기획서 3.6, 2026-12-18): 화면을 누를 때
   * 1) 지금 손이 뭔가 쥐었거나 쥐러 가는 중이면 그대로 (그걸 조작)
   * 2) 다른 손이 쥐고 있으면 지금(빈) 손 그대로
   * 3) 둘 다 비었고 방금(autoHandMs 안) Q/E를 눌렀으면 → 방금 안 민 쪽 손
   */
  private autoPickHand() {
    const p = this.player;
    const busy = (s: Side) => p.hands[s].hold !== 'none' || p.hands[s].isPending;
    const other: Side = p.activeSide === 'right' ? 'left' : 'right';
    if (busy(p.activeSide) || busy(other)) return;
    if (!p.lastPressSide || performance.now() - p.lastPressTime > move.autoHandMs) return;
    const want: Side = p.lastPressSide === 'right' ? 'left' : 'right';
    if (want === p.activeSide) return;
    // 비어 있는 채로 떠 있던 손은 몸으로 돌려놓음
    const prev = p.hands[p.activeSide];
    if (prev.mode === 'touch' && prev.hold === 'none' && !prev.isPending) prev.exitTouch();
    p.activeSide = want;
    this.dragDepth = null;
  }

  /** 조준 보조 반경(px): 빨리 달릴수록 넓어짐 (움직이는 중엔 조준이 어려우니까) */
  private assistPx() {
    const v = this.player.body.linvel();
    const speed01 = Math.min(1, Math.hypot(v.x, v.z) / Math.max(0.1, move.maxGroundSpeed));
    return move.grabAssistPx * (1 + move.grabAssistMoveBoost * speed01);
  }

  private isHeld(body: RAPIER.RigidBody | null) {
    if (!body) return false;
    return Object.values(this.player.hands).some((h) => h.heldBody?.handle === body.handle);
  }

  /** 화면 좌표 → 광선, 맞은 표면, 손 목표 */
  private aim(x: number, y: number): Aim {
    const offset = this.touch.lastPointerType === 'mouse' ? 0 : touchConfig.cursorOffsetY;
    const ay = y - offset;
    this.cursor = { x, y: ay };
    this.ndc.set((x / window.innerWidth) * 2 - 1, -(ay / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const origin = this.raycaster.ray.origin.clone();
    const dir = this.raycaster.ray.direction.clone();
    const ray = new RAPIER.Ray(origin, dir);
    // 손에 쥔 물건은 광선이 통과 (안 그러면 물건이 카메라 쪽으로 끌려옴)
    const hit = this.world.castRayAndGetNormal(ray, 60, true, undefined, QUERY_NO_HANDS, undefined, this.player.body, (c) =>
      !this.isHeld(c.parent()),
    );
    const shoulder = this.player.shoulderWorld(this.player.activeSide, new THREE.Vector3());

    let surface: Aim['surface'] = null;
    let aimPoint: THREE.Vector3;
    if (hit) {
      const p = ray.pointAt(hit.timeOfImpact);
      surface = {
        point: new THREE.Vector3(p.x, p.y, p.z),
        normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
        collider: hit.collider,
      };
      aimPoint = surface.point.clone().addScaledVector(surface.normal, 0.08);
    } else {
      const t = Math.max(0, shoulder.clone().sub(origin).dot(dir)) + this.reach;
      aimPoint = origin.clone().addScaledVector(dir, t);
    }
    return { origin, dir, shoulder, target: this.clampReach(shoulder, aimPoint), surface, sx: x, sy: ay };
  }

  private clampReach(shoulder: THREE.Vector3, p: THREE.Vector3) {
    const off = p.clone().sub(shoulder);
    if (off.length() > this.reach) off.setLength(this.reach);
    return shoulder.clone().add(off);
  }

  private toScreen(v: THREE.Vector3) {
    const p = v.clone().project(this.camera);
    if (p.z > 1) return null; // 카메라 뒤
    return { x: ((p.x + 1) / 2) * window.innerWidth, y: ((1 - p.y) / 2) * window.innerHeight };
  }

  /**
   * 조준 보조: 쥘 대상 찾기.
   * 1) 조준점이 바로 맞은 물건 2) 조준점에서 grabAssistPx 안에 있는 가장 가까운 물건
   * 3) 허리보다 높은 고정된 표면(벽·철봉) — 바닥은 쥐지 않음
   */
  private findGrab(a: Aim, ignoreReach = false): { body: RAPIER.RigidBody | null; point: THREE.Vector3 } | null {
    const reachOk = (p: THREE.Vector3, extra = 0) => ignoreReach || a.shoulder.distanceTo(p) <= this.reach + 0.3 + extra;

    const directBody = a.surface?.collider.parent();
    if (a.surface && directBody?.isDynamic() && !this.isHeld(directBody) && reachOk(a.surface.point)) {
      return { body: directBody, point: a.surface.point };
    }

    // 봉·난간: 선분 위에서 조준 광선과 가장 가까운 점 → 화면에서 조준점과 가까우면 그 점을 쥠
    let hold: THREE.Vector3 | null = null;
    const assistPx = this.assistPx();
    let holdD = assistPx;
    for (const hh of this.allowStatic() ? this.handholds : []) {
      const p = closestOnSegmentToRay(hh.a, hh.b, a.origin, a.dir);
      if (!reachOk(p, 0.2)) continue;
      const s = this.toScreen(p);
      if (!s) continue;
      const d = Math.hypot(s.x - a.sx, s.y - a.sy);
      if (d < holdD) {
        holdD = d;
        hold = p;
      }
    }

    let best: Prop | null = null;
    let bestD = Math.min(assistPx, holdD);
    for (const prop of this.props) {
      if (this.isHeld(prop.body) || !prop.body.isEnabled()) continue; // 꺼진 몸(치워 둔 인형 등)은 안 쥠
      const t = prop.body.translation();
      const c = new THREE.Vector3(t.x, t.y, t.z);
      const boost = this.grabBoost(prop.body);
      if (!reachOk(c, 0.4 + (boost?.reach ?? 0))) continue;
      const s = this.toScreen(c);
      if (!s) continue;
      // 보조 반경을 넓힌 물체는 그만큼 가깝게 셈
      const d = Math.hypot(s.x - a.sx, s.y - a.sy) / (boost?.px ?? 1);
      if (d < bestD) {
        bestD = d;
        best = prop;
      }
    }
    if (best) {
      // 카메라에서 그 물건 중심 쪽으로 광선 → 겉면의 점을 쥠
      const t = best.body.translation();
      const c = new THREE.Vector3(t.x, t.y, t.z);
      const d = c.clone().sub(a.origin).normalize();
      const ray = new RAPIER.Ray(a.origin, d);
      const target = best.body;
      const hit = this.world.castRay(ray, 60, true, undefined, undefined, undefined, undefined, (col) => col.parent()?.handle === target.handle);
      const point = hit ? (() => { const p = ray.pointAt(hit.timeOfImpact); return new THREE.Vector3(p.x, p.y, p.z); })() : c;
      return { body: best.body, point };
    }
    if (hold) return { body: null, point: hold };

    const feetY = this.player.feetY;
    const parent = a.surface?.collider.parent();
    const isStatic = !parent || parent.isFixed();
    if (this.allowStatic() && a.surface && isStatic && a.surface.point.y > feetY + 0.6 && reachOk(a.surface.point)) {
      return { body: null, point: a.surface.point };
    }
    return null;
  }

  private ensureTouch() {
    const side = this.player.activeSide;
    const hand = this.player.hands[side];
    if (hand.mode !== 'touch') hand.enterTouch(this.player.visualHand(side));
    return hand;
  }

  /** 끌기: 쥐었거나 쥐러 가는 중이면 깊이 고정, 아니면 광선이 맞은 곳 */
  private dragTarget(a: Aim) {
    if (this.dragDepth !== null) {
      return this.clampReach(a.shoulder, a.origin.clone().addScaledVector(a.dir, this.dragDepth));
    }
    return a.target;
  }

  onGesture(g: Gesture) {
    if (this.captured()) {
      // 무기를 든 동안 손가락은 무기 조종 (weapons.ts)
      this.finger = null;
      this.cursor = null;
      return;
    }
    const hand = this.active;
    if (g.type === 'dragEnd' || g.type === 'tap' || g.type === 'doubleTap' || g.type === 'longPressEnd' || g.type === 'twoFingerDrag') {
      this.finger = null;
    }
    switch (g.type) {
      case 'press': {
        this.finger = { x: g.x, y: g.y };
        this.autoPickHand();
        const a = this.aim(g.x, g.y);
        const h = this.ensureTouch();
        h.dragging = true;
        if (h.hold === 'none' && !h.isPending) {
          const grab = this.findGrab(a);
          if (grab) {
            h.requestGrab(grab.body, grab.point, performance.now());
            this.dragDepth = this.camera.position.distanceTo(grab.point);
          } else {
            h.setTarget(a.target);
            this.dragDepth = null;
            // 쥘 만한 게 있는데 팔이 안 닿음 → "툭" 소리 (표시는 update에서 빨간색)
            if (this.findGrab(a, true)) this.fx.blocked();
          }
        } else {
          // 이미 쥐고 있음: 지금 손 깊이를 유지하며 끌기
          this.dragDepth = this.camera.position.distanceTo(h.position);
        }
        break;
      }
      case 'dragStart':
      case 'drag': {
        this.finger = { x: g.x, y: g.y };
        const a = this.aim(g.x, g.y);
        const h = this.ensureTouch();
        h.dragging = true;
        if (!h.driven) h.setTarget(this.dragTarget(a)); // 쥐러 가는 중이면 hand.ts가 쥘 지점을 우선함
        break;
      }
      case 'dragEnd':
      case 'tap':
        hand.dragging = false;
        this.cursor = null;
        break;
      case 'doubleTap':
        this.cursor = null;
        hand.dragging = false;
        // 무기는 더블탭으로 안 놓음 (R로 넣기). 무기에 꽂힌 걸 빼는 건 weapons.ts
        if (hand.hold === 'object' || hand.hold === 'static') {
          hand.release();
          this.fx.release();
        }
        hand.cancelPending();
        this.dragDepth = null;
        break;
      case 'swipe': {
        if (hand.hold !== 'object') break;
        // 화면 스와이프 방향 → 월드 방향 (위로 밀면 앞쪽 위로 던짐)
        const q = this.camera.quaternion;
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
        fwd.y = 0;
        fwd.normalize();
        const upFwd = fwd.multiplyScalar(0.8).add(new THREE.Vector3(0, 0.6, 0));
        const dir = right.multiplyScalar(g.vx).addScaledVector(upFwd, -g.vy);
        if (dir.lengthSq() < 1e-6) break;
        dir.normalize();
        const ts = this.throwScale();
        const speed = Math.min(move.throwMaxSpeed * ts, g.speed * move.throwPower * ts);
        const pv = this.player.body.linvel();
        const vel = dir.multiplyScalar(speed).add(new THREE.Vector3(pv.x, pv.y, pv.z));
        const thrown = hand.heldBody;
        if (hand.throwHeld(vel)) {
          if (thrown) for (const b of this.throwGroup(thrown)) b.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
          this.fx.throwObj(Math.min(1, speed / (move.throwMaxSpeed * ts)));
          this.dragDepth = null;
        }
        break;
      }
      case 'longPressStart':
        if (hand.hold === 'object' || hand.hold === 'static') hand.squeezing = true; // 무기면 weapons.ts가 분쇄
        break;
      case 'longPressEnd':
        hand.squeezing = false;
        hand.squeeze = 0;
        hand.dragging = false;
        this.cursor = null;
        break;
      case 'twoFingerDrag':
        // 카메라는 game.ts에서 처리. 두 손가락이 닿으면 손 드래그는 멈춤
        hand.dragging = false;
        this.cursor = null;
        break;
    }
  }

  /** 매 프레임: 쥐기 소리, 목표 표시, 쥔 물건 강조, 쥐어짜기 연출 */
  update() {
    for (const side of ['left', 'right'] as const) {
      const h = this.player.hands[side];
      if (h.hold !== this.lastHold[side]) {
        if (h.hold !== 'none') this.fx.grab();
        this.lastHold[side] = h.hold;
      }
    }

    const h = this.active;
    // 손가락이 닿아 있는 동안은 (멈춰 있어도, 몸·카메라가 움직여도) 손이 계속 손가락을 따라감
    let far: THREE.Vector3 | null = null;
    if (this.finger && h.mode === 'touch' && h.dragging && !h.isPending && !h.driven) {
      const a = this.aim(this.finger.x, this.finger.y);
      h.setTarget(this.dragTarget(a));
      if (h.hold === 'none') {
        const grab = this.findGrab(a);
        if (grab) {
          // 누른 채로 대상 위로 미끄러지거나, 달리다가 대상이 팔 닿는 거리에 들어오면 바로 쥐러 감
          h.requestGrab(grab.body, grab.point);
          this.dragDepth = this.camera.position.distanceTo(grab.point);
        } else {
          // 쥘 만한 게 있는데 팔이 안 닿으면 그 대상 위에 빨간 표시
          far = this.findGrab(a, true)?.point ?? null;
        }
      }
    }
    this.marker.visible = h.mode === 'touch' && (h.dragging || h.isPending);
    const mat = this.marker.material as THREE.MeshBasicMaterial;
    if (far) {
      this.marker.position.copy(far);
      this.marker.scale.setScalar(1.6);
      mat.color.setHex(0xff3b30);
      mat.opacity = 0.8;
    } else {
      if (this.marker.visible) h.targetWorld(this.marker.position);
      this.marker.scale.setScalar(1);
      mat.color.setHex(0xf2c94c);
      mat.opacity = 0.55;
    }
    this.farTarget = far;

    for (const p of this.props) {
      p.mesh.scale.setScalar(1);
      (p.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
    }
    for (const hand of Object.values(this.player.hands)) {
      const prop = findProp(this.props, hand.heldBody);
      if (!prop) continue;
      (prop.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x553300);
      // 쥐어짜는 물건은 눌린 것처럼 납작하게 (판정은 3단계에서)
      if (hand.squeeze > 0) prop.mesh.scale.set(1 + hand.squeeze * 0.12, 1 - hand.squeeze * 0.25, 1 + hand.squeeze * 0.12);
    }
  }
}

/** 선분 ab 위에서 광선(origin, dir)과 가장 가까운 점 */
function closestOnSegmentToRay(a: THREE.Vector3, b: THREE.Vector3, origin: THREE.Vector3, dir: THREE.Vector3) {
  const u = b.clone().sub(a);
  const w0 = a.clone().sub(origin);
  const uu = u.dot(u);
  const ud = u.dot(dir);
  const dd = dir.dot(dir);
  const uw = u.dot(w0);
  const dw = dir.dot(w0);
  const denom = uu * dd - ud * ud;
  let s = denom > 1e-8 ? (ud * dw - dd * uw) / denom : 0;
  s = Math.min(1, Math.max(0, s));
  return a.clone().addScaledVector(u, s);
}
