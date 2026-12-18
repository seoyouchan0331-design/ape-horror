import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { joinRoom, type Room } from 'trystero';
import { move } from '../config/movement';
import { HALF, RADIUS, type Player } from '../game/player';
import { WEAPON_KINDS, buildWeaponMesh, type WeaponSystem } from '../game/weapons';
import type { Feedback } from '../game/feedback';

/**
 * 온라인 멀티 (기획서 2장 [확정]: 모두 무료, 서버 없는 P2P / 개발 5단계).
 * - trystero: 공개 무료 중계로 서로를 찾은 뒤 기기끼리 직접(WebRTC) 연결. 계정·서버·비용 없음.
 * - 방 코드 4글자 = 방 이름. 방을 만든 사람이 호스트 (판정 최종 결정은 다음 작업에서).
 * - 내 몸·손·무기 위치를 초당 몇 번 보내고, 받은 다른 사람 모습은 부드럽게 따라가게 그림.
 * - 음성: 마이크를 기기끼리 직접 보내고, 거리에 따라 소리 크기를 줄임 (근접 보이스챗).
 */

/** 이 게임만의 고유 이름 (다른 trystero 앱과 방이 섞이지 않게) */
const APP_ID = 'ape-horror-p2p-k7q2-2026';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0/O, 1/I 뺌

export function makeRoomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

export function cleanRoomCode(s: string) {
  return s
    .toUpperCase()
    .split('')
    .filter((c) => CODE_CHARS.includes(c))
    .join('')
    .slice(0, 4);
}

/**
 * 보내는 자세 한 묶음 (숫자 16개):
 * 0~2 몸 위치 · 3 바라보는 방향 · 4~6 왼손 · 7~9 오른손 · 10 무기 종류(-1 없음) · 11 무기 든 손(0 왼, 1 오른) · 12~14 무기 방향 · 15 (예비)
 */
const POSE_LEN = 16;

const APE = { dark: 0x5e3a2e, mid: 0x7a4a38, skin: 0xd4a27c };
const UP = new THREE.Vector3(0, 1, 0);

function toF32(d: unknown): Float32Array | null {
  if (d instanceof Float32Array) return d;
  if (d instanceof ArrayBuffer) return new Float32Array(d);
  if (ArrayBuffer.isView(d)) return new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  return null;
}

/** 다른 플레이어 한 명: 모습 + 부딪히는 몸 + 목소리 */
class RemoteApe {
  isHost = false;
  readonly root = new THREE.Group();
  private arms: { arm: THREE.Mesh; hand: THREE.Mesh }[] = [];
  private weaponMeshes: THREE.Group[] = [];
  private body: RAPIER.RigidBody;
  /** 받은 자세 (목표) / 지금 그리는 자세 */
  private target = new Float32Array(POSE_LEN);
  private cur = new Float32Array(POSE_LEN);
  private hasPose = false;
  private audioEl: HTMLAudioElement | null = null;
  private gain: GainNode | null = null;

