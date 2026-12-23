import * as THREE from 'three';
import { gore } from './gore';
import { MONSTERS } from './monsters';
import { abilities, pushOut } from './abilities';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { Player, HALF, RADIUS, type PlayerFeedback, type Side } from './player';
import { ApeDriver } from './apeAI';
import { Ragdoll, type Part } from './ragdoll';
import { WEAPON_KINDS, buildWeaponMesh, type Seg, type WeaponKind, type WeaponSystem } from './weapons';
import type { Feedback } from './feedback';
import type { Prop } from './props';
import type { Hand } from './hand';
import { CELL, WATER_Y, type Facility } from './facility';
import type { Door } from './devices';
import type { VoiceKind } from './goreSound';
import { QUERY_NO_HANDS } from './physicsGroups';
import { EscapeGame } from './escape';

/**
 * 술래 모드 판 관리자 (기획서 5장, 개발 6단계 — 혼자 AI 상대).
 * - 참가자 = 나 + AI(aiCount). 판마다 몬스터를 랜덤으로 뽑음 → 나도, AI도 몬스터·생존자 둘 다 될 수 있음.
 * - 흐름: 소개(3초, 모두 멈춤) → 숨는 시간(몬스터만 멈춤) → 사냥(roundSeconds) → 결과 → 다음 판.
 * - 생존자: 자유(유인원 몸) → 잡힘(같은 자리에 부위 분리 인형, 스스로 탈출 불가)
 *   → 놓아주면 쓰러짐 → getUpMs 뒤 살아 있으면 일어남 (잃은 팔은 못 밀고, 잃은 다리마다 느려짐)
 *   → 머리·몸통을 잃으면 죽음 (시체는 판 끝까지 남음).
 * - AI도 사람과 같은 몸·같은 규칙 (Q/E로 움직이고, 손으로 잡음) → 나중에 AI 자리를 사람이 대신 채움.
 */

const INTRO_SEC = 3;
/** 길 다시 찾는 간격 (ms) */
const REPATH_MS = 700;

export type Role = 'monster' | 'survivor';
/** escaped = 탈출 모드에서 출구로 나감 (판에서 빠짐) */
export type LifeState = 'free' | 'caught' | 'down' | 'dead' | 'escaped';
/** hide = 숨바꼭질 (기본) · escape = 탈출 모드 (열쇠 모아 출구로) */
export type GameMode = 'hide' | 'escape';
export type Phase = 'idle' | 'intro' | 'hide' | 'hunt' | 'result';

/** AI 몸이 내는 소리는 안 냄 (내 귀에 다 들리면 시끄러움) */
const SILENT: PlayerFeedback = { plant() {}, beat() {}, stagger() {}, jump() {}, whiff() {}, blocked() {} };

export interface Participant {
  id: number;
  name: string;
  isMe: boolean;
  ape: Player;
  doll: Ragdoll;
  /** AI만: 팔 미는 손발 */
  driver: ApeDriver | null;
  role: Role;
  life: LifeState;
  /** 이번 판에 인형을 한 번이라도 꺼냈는지 (처음이면 새 인형, 아니면 잃은 부위 그대로) */
  dollUsed: boolean;
  /** 아무도 안 쥐고 있게 된 시각 (일어나기 계산) */
  releasedAt: number;
  deathReason: string;
  /** 이번 판에 처치한 수 (몬스터) — 결과 화면용 */
  kills: number;
  // ---- AI 판단 ----
  goal: THREE.Vector3 | null;
  nextThink: number;
  lastSeen: THREE.Vector3 | null;
  fleeing: boolean;
  /** 길찾기: 지나갈 칸 중심점들 */
  path: THREE.Vector3[];
  pathAt: number;
  pathTo: THREE.Vector3 | null;
  /** 생존자: 숨은 자리에서 이 시각까지 쉼 (지나면 자리를 옮김) */
  restUntil: number;
  /** 몬스터: 서두르는 중 (핑·소리·추격) — 더 빨리 달림 */
  rushing: boolean;
  /** 몬스터: 마지막으로 본 곳에 도착한 뒤 주변을 뒤지는 시간 끝 */
  searchUntil: number;
  /** 생존자: 지난번 잰 몬스터와의 거리 (다가오는지 판단) */
  lastMonsterDist: number;
  /** 물에 들어가 있는지 (첨벙 소리용) */
  wet: boolean;
  /** 몬스터: 마지막으로 생존자 단서(봄·들음·핑)를 얻은 시각 → 오래 없으면 "감"으로 찾아감 */
  lastLeadAt: number;
  /** 목소리 높낮이 (비명·신음) */
  voice: number;
  /** 다음 신음·비명을 낼 수 있는 시각 */
  voiceAt: number;
  /** 지금 내는 소리의 세기 순위 (더 센 소리만 끊고 들어감) */
  voicePri: number;
}

interface AiHold {
  victim: Participant;
  hand: Hand;
  killAt: number;
  dropAt: number;
  /** 처형 단계 (무기마다 여러 번 공격) */
  step: number;
}

export interface RoundDeps {
  world: RAPIER.World;
  scene: THREE.Scene;
  fx: Feedback;
  me: Player;
  weapons: WeaponSystem;
  /** 손으로 쥘 수 있는 것 목록 (handController와 같은 배열 — 여기서 내용을 바꿈) */
  grabbables: Prop[];
  /** 연습장 물건·더미 인형 (판 동안 쥘 수 있는 것에 같이 넣음) */
  baseGrabbables: Prop[];
  /** 술래 맵들 (7단계 노란 사무실, 8단계 수영장) — 판마다 하나를 골라 씀 */
  maps: Facility[];
}

export class Round {
  phase: Phase = 'idle';
  /** 이번 판 단계가 끝나는 시각 (performance.now 기준 ms) */
  phaseEnd = 0;
  roundNo = 0;
  monster: Participant | null = null;
  /** 지금 판 맵 · 맵 고르기 ('random' 또는 맵 id, 시작 화면에서 정함) */
  map: Facility;
  mapChoice = 'random';
  /** 모드 고르기 (시작 화면) · 이번 판 모드 */
  modeChoice: GameMode = 'hide';
  mode: GameMode = 'hide';
  /** 탈출 모드: 열쇠·출구 */
  readonly escape: EscapeGame;
  private lastMapAt = new Map<string, number>();
  /** 정전 시작 · 끝 시각 */
  private blackoutAt = Infinity;
  private blackoutUntil = 0;
  /** 내가 쓸 수 있는 레버가 가까이 있으면 그 문 (화면 안내용) */
  leverNear: Door | null = null;
  readonly list: Participant[] = [];
  /** 결과 문구 */
  resultText = '';
  monsterWon = false;
  nextPingAt = 0;
  /** 가장 최근 소나 핑 위치 (AI 몬스터가 앎) */
  private pingSpots: { p: Participant; at: THREE.Vector3 }[] = [];
  private pingShowUntil = 0;
  private pingMarks: THREE.Mesh[] = [];
  private aiHold: AiHold | null = null;
  private aiWeapon: THREE.Group | null = null;
  private aiWeaponKind: WeaponKind = 'cleaver';
  private swingUntil = 0;
  private aiSlamReady = 0;
  private aiStrikeReady = 0;
  private lastSlam = -1e9;
  /** 나에게 보여 줄 짧은 알림 */
  notice = '';
  noticeUntil = 0;
  private pool: Participant[] = [];
  private meP: Participant;