  constructor(
    readonly peerId: string,
    private scene: THREE.Scene,
    private world: RAPIER.World,
  ) {
    const mat = (color: number) => new THREE.MeshStandardMaterial({ color, flatShading: true });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(RADIUS * 0.95, HALF * 2, 3, 7), mat(APE.mid));
    torso.position.y = -0.05;
    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.42, 0.1), mat(APE.skin));
    belly.position.set(0, -0.05, RADIUS * 0.85);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.38, 0.38), mat(APE.dark));
    head.position.set(0, 0.5, 0.02);
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.06), mat(APE.skin));
    face.position.set(0, 0.47, 0.21);
    const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.02), new THREE.MeshBasicMaterial({ color: 0x111111 }));
    eyes.position.set(0, 0.53, 0.245);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, 0.1), mat(APE.skin));
      ear.position.set(sx * 0.24, 0.52, 0);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.16), mat(APE.dark));
      leg.position.set(sx * 0.14, -0.48, 0);
      this.root.add(ear, leg);
    }
    this.root.add(torso, belly, head, face, eyes);
    this.root.visible = false;
    scene.add(this.root);
    for (let i = 0; i < 2; i++) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.1, 1, 6).translate(0, 0.5, 0), mat(APE.mid));
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.19), mat(APE.skin));
      arm.visible = hand.visible = false;
      scene.add(arm, hand);
      this.arms.push({ arm, hand });
    }
    for (const k of WEAPON_KINDS) {
      const g = buildWeaponMesh(k);
      g.visible = false;
      scene.add(g);
      this.weaponMeshes.push(g);
    }
    // 부딪히는 몸: 받은 위치로 옮겨지는 물리 몸 (밀리지 않음)
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -50, 0));
    world.createCollider(RAPIER.ColliderDesc.capsule(HALF, RADIUS), this.body);
  }

  get position() {
    return new THREE.Vector3(this.cur[0], this.cur[1], this.cur[2]);
  }

  setPose(p: Float32Array) {
    if (p.length < POSE_LEN) return;
    this.target.set(p.subarray(0, POSE_LEN));
    if (!this.hasPose) this.cur.set(this.target);
    this.hasPose = true;
  }

  /** 목소리: 소리 크기를 거리로 조절하려고 Web Audio로 받음 */
  attachVoice(stream: MediaStream, ctx: AudioContext | null) {
    this.detachVoice();
    // 일부 브라우저는 원격 음성이 <audio>에 붙어 있어야 Web Audio로도 소리가 남 → 음소거한 audio에도 붙임
    const el = new Audio();
    el.srcObject = stream;
    el.muted = !!ctx;
    el.autoplay = true;
    void el.play().catch(() => undefined);
    this.audioEl = el;
    if (ctx) {
      const src = ctx.createMediaStreamSource(stream);
      this.gain = ctx.createGain();
      this.gain.gain.value = 0;
      src.connect(this.gain).connect(ctx.destination);
    }
  }

  private detachVoice() {
    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl = null;
    }
    this.gain?.disconnect();
    this.gain = null;
  }

  /** 듣는 사람(나)과의 거리로 음량 결정 */
  setListener(me: THREE.Vector3) {
    const d = me.distanceTo(this.position);
    const t = (d - move.voiceNear) / Math.max(0.1, move.voiceFar - move.voiceNear);
    const vol = Math.max(0, Math.min(1, 1 - t));
    if (this.gain) this.gain.gain.value = vol;
    else if (this.audioEl) this.audioEl.volume = vol;
  }

  fixedUpdate() {
    if (!this.hasPose) return;
    this.body.setNextKinematicTranslation({ x: this.cur[0], y: this.cur[1], z: this.cur[2] });
  }

  render(dt: number) {
    if (!this.hasPose) return;
    // 받은 자세를 부드럽게 따라감 (너무 멀면 순간이동)
    const k = 1 - Math.exp(-move.remoteSmooth * dt);
    const jump = Math.hypot(this.target[0] - this.cur[0], this.target[1] - this.cur[1], this.target[2] - this.cur[2]) > 3;
    for (let i = 0; i < POSE_LEN; i++) {
      if (i === 3) {
        let d = this.target[3] - this.cur[3];
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.cur[3] += jump ? d : d * k;
      } else if (i === 10 || i === 11) this.cur[i] = this.target[i];
      else this.cur[i] += jump ? this.target[i] - this.cur[i] : (this.target[i] - this.cur[i]) * k;
    }
    const c = this.cur;
    this.root.visible = true;
    this.root.position.set(c[0], c[1], c[2]);
    this.root.rotation.set(0, c[3], 0);
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1; // 왼쪽 어깨 = +x (player.shoulderWorld와 같음)
      const sh = new THREE.Vector3(side * 0.3, 0.22, 0.05).applyAxisAngle(UP, c[3]).add(this.root.position);
      const hp = new THREE.Vector3(c[4 + i * 3], c[5 + i * 3], c[6 + i * 3]);
      const d = hp.clone().sub(sh);
      const { arm, hand } = this.arms[i];
      arm.visible = hand.visible = true;
      arm.position.copy(sh);
      arm.quaternion.setFromUnitVectors(UP, d.clone().normalize());
      arm.scale.set(1, Math.max(0.01, d.length()), 1);
      hand.position.copy(hp);
      hand.quaternion.copy(this.root.quaternion);
    }
    const wk = Math.round(c[10]);
    this.weaponMeshes.forEach((m, i) => {
      m.visible = i === wk;
      if (i !== wk) return;
      const side = Math.round(c[11]);
      m.position.set(c[4 + side * 3], c[5 + side * 3], c[6 + side * 3]);
      const dir = new THREE.Vector3(c[12], c[13], c[14]);
      if (dir.lengthSq() > 1e-6) m.quaternion.setFromUnitVectors(UP, dir.normalize());
    });
  }

  dispose() {
    this.detachVoice();
    this.scene.remove(this.root);
    for (const { arm, hand } of this.arms) this.scene.remove(arm, hand);
    for (const m of this.weaponMeshes) this.scene.remove(m);
    this.world.removeRigidBody(this.body);
  }
}

export class Multiplayer {
  room: Room | null = null;
  code = '';
  isHost = false;
  /** 화면에 보여줄 연결 상태 */
  status = '혼자 하기';
  mic: MediaStream | null = null;
  micError = '';
  private remotes = new Map<string, RemoteApe>();
  private sendPoseFn: ((d: Float32Array) => Promise<void>) | null = null;
  private sendTimer = 0;
  private pose = new Float32Array(POSE_LEN);

  constructor(
    private scene: THREE.Scene,
    private world: RAPIER.World,
    private player: Player,
    private weapons: WeaponSystem,
    private fx: Feedback,
  ) {}

  get online() {
    return !!this.room;
  }
  get peerCount() {
    return this.remotes.size;
  }
  get micOn() {
    return !!this.mic && this.mic.getAudioTracks().some((t) => t.enabled);
  }
  /** 다른 플레이어들 (테스트·HUD용) */
  get others() {
    return [...this.remotes.values()];
  }