  constructor(private d: RoundDeps) {
    this.map = d.maps[0];
    this.escape = new EscapeGame(d.scene);
    this.meP = this.makeParticipant(0, '나', true, d.me);
    this.hookWeapons();
    // 소나 핑 표시: 벽 너머로도 보이는 빨간 기둥 (깊이 검사 끔)
    const geo = new THREE.CylinderGeometry(0.35, 0.35, 7, 10, 1, true).translate(0, 3.5, 0);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.5, depthTest: false, fog: false, side: THREE.DoubleSide }),
      );
      m.renderOrder = 20;
      m.visible = false;
      d.scene.add(m);
      this.pingMarks.push(m);
    }
  }

  get me() {
    return this.meP;
  }
  get monsterSpawn() {
    return this.map.monsterSpawn;
  }
  get survivorSpawn() {
    return this.map.survivorSpawn;
  }
  private get nav() {
    return this.map.nav;
  }
  get active() {
    return this.phase !== 'idle';
  }
  get iAmMonster() {
    return this.active && this.monster?.isMe === true;
  }
  /** 내 조작이 잠겼는지 (잡혔거나 쓰러졌거나 죽음) */
  get meLocked() {
    return this.active && this.meP.life !== 'free';
  }
  /** 무기를 쓸 수 있는지: 연습장이거나 내가 몬스터 */
  get weaponAllowed() {
    return !this.active || this.iAmMonster;
  }
  get survivors() {
    return this.list.filter((p) => p.role === 'survivor');
  }
  /** 아직 판 안에 있는 생존자 수 (죽거나 탈출하면 빠짐) */
  get aliveCount() {
    return this.survivors.filter((p) => !this.gone(p)).length;
  }
  get escapedCount() {
    return this.survivors.filter((p) => p.life === 'escaped').length;
  }
  /** 판에서 빠진 생존자 (죽음·탈출) */
  gone(p: Participant) {
    return p.life === 'dead' || p.life === 'escaped';
  }
  /** 모든 인형 (무기 판정·손 힘 계산용) */
  get dolls() {
    return [this.meP, ...this.pool].map((p) => p.doll);
  }
  /** AI 손 포함 모든 손 (인형 관절 판정에 씀) */
  get aiHands(): Hand[] {
    return this.pool.flatMap((p) => [p.ape.hands.left, p.ape.hands.right]);
  }
  get aiBodies() {
    return this.pool.flatMap((p) => [p.ape.body, p.ape.hands.left.body, p.ape.hands.right.body]);
  }

  private makeParticipant(id: number, name: string, isMe: boolean, ape: Player): Participant {
    const p: Participant = {
      id,
      name,
      isMe,
      ape,
      doll: null as unknown as Ragdoll,
      driver: isMe ? null : new ApeDriver(ape),
      role: 'survivor',
      life: 'free',
      dollUsed: false,
      releasedAt: 0,
      deathReason: '',
      kills: 0,
      goal: null,
      nextThink: 0,
      lastSeen: null,
      fleeing: false,
      path: [],
      pathAt: 0,
      pathTo: null,
      restUntil: 0,
      rushing: false,
      searchUntil: 0,
      lastMonsterDist: 1e9,
      wet: false,
      lastLeadAt: 0,
      voicePri: 0,
      voice: 0.85 + ((id * 0.37) % 1) * 0.35,
      voiceAt: 0,
    };
    const fx = this.d.fx;
    p.doll = new Ragdoll(this.d.world, this.d.scene, this.map.survivorSpawn, {
      detach: (_part, at, why) => {
        if (why === 'cut') fx.cut(at);
        else fx.snap(at);
        this.cry(p, 'scream');
      },
      sliced: (_part, at) => {
        fx.cut(at);
        this.cry(p, 'scream');
      },
      destroy: (_part, at) => {
        fx.crunch(at);
        this.cry(p, 'scream');
      },
      hit: (_part, at, s) => {
        fx.hit(at, s);
        if (s > 0.6) this.cry(p, s > 0.9 ? 'pain' : 'grunt');
      },
      death: (reason) => this.onDeath(p, reason),
    });
    p.doll.setActive(false);
    ape.onLand = (fall) => this.landed(p, fall);
    return p;
  }

  /**
   * 손 닿으면 잡기: 비어 있는 내 손(터치로 뻗은 손이든, 달리며 바닥을 짚는 손이든)이
   * 자유로운 생존자 몸이나 쓰러진 인형 부위에 monsterTouchCatch 거리 안으로 닿으면 바로 그 손으로 쥠.
   */
  private touchCatch() {
    const me = this.d.me;
    const reach = move.monsterTouchCatch;
    for (const side of ['left', 'right'] as Side[]) {
      const h = me.hands[side];
      if (h.hold !== 'none' || me.armLost[side]) continue;
      const hp = h.mode === 'touch' ? h.position : me.visualHand(side);
      for (const p of this.survivors) {
        if (p.life === 'free') {
          const c = this.posOf(p);
          const dy = THREE.MathUtils.clamp(hp.y - c.y, -HALF, HALF);
          const axis = new THREE.Vector3(c.x, c.y + dy, c.z);
          if (hp.distanceTo(axis) > RADIUS + reach) continue;
          // 몸 겉면 (손 쪽)을 쥐고 인형으로 바꿈
          const dir = hp.clone().sub(axis);
          if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
          const grip = axis.clone().addScaledVector(dir.normalize(), RADIUS);
          if (h.mode !== 'touch') h.enterTouch(hp);
          h.cancelPending();
          this.toDoll(p);
          h.grabNow(p.doll.parts.torso.body, grip);
          h.setTarget(grip);
          return;
        }
        if (p.life === 'down') {
          // 쓰러진 생존자: 손 닿은 부위를 쥠 (시체는 닿기만 해선 안 집음)
          const part = Object.values(p.doll.parts).find((q) => q.body.isEnabled() && p.doll.containsPoint(q, hp, reach));
          if (!part) continue;
          if (h.mode !== 'touch') h.enterTouch(hp);
          h.cancelPending();
          h.grabNow(part.body, hp);
          h.setTarget(hp);
          return;
        }
      }
    }
  }

  /** 무기와 연결: 내가 몬스터일 때 달리는 생존자도 무기로 맞음 (사용자 결정 2026-12-18) */
  private hookWeapons() {
    const w = this.d.weapons;
    w.extraTargets = () =>
      this.iAmMonster && this.phase === 'hunt' ? this.survivors.filter((p) => p.life === 'free').map((p) => this.posOf(p)) : [];
    w.beforeJudge = (prev, now, speed) => this.weaponVsRunners(prev, now, speed);
  }

  /** 점프 후 착지: 분쇄자면 충격파 */
  private landed(p: Participant, fall: number) {
    if (!this.active || p !== this.monster || this.aiWeaponKind !== 'hammer' || this.phase !== 'hunt') return;
    const now = performance.now();
    if (fall < move.slamMinFall || now - this.lastSlam < move.hammerSlamCooldownMs) return;
    this.lastSlam = now;
    const t = p.ape.body.translation();
    this.shockwave(new THREE.Vector3(t.x, p.ape.feetY, t.z));
    if (p.isMe) this.say('쿵! 충격파', 900);
  }

  /** 이번 판 몬스터 종류 (= 무기 종류) */
  get monsterKind(): WeaponKind {
    return this.aiWeaponKind;
  }
  get monsterInfo() {
    return MONSTERS[this.aiWeaponKind];
  }

  /**
   * 분쇄자 착지 충격파 (나·AI 똑같이, 사용자 결정: 점프 후 착지하면 주변에 충격파): 반경 안의 달리는 생존자는 넘어져 인형이 되고,
   * 인형·물건은 바깥·위로 날아감.
   */
  private shockwave(at: THREE.Vector3) {
    if (this.phase !== 'hunt') return;
    const R = move.hammerSlamRadius;
    const now = performance.now();
    abilities()?.shockRing(at, R);
    // 분쇄자 충격파: 가까운 닫힌 철문도 부숨
    for (const d of this.map.devices.doors)
      if (d.state === 'closed' && d.center.distanceTo(at.clone().setY(0)) < R + 1 && this.map.devices.breakDoor(d)) this.doorBroken(d.center);
    for (const p of this.survivors) {
      if (p.life !== 'free' || this.posOf(p).distanceTo(at) > R) continue;
      this.toDoll(p);
      p.life = 'down';
      p.releasedAt = now;
      if (p.isMe) this.say('충격파에 넘어졌어요!', 2000);
    }
    for (const p of this.list) {
      if (!p.doll.active) continue;
      for (const part of Object.values(p.doll.parts)) if (part.body.isEnabled()) pushOut(part.body, at, R, move.hammerSlamPush);
    }
    const mb = this.monster?.ape.body.handle;
    for (const g of this.d.grabbables) if (g.body.isEnabled() && g.body.isDynamic() && g.body.handle !== mb) pushOut(g.body, at, R, move.hammerSlamPush);
  }

  /** 내가 몬스터일 때 자유로운 생존자 몸: 조준 보조 반경을 넓히고 팔 닿는 거리를 늘림 */
  grabBoost(body: RAPIER.RigidBody) {
    if (!this.iAmMonster || this.phase !== 'hunt') return null;
    const s = this.survivors.find((p) => p.life === 'free' && p.ape.body.handle === body.handle);
    if (!s) return null;
    return { px: move.monsterGrabAssist, reach: Math.max(0, move.monsterGrabReach - move.armReach - 0.7) };
  }

  /**
   * 무기가 지나간 구간이 자유로운 생존자 몸(캡슐)을 지나가면 → 그 자리에서 인형으로 바꿈.
   * 바로 이어서 무기 판정이 그 인형에 대해 이루어지므로, 세기·부위 판정은 잡힌 생존자와 똑같음.
   */
  private weaponVsRunners(prev: Seg, now: Seg, speed: number) {
    if (!this.iAmMonster || this.phase !== 'hunt' || speed < move.slashMinSpeed) return;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 3; i++) {
      const a = prev[0].clone().lerp(now[0], i / 3);
      const b = prev[1].clone().lerp(now[1], i / 3);
      for (let j = 0; j <= 5; j++) pts.push(a.clone().lerp(b, j / 5));
    }
    for (const p of this.survivors) {
      if (p.life !== 'free') continue;
      const c = this.posOf(p);
      const inside = pts.some((q) => {
        const dy = THREE.MathUtils.clamp(q.y - c.y, -HALF, HALF);
        return q.distanceTo(new THREE.Vector3(c.x, c.y + dy, c.z)) <= RADIUS + move.weaponRunnerMargin;
      });
      if (!inside) continue;
      this.toDoll(p);
      p.releasedAt = performance.now(); // 맞고 쓰러짐 → getUpMs 뒤 살아 있으면 일어남
      p.life = 'down';
    }
  }

  /** AI 수만큼 유인원 준비 (모자라면 새로 만들고, 남으면 꺼 둠) */
  private ensurePool(n: number) {
    while (this.pool.length < n) {
      const i = this.pool.length + 1;
      // AI 발소리: 내 귀에 거리만큼 작게 (몬스터는 무겁게)
      const holder: { p: Participant | null } = { p: null };
      const fb: PlayerFeedback = {
        ...SILENT,
        plant: (pt, _kind, s) => {
          if (holder.p && holder.p.ape.active && this.active) {
            const followed = this.gone(this.meP) && holder.p === this.monster;
            this.d.fx.remoteStep(pt, holder.p.role === 'monster', s, followed);
          }
        },
      };
      const ape = new Player(this.d.world, this.d.scene, new THREE.Vector3(0, -50 - i * 3, 0), fb);
      holder.p = this.makeParticipant(i, `AI ${i}`, false, ape);
      this.pool.push(holder.p);
    }
    for (let i = 0; i < this.pool.length; i++) if (i >= n) this.pool[i].ape.setActive(false);
    this.list.length = 0;
    this.list.push(this.meP, ...this.pool.slice(0, n));
  }

  // ------------------------------------------------------------------ 판 흐름

  /** AI 판 시작 (시작 화면 "AI랑 하기") */
  start(now: number) {
    this.newRound(now);
  }

  /** 이번 판 맵: 고른 맵, 무작위면 가장 오래 안 한 맵 (처음엔 새 맵부터) */
  private pickMap(now: number) {
    const maps = this.d.maps;
    let next = maps.find((m) => m.id === this.mapChoice);
    if (!next) {
      const order = [...maps].reverse(); // 나중에 추가된 맵(새 맵)이 먼저
      next = order.reduce((a, b) => ((this.lastMapAt.get(b.id) ?? -1) < (this.lastMapAt.get(a.id) ?? -1) ? b : a));
    }
    this.lastMapAt.set(next.id, now);
    for (const m of maps) if (m !== next) m.exit();
    this.map = next;
    next.enter(this.d.scene);
  }

  private newRound(now: number) {
    this.roundNo++;
    this.pickMap(now);
    gore()?.clearWorld();
    abilities()?.clear();
    this.visited.clear();
    this.ensurePool(Math.round(move.aiCount));
    this.releaseAiHold();
    this.d.weapons.putAway();
    // 몬스터 랜덤 (기획서 5.3 [가설]: 랜덤)
    this.monster = this.list[Math.floor(Math.random() * this.list.length)];
    this.aiWeaponKind = WEAPON_KINDS[Math.floor(Math.random() * WEAPON_KINDS.length)];
    if (this.monster.isMe) this.d.weapons.kind = this.aiWeaponKind; // 몬스터 무기는 판마다 4종 중 랜덤
    let s = 0;
    const survivorsN = this.list.length - 1;
    for (const p of this.list) {
      p.role = p === this.monster ? 'monster' : 'survivor';
      p.life = 'free';
      p.dollUsed = false;
      p.deathReason = '';
      p.kills = 0;
      p.goal = null;
      p.lastSeen = null;
      p.fleeing = false;
      p.nextThink = 0;
      p.path = [];
      p.pathTo = null;
      p.restUntil = 0;
      p.rushing = false;
      p.searchUntil = 0;
      p.lastMonsterDist = 1e9;
      p.doll.setActive(false);
      p.ape.setActive(true);
      p.ape.armLost = { left: false, right: false };
      this.applyPower(p);
      p.ape.setMonsterLook(p.role === 'monster', this.aiWeaponKind);
      // 몬스터 크기 = 기본 몬스터 크기 × 종류별 배율 (도살자 작음, 분쇄자 큼)
      p.ape.setSize(p.role === 'monster' ? move.monsterSize * this.monsterInfo.size() : 1); // 기준 이미지: 몬스터는 생존자보다 훨씬 큼 (사용자 결정 2배)
      let at: THREE.Vector3;
      if (p.role === 'monster') at = this.monsterSpawn.clone();
      else {
        // 생존자: 시작 위치 주변에 둥글게
        const a = (s++ / Math.max(1, survivorsN)) * Math.PI * 2 + 0.4;
        const c = this.survivorSpawn;
        at = new THREE.Vector3(c.x + Math.cos(a) * 2.2, c.y, c.z + Math.sin(a) * 1.6);
      }
      p.ape.respawn(at);
      p.ape.facing = p.role === 'monster' ? 0 : Math.PI; // 몬스터는 생존자 쪽(+z), 생존자는 벽 쪽
      p.driver?.stop(now);
    }
    this.mode = this.modeChoice;
    if (this.mode === 'escape') this.escape.setup(this.map, this.survivorSpawn, this.monsterSpawn);
    else this.escape.clear();
    this.updateGrabbables();
    this.setPhase('intro', now, INTRO_SEC);
    this.d.fx.horn(true);
  }

  private setPhase(phase: Phase, now: number, sec: number) {
    this.phase = phase;
    this.phaseEnd = now + sec * 1000;
    const frozenAll = phase === 'intro' || phase === 'result';
    for (const p of this.list) p.ape.frozen = frozenAll || (phase === 'hide' && p.role === 'monster');
    if (phase === 'hunt') {
      if (this.monster) this.monster.lastLeadAt = -1e9; // 사냥 시작하자마자 생존자 쪽으로
      this.nextPingAt = now + move.pingIntervalSec * 1000;
      this.blackoutAt = move.blackoutSec > 0 ? now + move.roundSeconds * this.map.huntScale * 1000 * (0.25 + Math.random() * 0.4) : Infinity;
      this.d.fx.horn(false);
    }
    if (phase === 'hide') {
      for (const p of this.list) if (!p.isMe && p.role === 'survivor') p.goal = this.pickHideSpot(p);
    }
  }

  /** 몬스터 능력치 (나·AI 똑같이): 빠름·힘·몸무게. 생존자는 기본값 */
  private applyPower(p: Participant) {
    const m = p.role === 'monster';
    p.ape.pushScale = m ? move.monsterPower * this.monsterInfo.speed() : 1;
    p.ape.jumpScale = m ? move.monsterJumpScale : 1;
    p.ape.massScale = m ? move.monsterMassScale : 1;
    p.ape.holdSlows = !m || move.monsterHoldSlow >= 1;
    p.ape.hands.left.strength = p.ape.hands.right.strength = m ? move.monsterStrength : 1;
    p.doll.breakScale = m ? 1 : move.monsterTearScale; // 생존자 인형은 몬스터가 쉽게 뜯음
    if (p.isMe) {
      this.d.weapons.strongScale = m ? move.monsterStrongHitScale : 1;
      this.d.fx.heavySteps = m; // 내가 몬스터면 내 발소리도 무겁게
    }
  }

  /** 손으로 쥘 수 있는 것: 기본 물건 + 자유로운 생존자 몸 + 인형 부위 */
  private updateGrabbables() {
    const g = this.d.grabbables;
    g.length = 0;
    g.push(...this.d.baseGrabbables);
    if (!this.active) return;
    for (const p of this.list) {
      if (p.isMe) continue;
      g.push({ body: p.ape.body, mesh: p.ape.bodyMesh, home: this.survivorSpawn.clone() });
      g.push(...p.doll.asProps());
    }
  }

  /** 탈출 모드: 열쇠 줍기 · 출구 열기 · 탈출 (생존자가 가까이 가면 저절로) */
  private updateEscape(now: number) {
    const e = this.escape;
    const near = (a: THREE.Vector3, b: THREE.Vector3, r: number) => Math.hypot(a.x - b.x, a.z - b.z) < r && Math.abs(a.y - (b.y + 0.6)) < 1.3;
    for (const p of this.survivors) {
      if (p.life !== 'free') continue;
      const at = this.posOf(p);
      for (const k of e.keys) {
        if (k.taken || !near(at, k.at, 1.6)) continue;
        e.take(k);
        this.d.fx.keyPick(false);
        this.noise(k.at, move.escapeKeyNoise); // 주울 때 소리 → 가까운 몬스터가 들음
        const left = e.need - e.got;
        const who = p.isMe ? '열쇠를 주웠다!' : `${p.name}가 열쇠를 주웠어요`;
        if (left) this.say(`${who} (남은 열쇠 ${left}개)`, 2500);
        else {
          e.openExit();
          this.d.fx.keyPick(true);
          this.say('열쇠를 다 모았다! 출구가 열렸어요 — 초록 빛기둥으로!', 3500);
          this.noise(e.exitAt, Infinity); // 몬스터도 출구가 열린 걸 앎
        }
      }
      if (e.open && near(at, e.exitAt, 1.8)) {
        p.life = 'escaped';
        p.goal = null;
        p.driver?.stop(now);
        p.ape.setActive(false);
        this.d.fx.keyPick(true);
        this.say(p.isMe ? '탈출 성공! 몬스터 시점으로 관전해요' : `${p.name} 탈출!`, 2500);
      }
    }
  }

  /** AI 생존자의 탈출 목표: 출구가 열렸으면 출구, 아니면 (셋 중 둘은) 가장 가까운 열쇠 */
  private escapeGoal(p: Participant, from: THREE.Vector3) {
    const e = this.escape;
    if (e.open) return e.exitAt.clone().setY(e.exitAt.y + 0.6);
    if (p.id % 3 === 0) return null; // 몇 명은 숨어 있다가 출구가 열리면 나감
    let best: THREE.Vector3 | null = null;
    for (const k of e.keys) if (!k.taken && (!best || k.at.distanceTo(from) < best.distanceTo(from))) best = k.at;
    return best ? best.clone().setY(best.y + 0.6) : null;
  }

  /** 탈출 모드 끝: 생존자 절반 이상 탈출하면 생존자 승리 (사용자 결정) */
  private finishEscape(now: number) {
    const total = this.survivors.length;
    const out = this.escapedCount;
    const won = out * 2 >= total;
    this.monsterWon = !won;
    this.resultText = won ? `생존자 승리! ${out}/${total}명 탈출` : `몬스터 승리! 탈출 ${out}/${total}명 (절반 못 넘음)`;
    this.setPhase('result', now, move.resultSeconds);
    this.d.fx.horn(won);
  }

  private finish(now: number, monsterWon: boolean) {
    this.monsterWon = monsterWon;
    const alive = this.survivors.filter((p) => p.life !== 'dead');
    const who = this.monster!.isMe ? '내가' : `${this.monster!.name}가`;
    if (monsterWon) this.resultText = `몬스터 승리! ${who} 생존자를 모두 처치했어요.`;
    else this.resultText = `생존자 승리! ${alive.length}명 살아남음 (${alive.map((p) => p.name).join(', ')})`;
    this.setPhase('result', now, move.resultSeconds);
    this.d.fx.horn(!monsterWon);
  }

  // ------------------------------------------------------------------ 잡기 · 놓기 · 죽음

  /** 생존자를 잡음: 유인원 몸을 끄고 같은 자리에 인형을 켬 */
  private toDoll(p: Participant) {
    const t = p.ape.body.translation();
    const v = p.ape.body.linvel();
    const at = new THREE.Vector3(t.x, t.y + 0.02, t.z);
    p.driver?.stop(performance.now());
    p.ape.setActive(false);
    if (!p.dollUsed) {
      p.doll.setActive(true, at, v);
      p.dollUsed = true;
    } else {
      p.doll.restand(at, v);
    }
    p.life = 'caught';
    this.d.fx.caught(at);
    this.cry(p, 'scream');
    if (p.isMe) this.say('잡혔다! 스스로는 못 빠져나가요… (말은 할 수 있음)', 3000);
  }

  /** 놓아준 생존자가 일어남 */
  private getUp(p: Participant) {
    const t = p.doll.torsoPos();
    const lost = (n: 'armL' | 'armR' | 'legL' | 'legR') => !p.doll.parts[n].attached;
    p.ape.armLost = { left: lost('armL'), right: lost('armR') };
    const legs = (lost('legL') ? 1 : 0) + (lost('legR') ? 1 : 0);
    p.ape.pushScale = Math.pow(move.legLostScale, legs);
    p.doll.stow();
    p.ape.setActive(true);
    p.ape.respawn(new THREE.Vector3(t.x, Math.max(t.y, 0) + 0.65, t.z));
    p.life = 'free';
    p.goal = null;
    p.nextThink = 0;
    if (p.isMe) this.say('일어났다! 도망쳐!', 2000);
  }

  private onDeath(p: Participant, reason: string) {
    if (!this.active || p.role !== 'survivor' || this.gone(p)) return;
    p.life = 'dead';
    p.deathReason = reason;
    this.deathSound(p, reason);
    if (this.monster) this.monster.kills++;
    this.say(p.isMe ? `죽었어요 (${reason}) — 몬스터 시점으로 관전` : `${p.name} 처치됨 (${reason})`, 2500);
  }

  /** 이 생존자의 인형 부위를 몬스터가 쥐고 있는지 */
  private heldByMonster(p: Participant) {
    const m = this.monster;
    if (!m) return false;
    const hands = [m.ape.hands.left, m.ape.hands.right];
    if (hands.some((h) => h.hold === 'object' && p.doll.partOf(h.heldBody))) return true;
    if (abilities()?.isPinned(p.doll)) return true; // 창으로 벽에 박힘: 못 일어남
    if (m.isMe) {
      const w = this.d.weapons;
      if (w.impaledPart?.owner === p.doll || w.clampedPart?.owner === p.doll) return true;
    }
    return false;
  }

  /** 비명·신음 (세기 순위가 높은 소리는 낮은 소리를 끊고 들어감) */
  private cry(p: Participant, kind: VoiceKind, force = false) {
    if (!move.voiceOn) return; // 사용자 요청 "비명은 빼" (튜닝 "소리"에서 다시 켤 수 있음)
    if (p.role !== 'survivor' || this.gone(p) || p.doll.dead) return;
    const now = performance.now();
    const pri = { groan: 1, grunt: 2, pain: 3, scream: 4, death: 5 }[kind];
    if (!force && now < p.voiceAt && pri <= p.voicePri) return;
    const len = { groan: 1300, grunt: 350, pain: 750, scream: 2300, death: 2400 }[kind];
    p.voicePri = pri;
    p.voiceAt = now + len * (0.85 + Math.random() * 0.4);
    this.d.fx.voice(p.id, kind, this.posOf(p), p.voice);
  }

  /** 죽을 때: 머리가 없으면 소리 없이 피만, 아니면 꾸르륵. 그 뒤 피 떨어지는 소리 */
  private deathSound(p: Participant, reason: string) {
    const at = this.posOf(p);
    if (reason.includes('머리')) {
      this.d.fx.hush(p.id);
    } else if (move.voiceOn) this.d.fx.voice(p.id, 'death', at, p.voice);
    p.voicePri = 5;
    p.voiceAt = Infinity;
    for (let i = 0; i < 7; i++) {
      setTimeout(() => this.active && this.d.fx.sfx('drip', this.posOf(p), 0.6, 0.8 + Math.random() * 0.5, 0), 600 + i * (350 + Math.random() * 600));
    }
  }

  private say(text: string, ms: number) {
    this.notice = text;
    this.noticeUntil = performance.now() + ms;
  }

  /** 결과 화면에서 "다음 판" 버튼: 바로 다음 판으로 */
  skipResult(now: number) {
    if (this.phase === 'result') this.phaseEnd = now;
  }

  // ------------------------------------------------------------------ 매 물리 단계

  fixedUpdate(dt: number, now: number) {
    if (!this.active) return;

    // 단계 넘기기
    if (now >= this.phaseEnd) {
      if (this.phase === 'intro') this.setPhase('hide', now, move.hideSeconds);
      else if (this.phase === 'hide') this.setPhase('hunt', now, move.roundSeconds * this.map.huntScale);
      else if (this.phase === 'hunt') {
        if (this.mode === 'escape') this.finishEscape(now);
        else this.finish(now, false);
      }
      else if (this.phase === 'result') {
        this.newRound(now);
        return;
      }
    }

    // 소나 핑
    if (this.phase === 'hunt' && now >= this.nextPingAt) {
      this.nextPingAt = now + move.pingIntervalSec * 1000;
      this.ping(now);
    }

    // 내가 몬스터: 손으로 생존자 몸을 쥐면 → 인형으로 바꾸고 그 손이 인형을 쥠
    if (this.iAmMonster && this.phase === 'hunt') {
      for (const side of ['left', 'right'] as Side[]) {
        const h = this.d.me.hands[side];
        // 바로 잡기: 생존자 몸을 쥐러 가는 중이고 어깨에서 monsterGrabReach 안이면 손이 닿기를 기다리지 않음
        // (AI 몬스터가 aiCatchRange 안에서 바로 잡는 것과 같은 규칙)
        const target = h.pendingBody;
        const runner = target && this.list.find((p) => p.role === 'survivor' && p.life === 'free' && p.ape.body.handle === target.handle);
        if (runner) {
          const sh = this.d.me.shoulderWorld(side, new THREE.Vector3());
          const c = this.posOf(runner);
          if (sh.distanceTo(c) <= move.monsterGrabReach) {
            // 몸 겉면 (내 쪽)을 쥠
            const toMe = sh.clone().sub(c).setY(0);
            if (toMe.lengthSq() < 1e-4) toMe.set(0, 0, 1);
            h.cancelPending();
            h.grabNow(runner.ape.body, c.clone().addScaledVector(toMe.normalize(), RADIUS));
          }
        }
        if (h.hold !== 'object') continue;
        const victim = this.list.find((p) => p.role === 'survivor' && p.life === 'free' && p.ape.body.handle === h.heldBody?.handle);
        if (!victim) continue;
        const grip = h.position;
        h.release();
        this.toDoll(victim);
        h.grabNow(victim.doll.parts.torso.body, grip);
      }
    }
    // 내가 몬스터: 손을 갖다 대기만 해도 잡음 (사용자 요청 2026-12-18)
    if (this.iAmMonster && this.phase === 'hunt' && move.monsterTouchCatch > 0) this.touchCatch();

    // 생존자가 아닌 유인원 몸은 손에서 놓음 (몬스터 몸은 못 끌고 다님)
    for (const side of ['left', 'right'] as Side[]) {
      const h = this.d.me.hands[side];
      if (h.hold === 'object' && this.list.some((p) => p.role === 'monster' && !p.isMe && p.ape.body.handle === h.heldBody?.handle)) h.release();
    }

    // 생존자 상태: 잡힘 ↔ 쓰러짐 → 일어나기 / 맵 밖으로 떨어지면 죽음
    for (const p of this.survivors) {
      if (p.life === 'free') {
        if (p.ape.body.translation().y < -10) this.onDeath(p, '떨어짐');
        continue;
      }
      if (this.gone(p)) continue;
      if (p.doll.torsoPos().y < -10) {
        this.onDeath(p, '떨어짐');
        continue;
      }
      if (this.heldByMonster(p)) {
        p.life = 'caught';
        p.releasedAt = now;
        // 잡혀 있는 동안: 비명 → 숨 헐떡이며 또 비명
        if (now >= p.voiceAt) this.cry(p, Math.random() < 0.7 ? 'scream' : 'pain', true);
      } else {
        // 쓰러져 있으면 가끔 신음
        if (p.life === 'down' && now >= p.voiceAt && Math.random() < 0.02) this.cry(p, 'groan', true);
        if (p.life === 'caught') {
          p.life = 'down';
          p.releasedAt = now;
        }
        if (now - p.releasedAt >= move.getUpMs) this.getUp(p);
      }
    }

    // AI
    if (this.phase !== 'result') {
      for (const p of this.list) {
        if (p.isMe) continue;
        if (p.role === 'monster') this.thinkMonster(p, now, dt);
        else this.thinkSurvivor(p, now, dt);
      }
    }
    this.waterDrag(dt);
    this.updateDevices(dt, now);
    for (const p of this.pool) p.ape.fixedUpdate(dt, now);

    if (this.mode === 'escape' && this.phase === 'hunt') this.updateEscape(now);

    // 승패: 생존자 전원 처치 → 몬스터 승리 (탈출 모드: 남은 생존자가 없으면 탈출 수로 결정)
    if (this.phase === 'hunt' && this.aliveCount === 0) {
      if (this.mode === 'escape') this.finishEscape(now);
      else this.finish(now, true);
    }
  }

  /**
   * 맵 장치 (8단계 B): 셔터 움직임 · 유리 깨기 · 분쇄자가 닫힌 문 밀어 부수기 · 정전 · 레버 안내
   */
  private updateDevices(dt: number, now: number) {
    const dev = this.map.devices;
    dev.fixedUpdate(dt, now);
    // 유리: 몸·인형·물건이 세게 부딪히면 깨짐
    const bodies: { p: THREE.Vector3; v: THREE.Vector3; r: number }[] = [];
    const add = (b: RAPIER.RigidBody, r: number) => {
      const t = b.translation();
      const v = b.linvel();
      bodies.push({ p: new THREE.Vector3(t.x, t.y, t.z), v: new THREE.Vector3(v.x, v.y, v.z), r });
    };
    for (const p of this.list) {
      if (p.ape.active) add(p.ape.body, RADIUS * p.ape.size);
      else if (p.doll.active) add(p.doll.parts.torso.body, 0.3);
    }
    for (const g of this.d.grabbables) if (g.body.isDynamic() && !this.list.some((p) => p.ape.body.handle === g.body.handle)) add(g.body, 0.3);
    for (const b of dev.checkGlass(bodies)) {
      this.d.fx.glass(b.at, Math.min(2, b.speed / 5));
      this.noise(b.at, move.glassNoiseRange);
    }
    // 분쇄자: 닫힌 셔터에 몸을 붙이고 밀면 부숨
    const m = this.monster;
    if (m && this.monsterKind === 'hammer' && m.ape.active && this.phase === 'hunt') {
      const mp = this.posOf(m);
      for (const d of dev.doors) {
        if (dev.pressing(d, mp, RADIUS * m.ape.size)) {
          d.pushMs += dt * 1000;
          if (d.pushMs >= move.doorBreakMs && dev.breakDoor(d)) this.doorBroken(d.center);
        } else d.pushMs = Math.max(0, d.pushMs - dt * 500);
      }
    }
    // 정전
    if (this.phase === 'hunt' && now >= this.blackoutAt) {
      this.blackoutAt = Infinity;
      this.blackoutUntil = now + move.blackoutSec * 1000;
      this.map.setDark(this.d.scene, true);
      this.d.fx.powerDown();
      this.say('정전!', 1600);
    }
    if (this.map.dark && (now >= this.blackoutUntil || this.phase !== 'hunt')) {
      this.map.setDark(this.d.scene, false);
      this.d.fx.powerUp();
    }
    // 레버 안내 (내가 자유로운 생존자일 때)
    const me = this.meP;
    this.leverNear =
      this.active && me.role === 'survivor' && me.life === 'free' && (this.phase === 'hide' || this.phase === 'hunt') ? dev.nearestLever(this.posOf(me), move.leverReach) : null;
  }

  private doorBroken(at: THREE.Vector3) {
    this.d.fx.crunchBig(at.clone().setY(1.5));
    this.d.fx.slam(at.clone().setY(0.5), 1.5);
    this.noise(at, move.glassNoiseRange);
    if (this.monster?.isMe) this.say('철문을 부쉈다!', 1200);
  }

  /** 큰 소리: AI 몬스터가 들으면 그쪽으로 달려감 */
  noise(at: THREE.Vector3, range: number) {
    const m = this.monster;
    if (!m || m.isMe || this.phase !== 'hunt') return;
    if (this.posOf(m).distanceTo(at) > range) return;
    m.lastLeadAt = performance.now();
    m.lastSeen = at.clone();
    m.rushing = true;
    m.goal = null;
    m.path = [];
    m.pathTo = null;
  }

  /** 레버 쓰기 (Space / 폰 🚪): 생존자만. 되면 true */
  interact(p: Participant) {
    const now = performance.now();
    if (!this.active || p.role !== 'survivor' || p.life !== 'free' || (this.phase !== 'hide' && this.phase !== 'hunt')) return false;
    const d = this.map.devices.nearestLever(this.posOf(p), move.leverReach);
    if (!d || !this.map.devices.closeDoor(d, now, this.monsterKind !== 'hammer')) return false;
    this.d.fx.door(d.center.clone().setY(1.5));
    // 길이 막혔으니 몬스터 길 다시 찾기
    if (this.monster) {
      this.monster.path = [];
      this.monster.pathTo = null;
    }
    if (p.isMe) this.say('철문을 닫았다!', 1000);
    return true;
  }

  /**
   * 물 (수영장 맵): 물속에서 달리면 느려짐 (얕은 물 waterDrag, 깊은 풀 waterDragDeep).
   * 깊은 풀에서는 천천히 가라앉고, 물에 세게 떨어지면 첨벙.
   */
  private waterDrag(dt: number) {
    const nav = this.map.nav;
    for (const p of this.list) {
      if (!p.ape.active) continue;
      const b = p.ape.body;
      const t = b.translation();
      const at = new THREE.Vector3(t.x, t.y, t.z);
      const depth = nav.waterDepth(at);
      const wet = depth > 0 && t.y - 0.45 * p.ape.size < WATER_Y;
      const v = b.linvel();
      if (wet && !p.wet && v.y < -5) {
        this.d.fx.splash(new THREE.Vector3(t.x, WATER_Y, t.z), Math.min(2, -v.y / 6));
      }
      p.wet = wet;
      if (!wet) continue;
      const deep = depth > 0.8;
      // 몬스터는 몸이 커서 물을 헤치고 감 (덜 느려짐)
      const k = (deep ? move.waterDragDeep : move.waterDrag) * (p.role === 'monster' ? move.monsterWaterDrag : 1);
      const f = Math.exp(-k * dt);
      const fy = deep && t.y < WATER_Y ? Math.exp(-2.5 * dt) : 1;
      b.setLinvel({ x: v.x * f, y: v.y * fy, z: v.z * f }, true);
    }
  }

  private ping(now: number) {
    this.d.fx.ping();
    this.pingSpots = this.survivors.filter((p) => !this.gone(p)).map((p) => ({ p, at: this.posOf(p) }));
    this.pingShowUntil = now + move.pingShowSec * 1000;
    // AI 생존자: 핑에 걸리면 가끔 자리를 옮김
    for (const s of this.pingSpots) if (!s.p.isMe && s.p.life === 'free' && Math.random() < 0.5) s.p.goal = this.pickHideSpot(s.p);
    if (this.monster && !this.monster.isMe) {
      // AI 몬스터: 핑 위치 중 가장 가까운 곳으로
      const m = this.posOf(this.monster);
      const near = this.pingSpots.slice().sort((a, b) => a.at.distanceTo(m) - b.at.distanceTo(m))[0];
      if (near && !this.aiHold) {
        // 핑 찍힌 곳으로 전력 질주
        this.monster.lastSeen = near.at.clone();
        this.monster.goal = null;
        this.monster.rushing = true;
        this.monster.pathAt = 0;
        this.monster.lastLeadAt = now;
      }
    }
  }

  /** 참가자의 지금 위치 (유인원 몸 또는 인형 몸통) */
  posOf(p: Participant) {
    if (p.ape.active) {
      const t = p.ape.body.translation();
      return new THREE.Vector3(t.x, t.y, t.z);
    }
    return p.doll.torsoPos();
  }

  /** a가 b를 볼 수 있는지 (거리 + 벽에 안 가려짐) */
  private canSee(a: Participant, b: Participant, range = move.aiSightRange * (this.map.dark ? move.blackoutSight : 1)) {
    const from = this.posOf(a).add(new THREE.Vector3(0, 0.45 * a.ape.size, 0));
    const to = this.posOf(b).add(new THREE.Vector3(0, 0.2, 0));
    const dir = to.clone().sub(from);
    const dist = dir.length();
    if (dist > range) return false;
    if (dist < 0.01) return true;
    // 깊은 물속에 잠긴 몸은 가까이서만 보임 (수영장 맵)
    if (to.y < WATER_Y - 0.25 && this.map.nav.inWater(to) && dist > move.waterHideRange) return false;
    dir.divideScalar(dist);
    const ray = new RAPIER.Ray(from, dir);
    const hit = this.d.world.castRay(ray, dist, true, undefined, QUERY_NO_HANDS, undefined, a.ape.body, (c) => {
      const body = c.parent();
      if (!body) return true;
      // 다른 유인원·인형 몸은 시야를 안 막음 (벽·상자만 막음)
      if (this.list.some((q) => q.ape.body.handle === body.handle)) return false;
      if (this.list.some((q) => q.doll.partOf(body))) return false;
      return true;
    });
    return !hit || hit.timeOfImpact >= dist - 0.3;
  }

  /** 두 점 사이가 벽에 막혔는지 (눈높이) */
  private blocked(from: THREE.Vector3, to: THREE.Vector3) {
    const dir = to.clone().sub(from);
    const dist = dir.length();
    if (dist < 0.01) return false;
    dir.divideScalar(dist);
    const ray = new RAPIER.Ray(from, dir);
    const hit = this.d.world.castRay(ray, dist, true, undefined, QUERY_NO_HANDS, undefined, undefined, (c) => {
      const b = c.parent();
      return !b || b.isFixed();
    });
    return !!hit;
  }

  /** 몬스터가 갈 수 있는 아무 칸 (칸 안에서 조금 흩어짐) */
  private randomFloorPoint() {
    const cells = this.nav.cells(false);
    const c = cells[Math.floor(Math.random() * cells.length)];
    return this.nav.center(c).add(new THREE.Vector3((Math.random() - 0.5) * CELL * 0.4, 0, (Math.random() - 0.5) * CELL * 0.4));
  }

  /** 몬스터 자리에서 각 칸까지 걸음 수 (몬스터는 환풍구 못 지나감) */
  private monsterSteps() {
    const m = this.monster ? this.posOf(this.monster) : this.monsterSpawn;
    return this.nav.distances(this.nav.nearestWalkable(m, false), false);
  }

  /**
   * AI 생존자 숨을 곳: 몬스터에게서 길로 멀고, 가려지고, 다른 AI와 겹치지 않는 칸.
   * 환풍구 칸은 몬스터가 못 들어오니 아주 좋은 자리 (대신 한 칸에 한 명만).
   */
  private pickHideSpot(p: Participant) {
    const m = this.monster ? this.posOf(this.monster) : this.monsterSpawn;
    const eye = m.clone().add(new THREE.Vector3(0, 0.45, 0));
    const steps = this.monsterSteps();
    const others = this.list.filter((q) => q !== p && q.goal).map((q) => q.goal!);
    const cells = this.nav.cells(true);
    let best = this.survivorSpawn.clone();
    let bestScore = -1e9;
    for (let i = 0; i < 30; i++) {
      const cell = cells[Math.floor(Math.random() * cells.length)];
      const c = this.nav.center(cell).add(new THREE.Vector3((Math.random() - 0.5) * CELL * 0.35, 0, (Math.random() - 0.5) * CELL * 0.35));
      const st = steps.get(this.nav.key(cell));
      let score = (st === undefined ? 12 : st) * 2 + Math.random() * 6;
      if (this.blocked(eye, c.clone().setY(c.y + 0.3))) score += 8;
      for (const o of others) if (o.distanceTo(c) < 4) score -= 14;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /**
   * 길 따라 가기 (7단계): 칸 그래프에서 길을 찾고, 칸 중심을 하나씩 지나감.
   * vent = 환풍구로 지나갈 수 있는지 (생존자만). 못 가는 곳이면 가장 가까운 칸까지 가서 도착 처리.
   */
  private navTo(p: Participant, target: THREE.Vector3, now: number, dt: number, pushMs: number, arrive: number, vent: boolean) {
    const drv = p.driver!;
    const pos = this.posOf(p);
    const nav = this.nav;
    if (now >= p.pathAt || !p.pathTo || p.pathTo.distanceTo(target) > 1.5) {
      p.pathAt = now + REPATH_MS;
      p.pathTo = target.clone();
      const path = nav.path(pos, target, vent);
      const tc = nav.cellOf(target);
      const last = path.length ? nav.cellOf(path[path.length - 1]) : nav.nearestWalkable(pos, vent);
      // 목표 칸에 닿는 길이면 마지막 점은 목표 그 자리
      if (last.x === tc.x && last.z === tc.z && last.l === tc.l) {
        if (path.length) path[path.length - 1] = target.clone();
        else path.push(target.clone());
      } else if (!path.length) path.push(nav.center(last));
      p.path = path;
    }
    const path = p.path;
    // 지나간 칸은 버림
    // (위아래 층이 겹치는 곳이 있어서 높이도 봄)
    while (path.length > 1 && Math.hypot(path[0].x - pos.x, path[0].z - pos.z) < 1.3 && Math.abs(path[0].y - pos.y) < 1.5) path.shift();
    if (path.length > 1) {
      drv.steer(path[0], now, dt, pushMs, 0.1);
      return false;
    }
    const done = drv.steer(path[0] ?? target, now, dt, pushMs, arrive);
    if (done) {
      p.path = [];
      p.pathTo = null;
    }
    return done;
  }

  // ------------------------------------------------------------------ AI 생존자

  private thinkSurvivor(p: Participant, now: number, dt: number) {
    const drv = p.driver!;
    if (p.life !== 'free') return;
    if (this.phase === 'intro') {
      drv.stop(now);
      return;
    }
    const m = this.monster!;
    const mePos = this.posOf(p);
    if (this.phase === 'hunt' && now >= p.nextThink) {
      p.nextThink = now + 300 + Math.random() * 150;
      const mPos = this.posOf(m);
      const dist = mPos.distanceTo(mePos);
      const approaching = dist < p.lastMonsterDist - 0.4;
      p.lastMonsterDist = dist;
      // 보이면 도망 / 안 보여도 무거운 발소리가 가까워지면 미리 자리를 뜸
      const seen = dist < move.aiFleeRange && this.canSee(p, m, move.aiFleeRange);
      const heard = dist < move.aiSurvivorHear && approaching && m.ape.active;
      // 도망치는 중 레버 옆을 지나면: 몬스터가 문 반대쪽에 있으면 닫음
      if (p.fleeing && dist < 30) {
        const d = this.map.devices.nearestLever(mePos, move.leverReach);
        if (d && this.map.devices.canClose(d, now)) {
          const side = (v: THREE.Vector3) => Math.sign(v.clone().sub(d.center).dot(d.normal));
          if (side(mePos) !== side(mPos) && Math.abs(mPos.clone().sub(d.center).dot(d.normal)) > 1.5) this.interact(p);
        }
      }
      if (seen || (heard && dist < move.aiSurvivorHear * 0.6)) {
        p.fleeing = true;
        p.goal = this.fleePoint(mePos, mPos);
        p.restUntil = 0;
      } else if (heard && !p.fleeing && (!p.goal || p.restUntil)) {
        // 발소리가 다가옴: 몬스터에게서 먼 새 자리로 조용히 옮김
        p.goal = this.pickHideSpot(p);
        p.restUntil = 0;
      } else if (p.fleeing) {
        // 따돌렸으면 새로 숨을 곳으로
        p.fleeing = false;
        p.goal = this.pickHideSpot(p);
      }
      // 탈출 모드: 몬스터가 안 가까우면 열쇠·출구로
      if (this.mode === 'escape' && !p.fleeing && !heard) {
        const obj = this.escapeGoal(p, mePos);
        if (obj && (!p.goal || p.goal.distanceTo(obj) > 0.5)) {
          p.goal = obj;
          p.restUntil = 0;
        }
      }
    }
    // 목표가 없으면 (일어난 직후 등) 숨을 곳을 새로 고름. 숨은 자리에서 쉬는 시간이 끝나면 자리를 옮김
    if (!p.goal && (!p.restUntil || now >= p.restUntil)) {
      p.goal = this.pickHideSpot(p);
      p.restUntil = 0;
    }
    if (p.goal) {
      const push = p.fleeing ? move.aiSurvivorPushMs * 0.85 : move.aiSurvivorPushMs;
      const arrived = this.navTo(p, p.goal, now, dt, push, 1.0, true);
      if (arrived) {
        p.goal = null;
        p.restUntil = now + (move.aiHideRestSec * (0.6 + Math.random() * 0.8)) * 1000;
        // 숨은 자리에서 몬스터 반대쪽을 봄
        const away = mePos.clone().sub(this.posOf(m));
        if (away.lengthSq() > 0.01) drv.face(away);
      }
    } else {
      drv.stop(now);
    }
  }

  /** 도망칠 곳: 가까운 칸들 중 몬스터에게서 길로 가장 멀고, 몬스터를 지나치지 않는 칸 (환풍구 우선) */
  private fleePoint(from: THREE.Vector3, monster: THREE.Vector3) {
    const nav = this.nav;
    const mine = nav.distances(nav.nearestWalkable(from, true), true);
    const steps = this.monsterSteps();
    let best: THREE.Vector3 | null = null;
    let bestScore = -1e9;
    const toM = monster.clone().sub(from).setY(0).normalize();
    for (const [k, d] of mine) {
      if (d < 1 || d > 4) continue;
      const c = nav.center(nav.fromKey(k));
      const st = steps.get(k);
      let score = (st === undefined ? 14 : st) * 3 - d;
      // 몬스터를 지나쳐 가는 방향은 피함
      const toC = c.clone().sub(from).setY(0).normalize();
      score -= Math.max(0, toC.dot(toM)) * 8;
      score += Math.random() * 2;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best ?? this.pickHideSpotFallback(from, monster);
  }

  private pickHideSpotFallback(from: THREE.Vector3, monster: THREE.Vector3) {
    return from.clone().add(from.clone().sub(monster).setY(0).normalize().multiplyScalar(4));
  }

  // ------------------------------------------------------------------ AI 몬스터

  private thinkMonster(m: Participant, now: number, dt: number) {
    const drv = m.driver!;
    if (this.phase !== 'hunt') {
      drv.stop(now);
      // 숨는 시간: 생존자 쪽을 보고 기다림
      drv.face(this.survivorSpawn.clone().sub(this.posOf(m)));
      return;
    }
    const mPos = this.posOf(m);

    // 목표: 보이는 생존자 중 가장 가까운 (쓰러진 인형은 도망 못 가니 조금 뒤로 미룸)
    let target: Participant | null = null;
    let td = 1e9;
    let tScore = 1e9;
    for (const s of this.survivors) {
      if (this.gone(s) || s.life === 'caught') continue;
      if (this.aiHold?.victim === s) continue;
      const d = this.flatDist(this.posOf(s), mPos);
      const score = d + (s.life === 'down' ? 4 : 0);
      if (score < tScore && this.canSee(m, s)) {
        tScore = score;
        td = d;
        target = s;
      }
    }
    if (target) {
      m.lastLeadAt = now;
      this.hunchStreak = 0;
    }
    // 안 보여도 들림: 달리는 생존자 발소리 (벽 너머로도)
    if (!target) {
      let hd = move.aiHearRange;
      for (const s of this.survivors) {
        if (s.life !== 'free') continue;
        const v = s.ape.body.linvel();
        if (Math.hypot(v.x, v.z) < 1.5) continue; // 가만히 있거나 살금살금이면 안 들림
        const d = this.posOf(s).distanceTo(mPos);
        if (d < hd) {
          hd = d;
          m.lastSeen = this.posOf(s);
          m.rushing = true;
          m.goal = null;
          m.lastLeadAt = now;
        }
      }
    }
    // 오래 단서가 없으면: "감" — 가장 가까운 생존자 근처(정확하진 않음)로 찾아감
    if (!target && !m.lastSeen && move.aiHunchSec > 0 && now - m.lastLeadAt > move.aiHunchSec * 1000) {
      const h = this.hunchPoint(mPos);
      this.hunchStreak++;
      if (h) {
        m.lastSeen = h;
        m.rushing = true;
        m.goal = null;
        m.pathAt = 0;
      }
      m.lastLeadAt = now;
    }

    // 잡고 있는 중: 멈추지 않고 다음 생존자 쪽으로 걸어가면서 처형
    if (this.aiHold) {
      const h = this.aiHold;
      const fwd = m.ape.forward(new THREE.Vector3());
      const k = m.ape.size;
      h.hand.setTarget(mPos.clone().addScaledVector(fwd, 0.75 * k).add(new THREE.Vector3(0, 0.35 * k, 0)));
      if (h.killAt && now >= h.killAt) {
        // 다른 생존자가 가까이 보이면 빨리 끝냄 (시간 아끼기)
        const hurry = !!target && target.life === 'free' && td < 25;
        const r = this.aiKill(h.victim, hurry ? Math.max(h.step++, 2) : h.step++);
        if (r === 'pinned') {
          this.releaseAiHold();
          return;
        }
        if (r === 'done' || h.victim.life === 'dead') {
          h.killAt = 0;
          h.dropAt = now + 250;
        } else h.killAt = now + move.aiStepMs;
      }
      const lost = h.hand.hold !== 'object' || h.victim.life === 'free';
      if (lost || (h.dropAt && now >= h.dropAt)) this.releaseAiHold();
      // 들고 걸어감: 보이는 생존자 → 단서 → 제자리
      const go = target && target.life === 'free' ? this.posOf(target) : m.lastSeen;
      if (go && this.flatDist(go, mPos) > 2) this.navTo(m, go, now, dt, move.aiMonsterPushMs * 1.25, 1.2, false);
      else drv.stop(now);
      return;
    }

    const chase = m.rushing || !!target ? move.aiMonsterChaseMs : move.aiMonsterPushMs;
    if (target) {
      // 달아나는 쪽을 조금 앞질러 기억 (모퉁이를 돌아도 따라감)
      const tv = target.ape.active ? target.ape.body.linvel() : { x: 0, y: 0, z: 0 };
      m.lastSeen = this.posOf(target).add(new THREE.Vector3(tv.x, 0, tv.z).multiplyScalar(0.8));
      m.rushing = true;
      m.goal = null;
      // 분쇄자: 가까이 오면 생존자 쪽으로 뛰어올라 착지 충격파 (착지는 landed에서)
      if (this.aiWeaponKind === 'hammer' && target.life === 'free' && td <= move.aiSlamRange && td > 1.5 && m.ape.grounded && now >= this.aiSlamReady) {
        this.aiSlamReady = now + Math.max(move.hammerSlamCooldownMs, 1000) * 2.2;
        const to = this.posOf(target).sub(mPos).setY(0);
        drv.face(to);
        m.ape.setMoveDir(to.normalize());
        m.ape.forceJump(0.75);
        this.swingUntil = now + 500;
        return;
      }
      const reach = move.aiCatchRange + (m.ape.size - 1) * RADIUS + (this.aiWeaponKind === 'spear' ? move.skewerReach : 0);
      // 무기가 닿는 거리면 달리는 생존자를 먼저 무기로 침 → 쓰러지면 잡음
      if (target.life === 'free' && td <= reach + move.aiStrikeExtra && now >= this.aiStrikeReady) {
        this.aiStrikeReady = now + 700;
        this.aiStrike(target);
        return;
      }
      if (td <= reach) {
        this.aiCatch(m, target, now);
        m.rushing = false;
        return;
      }
      // 앞질러 가기: 달아나는 생존자는 0.4초 뒤 있을 곳으로 (뺑뺑이 방지)
      const aim = this.posOf(target);
      if (target.life === 'free' && td > 2) aim.add(new THREE.Vector3(tv.x, 0, tv.z).multiplyScalar(Math.min(0.4, td / 20)));
      if (td < 5) drv.steer(aim, now, dt, chase, 0.1);
      else this.navTo(m, aim, now, dt, chase, 0.3, false);
      return;
    }
    // 못 보면: 마지막으로 본 곳 / 핑 / 소리 / 감 → 전력 질주 → 도착하면 주변을 뒤짐 → 순찰
    if (m.lastSeen) {
      if (this.navTo(m, m.lastSeen, now, dt, chase, 1.2, false)) {
        m.lastSeen = null;
        m.rushing = false;
        m.searchUntil = now + move.aiSearchSec * 1000;
        m.goal = null;
      }
      return;
    }
    if (!m.goal || now >= m.nextThink) {
      m.goal = now < m.searchUntil ? this.searchPoint(mPos) : this.patrolPoint(mPos);
      m.nextThink = now + (now < m.searchUntil ? 3500 : 9000);
    }
    this.markVisited(mPos, now);
    if (this.navTo(m, m.goal, now, dt, move.aiMonsterPushMs, 1.2, false)) m.goal = null;
  }

  /** 수평 거리 (층이 다르면 더 멀게 침) — 큰 몬스터와 바닥에 누운 인형 사이에서 높이 차로 못 잡던 문제 */
  private flatDist(a: THREE.Vector3, b: THREE.Vector3) {
    return Math.hypot(a.x - b.x, a.z - b.z) + Math.max(0, Math.abs(a.y - b.y) - 1.6) * 2;
  }

  /**
   * 몬스터의 "감": 몬스터가 갈 수 있는 곳에 있는 생존자 중 길로 가장 가까운 사람 근처 (몇 m 어긋나게).
   * 환풍구처럼 못 들어가는 곳에 숨은 사람은 다른 사람이 없을 때만 (입구에서 기다림).
   */
  private hunchPoint(from: THREE.Vector3) {
    const nav = this.nav;
    const steps = nav.distances(nav.nearestWalkable(from, false), false);
    let best: THREE.Vector3 | null = null;
    let bestScore = 1e9;
    for (const s of this.survivors) {
      if (this.gone(s) || s.life === 'caught') continue;
      const p = this.posOf(s);
      const cell = nav.nearestWalkable(p, false);
      const st = steps.get(nav.key(cell));
      if (st === undefined) continue;
      const reachable = nav.center(cell).distanceTo(p) < CELL * 0.9;
      const score = st + (reachable ? 0 : 30) + Math.random() * 3;
      if (score < bestScore) {
        bestScore = score;
        best = reachable ? p : nav.center(cell);
      }
    }
    if (!best) return null;
    // 감이 빗나갈수록 점점 정확해짐
    const off = move.aiHunchFuzz / (1 + Math.max(0, this.hunchStreak - 1) * 0.8);
    const guess = best.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2 * off, 0, (Math.random() - 0.5) * 2 * off));
    const c = nav.nearestWalkable(guess, false);
    return steps.has(nav.key(c)) ? guess : best.clone();
  }

  /** 몬스터가 최근에 지나간 칸 (순찰 때 안 간 곳 우선) */
  private visited = new Map<number, number>();
  private hunchStreak = 0;
  private markVisited(pos: THREE.Vector3, now: number) {
    this.visited.set(this.nav.key(this.nav.nearestWalkable(pos, false)), now);
  }

  /** 뒤지기: 지금 자리 근처(길로 4칸 안)의 가려진 곳 */
  private searchPoint(from: THREE.Vector3) {
    const d = this.nav.distances(this.nav.nearestWalkable(from, false), false);
    const near = [...d].filter(([, n]) => n >= 1 && n <= 4).map(([k]) => k);
    if (!near.length) return this.randomFloorPoint();
    return this.nav.center(this.nav.fromKey(near[Math.floor(Math.random() * near.length)]));
  }

  /** 순찰: 오래 안 가 본 칸 중, 너무 멀지 않은 곳 */
  private patrolPoint(from: THREE.Vector3) {
    const now = performance.now();
    const d = this.nav.distances(this.nav.nearestWalkable(from, false), false);
    const keys = [...d.keys()];
    let best: number | null = null;
    let bestScore = -1e9;
    for (let i = 0; i < 40 && keys.length; i++) {
      const k = keys[Math.floor(Math.random() * keys.length)];
      const steps = d.get(k)!;
      const since = (now - (this.visited.get(k) ?? -1e9)) / 1000;
      const score = Math.min(since, 120) - Math.abs(steps - 7) * 2 + Math.random() * 10;
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    return best !== null ? this.nav.center(this.nav.fromKey(best)) : this.randomFloorPoint();
  }

  private aiCatch(m: Participant, s: Participant, now: number) {
    if (s.life === 'free') this.toDoll(s);
    s.life = 'caught';
    s.releasedAt = now;
    const hand = m.ape.hands.left;
    if (hand.mode !== 'touch') hand.enterTouch(m.ape.visualHand('left'));
    const torso = s.doll.parts.torso;
    const tp = s.doll.torsoPos();
    // 몸통 겉면 (몬스터 쪽)을 쥠
    const toM = this.posOf(m).sub(tp).setY(0);
    if (toM.lengthSq() < 1e-4) toM.set(0, 0, 1);
    const grip = tp.clone().addScaledVector(toM.normalize(), 0.22);
    hand.grabNow(torso.body, grip);
    this.aiHold = { victim: s, hand, killAt: now + move.aiKillDelayMs, dropAt: 0, step: 0 };
    m.lastSeen = null;
  }

  /** AI 몬스터 무기 공격 한 번 (잔혹 효과가 이 무기 모양으로 나오게) */
  private aiKill(s: Participant, step: number): 'done' | 'more' | 'pinned' {
    if (s.life === 'dead') return 'done';
    gore()?.setWeapon(this.aiWeaponKind);
    try {
      this.swingUntil = performance.now() + 250;
      return this.aiKillInner(s, step);
    } finally {
      gore()?.setWeapon(null);
    }
  }

  /** 붙어 있는 팔다리 중 하나 (없으면 null) */
  private randomLimb(doll: Ragdoll) {
    const limbs = (['armL', 'armR', 'legL', 'legR'] as const).map((n) => doll.parts[n]).filter((p) => p.attached && !p.destroyed && !p.pulverized);
    return limbs.length ? limbs[Math.floor(Math.random() * limbs.length)] : null;
  }

  /** 부위를 비스듬히 자르는 평면 (부위 길이 방향에 가깝게, 가운데 근처) */
  private slicePlane(p: Part, tilt = 0.5) {
    const r = p.body.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const n = new THREE.Vector3((Math.random() - 0.5) * tilt, 1, (Math.random() - 0.5) * tilt).normalize().applyQuaternion(q);
    const t = p.body.translation();
    const at = new THREE.Vector3(t.x, t.y, t.z).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(q), (Math.random() - 0.5) * 0.12);
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, at);
  }

  private hitFx(p: Part, strong = true) {
    const t = p.body.translation();
    const at = new THREE.Vector3(t.x, t.y, t.z);
    this.d.fx.strike(at, strong, 1);
    p.flashUntil = performance.now() + 180;
    gore()?.spray(p, at, strong ? 1.2 : 0.7, strong);
    return at;
  }

  /**
   * AI 처형 (사용자 요청: "꽉 쥐어서 죽이기만 함" → 무기를 제대로 씀). step마다 한 번:
   * - 식칼: 팔다리를 궤적대로 썰고 → 몸통을 반으로 (또는 목)
   * - 창: 몸통을 찌르고 → 가까운 벽이 있으면 벽에 박아 두고 감, 없으면 한 번 더 찔러 꿰뚫음
   * - 망치: 팔다리를 산산조각 → 머리를 터뜨림
   * - 집게: 팔다리를 하나씩 뜯고 → 머리를 뜯음
   */
  private aiKillInner(s: Participant, step: number): 'done' | 'more' | 'pinned' {
    const doll = s.doll;
    const kind = this.aiWeaponKind;
    const limb = this.randomLimb(doll);
    const last = step >= 2 || !limb;
    if (kind === 'cleaver') {
      if (!last) {
        if (!doll.slice(limb!, this.slicePlane(limb!), new THREE.Vector3(0, -2, 0))) doll.detach(limb!, 'cut');
        this.hitFx(limb!, false);
        return 'more';
      }
      const torso = doll.parts.torso;
      if (Math.random() < 0.55 && doll.slice(torso, this.slicePlane(torso, 0.7), new THREE.Vector3(0, -2, 0))) {
        this.hitFx(torso);
        if (!doll.dead && doll.parts.head.attached) doll.detach(doll.parts.head, 'cut');
      } else if (doll.parts.head.attached) {
        doll.detach(doll.parts.head, 'cut');
        this.hitFx(doll.parts.head);
      } else doll.damage(torso, doll.maxHp('torso') * 2);
      return 'done';
    }
    if (kind === 'spear') {
      const torso = doll.parts.torso;
      if (step === 0) {
        doll.damage(torso, move.stabDamage);
        this.hitFx(torso, false);
        this.d.fx.stab(doll.torsoPos());
        return 'more';
      }
      // 가까운 벽에 박기: 몬스터가 보는 쪽(없으면 옆)으로 벽 찾기
      const tp = doll.torsoPos();
      const m = this.monster!;
      const f = m.ape.forward(new THREE.Vector3());
      for (const dir of [f, new THREE.Vector3(-f.z, 0, f.x), new THREE.Vector3(f.z, 0, -f.x), f.clone().negate()]) {
        const ray = new RAPIER.Ray(tp, dir);
        const hit = this.d.world.castRay(ray, 3.2, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
        if (hit) {
          const wall = tp.clone().addScaledVector(dir, Math.max(0, hit.timeOfImpact - 0.2));
          // 몸 전체를 같이 옮김 (몸통만 옮기면 관절이 늘어나 머리가 빠짐)
          const shift = wall.clone().sub(tp);
          for (const part of Object.values(doll.parts)) {
            if (!part.attached && part !== torso) continue;
            const pt = part.body.translation();
            part.body.setTranslation({ x: pt.x + shift.x, y: pt.y + shift.y, z: pt.z + shift.z }, true);
            part.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          }
          abilities()?.pin(torso, wall.clone().addScaledVector(dir, 0.1));
          doll.damage(torso, move.stabDamage);
          this.hitFx(torso);
          return 'pinned';
        }
      }
      doll.damage(torso, doll.maxHp('torso') * 2);
      this.hitFx(torso);
      return 'done';
    }
    if (kind === 'hammer') {
      if (!last) {
        doll.damage(limb!, doll.maxHp(limb!.name) * 2); // 망치: 부서지면 산산조각
        this.hitFx(limb!);
        return 'more';
      }
      const head = doll.parts.head.attached ? doll.parts.head : doll.parts.torso;
      doll.damage(head, doll.maxHp(head.name) * 2);
      this.hitFx(head);
      return 'done';
    }
    // 집게
    if (!last) {
      const jp = doll.jointPoint(limb!);
      doll.detach(limb!, 'pull');
      this.d.fx.snap(jp);
      this.hitFx(limb!);
      return 'more';
    }
    if (doll.parts.head.attached) {
      doll.detach(doll.parts.head, 'pull');
      this.d.fx.snap(doll.torsoPos());
      this.hitFx(doll.parts.head);
    } else doll.damage(doll.parts.torso, doll.maxHp('torso') * 2);
    return 'done';
  }

  /**
   * AI 몬스터가 달리는 생존자를 무기로 먼저 공격 (잡기 전): 그 자리에서 쓰러지고 불구가 됨.
   * 식칼 = 다리 썰기, 망치 = 다리 부수기, 창 = 몸통 찌르기, 집게 = 팔 뜯기
   */
  private aiStrike(s: Participant) {
    this.toDoll(s);
    s.life = 'down';
    s.releasedAt = performance.now();
    const doll = s.doll;
    const kind = this.aiWeaponKind;
    gore()?.setWeapon(kind);
    try {
      this.swingUntil = performance.now() + 250;
      const legs = (['legL', 'legR'] as const).map((n) => doll.parts[n]).filter((p) => p.attached);
      const arms = (['armL', 'armR'] as const).map((n) => doll.parts[n]).filter((p) => p.attached);
      if (kind === 'cleaver' && legs.length) {
        const l = legs[Math.floor(Math.random() * legs.length)];
        if (!doll.slice(l, this.slicePlane(l), new THREE.Vector3(0, 0, 0))) doll.detach(l, 'cut');
        this.hitFx(l, false);
      } else if (kind === 'hammer' && legs.length) {
        const l = legs[Math.floor(Math.random() * legs.length)];
        doll.damage(l, doll.maxHp(l.name) * 2);
        this.hitFx(l);
      } else if (kind === 'claw' && arms.length) {
        const a = arms[Math.floor(Math.random() * arms.length)];
        doll.detach(a, 'pull');
        this.hitFx(a);
      } else {
        doll.damage(doll.parts.torso, move.stabDamage);
        this.hitFx(doll.parts.torso, false);
      }
    } finally {
      gore()?.setWeapon(null);
    }
    if (s.isMe) this.say('맞았다! 쓰러짐…', 1800);
  }

  private releaseAiHold() {
    if (!this.aiHold) return;
    this.aiHold.hand.exitTouch();
    this.aiHold = null;
  }

  // ------------------------------------------------------------------ 화면

  /** 매 프레임: AI 유인원·무기·핑 표시 */
  render(dt: number, now: number) {
    for (const p of this.pool) p.ape.render(dt, now);
    this.escape.render(now);

    // AI 몬스터 무기 (오른손에 듦)
    const m = this.monster;
    const showAiWeapon = this.active && !!m && !m.isMe && m.ape.active && this.phase !== 'intro';
    if (showAiWeapon && (!this.aiWeapon || this.aiWeapon.userData.kind !== this.aiWeaponKind)) {
      if (this.aiWeapon) this.d.scene.remove(this.aiWeapon);
      this.aiWeapon = buildWeaponMesh(this.aiWeaponKind);
      this.aiWeapon.userData.kind = this.aiWeaponKind;
      this.d.scene.add(this.aiWeapon);
    }
    if (this.aiWeapon) {
      this.aiWeapon.visible = showAiWeapon;
      if (showAiWeapon) {
        const hand = m!.ape.visualHand('right');
        this.aiWeapon.position.copy(hand);
        const fwd = m!.ape.forward(new THREE.Vector3());
        // 평소엔 위로 세워 듦, 처치하는 순간엔 앞으로 내려침
        const swing = now < this.swingUntil ? 1 : 0;
        const tip = new THREE.Vector3(0, 1, 0).lerp(fwd, 0.35 + swing * 0.6).normalize();
        this.aiWeapon.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tip);
      }
    }

    // 소나 핑 표시: 몬스터만 (pingToAll이면 모두). 서서히 사라짐
    const canSeePing = this.iAmMonster || move.pingToAll >= 1;
    const left = (this.pingShowUntil - now) / Math.max(1, move.pingShowSec * 1000);
    this.pingMarks.forEach((mark, i) => {
      const s = this.pingSpots[i];
      mark.visible = this.active && canSeePing && left > 0 && !!s && !s.p.isMe;
      if (!mark.visible) return;
      mark.position.copy(s!.at).setY(0);
      (mark.material as THREE.MeshBasicMaterial).opacity = 0.55 * Math.min(1, left * 2);
    });
  }

  /** 카메라가 따라갈 곳: 잡혀 있으면 내 인형, 죽었으면 몬스터 (관전), 아니면 null (내 몸) */
  cameraTarget(): { pos: THREE.Vector3; body: RAPIER.RigidBody; facing?: number; size?: number } | null {
    if (!this.active) return null;
    const me = this.meP;
    if (me.role === 'survivor' && this.gone(me) && this.monster) {
      // 관전: 몬스터 뒤에서 몬스터가 보는 쪽을 봄
      return { pos: this.posOf(this.monster), body: this.monster.ape.body, facing: this.monster.ape.facing, size: this.monster.ape.size };
    }
    if (me.life === 'caught' || me.life === 'down' || me.life === 'dead') {
      return { pos: me.doll.torsoPos(), body: me.doll.parts.torso.body };
    }
    return null;
  }

  /** HUD에 보여 줄 인형: 내가 잡혔으면 내 인형, 내가 몬스터로 쥐고 있으면 그 인형 */
  focusDoll(): Ragdoll | null {
    if (!this.active) return null;
    if (this.meP.life === 'escaped') return null;
    if (this.meP.life !== 'free') return this.meP.doll;
    if (this.iAmMonster) {
      for (const side of ['left', 'right'] as Side[]) {
        const h = this.d.me.hands[side];
        const p = this.list.find((q) => q.doll.partOf(h.heldBody));
        if (p) return p.doll;
      }
      const w = this.d.weapons;
      return w.impaledPart?.owner ?? w.clampedPart?.owner ?? null;
    }
    return null;
  }

  /** 판 그만하기 (연습장으로). AI 수 변경은 다음 판(newRound)에서 반영됨 */
  stop() {
    this.releaseAiHold();
    this.escape.clear();
    this.phase = 'idle';
    this.monster = null;
    for (const p of this.pool) p.ape.setActive(false);
    for (const p of [this.meP, ...this.pool]) p.doll.setActive(false);
    const me = this.d.me;
    me.frozen = false;
    me.armLost = { left: false, right: false };
    me.pushScale = 1;
    me.jumpScale = 1;
    me.massScale = 1;
    me.holdSlows = true;
    me.hands.left.strength = me.hands.right.strength = 1;
    this.d.weapons.strongScale = 1;
    me.setMonsterLook(false);
    me.setSize(1);
    if (!me.active) me.setActive(true);
    this.updateGrabbables();
  }
}