  /** 방 만들기(host) / 들어가기 */
  async start(code: string, host: boolean) {
    this.code = code;
    this.isHost = host;
    this.status = '다른 사람 기다리는 중…';
    // identity 'none': 같은 브라우저의 두 탭도 서로 다른 사람으로 취급 (테스트 편의)
    const room = joinRoom({ appId: APP_ID, identity: 'none', maxUsers: 10 }, code);
    this.room = room;

    const pose = room.makeAction<ArrayBuffer>('pose');
    this.sendPoseFn = (d) => pose.send(d.buffer.slice(0) as ArrayBuffer);
    pose.onMessage((data, { peerId }) => {
      const f = toF32(data);
      if (f) this.remote(peerId).setPose(f);
    });

    const hello = room.makeAction<{ host: boolean }>('hello');
    hello.onMessage((m, { peerId }) => {
      this.remote(peerId).isHost = !!m?.host;
    });

    room.onPeerJoin(({ peerId }) => {
      this.remote(peerId);
      void hello.send({ host: this.isHost }, { target: peerId });
      if (this.mic) void room.addStream(this.mic, { target: peerId });
      this.updateStatus();
    });
    room.onPeerLeave(({ peerId }) => {
      this.remotes.get(peerId)?.dispose();
      this.remotes.delete(peerId);
      this.updateStatus();
    });
    room.onPeerStream((stream, { peerId }) => {
      this.remote(peerId).attachVoice(stream, this.fx.audioContext);
    });
    room.onError((e) => {
      const err = e as { code?: string; message?: string; cause?: unknown };
      const code = err.code ?? 'error';
      const cause = err.cause instanceof Error ? `${err.cause.name}: ${err.cause.message}` : String(err.cause ?? '');
      console.error('[멀티] 연결 오류', err);
      // 원인을 찾기 쉽게 자세한 내용까지 화면에 보여줌
      this.status =
        code === 'room-full' ? '방이 꽉 찼어요 (최대 10명)' : `연결 오류 (${code}) ${err.message ?? ''} ${cause}`.slice(0, 220);
    });

    // 위치 보내기는 화면 그리기와 따로 타이머로: 창이 뒤에 가려져 있어도 계속 보냄
    const tick = () => {
      this.sendMyPose();
      this.sendTimer = window.setTimeout(tick, 1000 / Math.max(1, move.netSendHz));
    };
    tick();

    await this.startMic();
    if (this.mic) await room.addStream(this.mic);
  }

  private async startMic() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.micError = '이 주소에서는 마이크를 쓸 수 없어요 (https 필요)';
      return;
    }
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      this.micError = '마이크 권한이 없어요';
    }
  }

  toggleMic() {
    if (!this.mic) return;
    const on = !this.micOn;
    for (const t of this.mic.getAudioTracks()) t.enabled = on;
  }

  private remote(peerId: string) {
    let r = this.remotes.get(peerId);
    if (!r) {
      r = new RemoteApe(peerId, this.scene, this.world);
      this.remotes.set(peerId, r);
      this.updateStatus();
    }
    return r;
  }

  private updateStatus() {
    const n = this.remotes.size;
    this.status = n === 0 ? '다른 사람 기다리는 중…' : `${n + 1}명 접속`;
  }

  /** 물리 한 단계마다: 다른 사람 몸 위치 갱신 */
  fixedUpdate() {
    for (const r of this.remotes.values()) r.fixedUpdate();
  }

  /** 매 프레임: 내 자세 보내기 + 다른 사람 그리기 + 목소리 크기 */
  update(dt: number) {
    if (!this.room) return;
    const me = new THREE.Vector3().copy(this.player.body.translation() as THREE.Vector3Like);
    for (const r of this.remotes.values()) {
      r.render(dt);
      r.setListener(me);
    }
  }

  /** 내 자세를 묶어서 보냄 (화면이 멈춘 탭에서도 불릴 수 있게 따로 꺼냄) */
  sendMyPose() {
    if (!this.sendPoseFn || this.remotes.size === 0) return;
    const p = this.pose;
    const b = this.player.body.translation();
    p[0] = b.x;
    p[1] = b.y;
    p[2] = b.z;
    p[3] = this.player.facing;
    const l = this.player.visualHand('left');
    const r = this.player.visualHand('right');
    p.set([l.x, l.y, l.z, r.x, r.y, r.z], 4);
    const w = this.weapons;
    p[10] = w.side ? WEAPON_KINDS.indexOf(w.kind) : -1;
    p[11] = w.side === 'right' ? 1 : 0;
    const d = w.aimDir;
    p.set([d.x, d.y, d.z], 12);
    p[15] = 0;
    void this.sendPoseFn(p).catch(() => undefined);
  }

  async leave() {
    clearTimeout(this.sendTimer);
    for (const r of this.remotes.values()) r.dispose();
    this.remotes.clear();
    for (const t of this.mic?.getTracks() ?? []) t.stop();
    this.mic = null;
    await this.room?.leave();
    this.room = null;
    this.status = '혼자 하기';
  }
}
