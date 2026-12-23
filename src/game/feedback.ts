import * as THREE from 'three';
import { move } from '../config/movement';
import type { PlayerFeedback, Surface } from './player';
import { GoreSound, type GoreSfx, type VoiceKind } from './goreSound';

interface Dust {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  life: number;
}

/**
 * 손맛 피드백 (기획서 4장): "턱" 소리, 먼지 이펙트, 박자 맞을 때 화면 흔들림.
 * 판정 로직(player.ts)과 분리된 연출 전용.
 */
export class Feedback implements PlayerFeedback {
  /** 현재 화면 흔들림 세기 (카메라가 읽어감) */
  shake = 0;
  /** 남은 화면 멈칫 시간 (초). game.ts가 이 동안 물리를 멈춤 */
  hitStop = 0;
  private audio: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private dust: Dust[] = [];
  private nextDust = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x9fb8b0, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.dust.push({ mesh, mat, vel: new THREE.Vector3(), life: 0 });
    }
  }

  /** 사파리는 터치 이후에만 소리를 낼 수 있음 → 시작 화면 탭에서 호출 */
  unlockAudio() {
    if (!this.audio) {
      this.audio = new AudioContext();
      const len = Math.floor(this.audio.sampleRate * 0.4);
      this.noise = this.audio.createBuffer(1, len, this.audio.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.gore = new GoreSound(this.audio, this.listener, () => this.listenerYaw);
    }
    void this.audio.resume();
  }

  /** 음성 채팅이 같은 소리 장치를 씀 */
  get audioContext() {
    return this.audio;
  }

  get noiseBuffer() {
    return this.noise;
  }

  /** 소리 듣는 위치 (내 몸). 다른 유인원 발소리 크기를 거리로 줄임 */
  readonly listener = new THREE.Vector3();
  /** 듣는 방향 (카메라 yaw) — 소리 좌우 */
  listenerYaw = 0;
  /** 잔혹 소리·목소리 (goreSound.ts) */
  private gore: GoreSound | null = null;

  /** 잔혹 효과음 직접 재생 */
  sfx(kind: GoreSfx, at: THREE.Vector3, vol = 1, rate = 1, gapMs = 40) {
    this.gore?.play(kind, at, vol, rate, gapMs);
  }

  /** 비명·신음 (owner = 사람 번호, 한 사람은 한 번에 한 소리) */
  voice(owner: number, kind: VoiceKind, at: THREE.Vector3, pitch = 1, vol = 1) {
    this.gore?.voice(owner, kind, at, pitch, vol);
  }

  hush(owner: number) {
    this.gore?.hush(owner);
  }

  /** 내가 몬스터면 발소리가 무거움 */
  heavySteps = false;

  get audioRunning() {
    return this.audio?.state === 'running';
  }

  // ---------------------------------------------------------------- 소리

  private noiseHit(freq: number, dur: number, vol: number, type: BiquadFilterType = 'lowpass') {
    const a = this.audio;
    if (!a || !this.noise || a.state !== 'running' || vol <= 0) return;
    const src = a.createBufferSource();
    src.buffer = this.noise;
    const filter = a.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const g = a.createGain();
    g.gain.setValueAtTime(vol, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
    src.connect(filter).connect(g).connect(a.destination);
    src.start();
    src.stop(a.currentTime + dur + 0.02);
  }

  private tone(f0: number, f1: number, dur: number, vol: number) {
    const a = this.audio;
    if (!a || a.state !== 'running' || vol <= 0) return;
    const osc = a.createOscillator();
    osc.frequency.setValueAtTime(f0, a.currentTime);
    osc.frequency.exponentialRampToValueAtTime(f1, a.currentTime + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(vol, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + dur);
    osc.connect(g).connect(a.destination);
    osc.start();
    osc.stop(a.currentTime + dur + 0.02);
  }

  // ---------------------------------------------------------------- 이벤트

  plant(point: THREE.Vector3, kind: Surface, strength: number) {
    const v = move.thumpVolume * Math.min(1.4, 0.6 + strength * 0.4);
    if (this.heavySteps) {
      // 몬스터: 더 낮고 무거운 쿵
      this.tone(kind === 'wall' ? 110 : 70, 30, 0.2, v * 0.9);
      this.noiseHit(kind === 'wall' ? 600 : 350, 0.14, v * 0.6);
      this.shake += 0.01;
    } else {
      // "턱": 낮은 쿵 + 짧은 먼지 소리
      this.tone(kind === 'wall' ? 160 : 110, 45, 0.12, v * 0.7);
      this.noiseHit(kind === 'wall' ? 900 : 600, 0.09, v * 0.5);
    }
    this.spawnDust(point, kind === 'wall' ? 4 : 6);
  }

  beat(combo: number) {
    this.shake = Math.max(this.shake, move.shakeOnBeat * (0.7 + combo * 0.08));
    // 박자가 맞으면 연속 수에 따라 살짝 높아지는 딸깍
    this.tone(500 + combo * 60, 480 + combo * 60, 0.05, move.thumpVolume * 0.12);
  }

  stagger() {
    this.shake = Math.max(this.shake, move.shakeOnBeat * 2.5);
    this.tone(220, 90, 0.25, move.thumpVolume * 0.3);
  }

  jump(power: number) {
    this.noiseHit(500 + power * 1500, 0.25, move.thumpVolume * 0.4, 'bandpass');
  }

  /** 무기 휘두르는 바람 소리 */
  swoosh(power: number) {
    this.noiseHit(1800 + power * 1200, 0.16, move.thumpVolume * (0.2 + power * 0.3), 'bandpass');
  }

  /** 무기 꺼내기/넣기: 금속 "철컥" */
  weaponDraw() {
    this.tone(900, 600, 0.05, move.thumpVolume * 0.3);
    this.noiseHit(3000, 0.05, move.thumpVolume * 0.25, 'highpass');
  }

  /** 찔림: 둔한 "푹" */
  stab(point: THREE.Vector3) {
    this.sfx('stab', point, 1);
    this.spawnDust(point, 4);
  }

  /** 내려침: 묵직한 "쾅" */
  slam(point: THREE.Vector3, power: number) {
    this.tone(70, 30, 0.25, move.thumpVolume * Math.min(1, 0.5 + power * 0.5));
    this.noiseHit(400, 0.2, move.thumpVolume * 0.6);
    this.spawnDust(point, 12);
    this.shake = Math.max(this.shake, move.shakeOnBeat * (3 + power * 3));
  }

  /** 유리 깨짐: 쨍그랑 (높은 소리 여러 번) */
  glass(point: THREE.Vector3, power: number) {
    const v = move.thumpVolume * Math.min(1.2, 0.6 + power * 0.3);
    this.noiseHit(5200, 0.35, v * 0.8, 'highpass');
    this.noiseHit(2600, 0.2, v * 0.5, 'bandpass');
    for (let i = 0; i < 6; i++) {
      const f = 2400 + Math.random() * 3600;
      setTimeout(() => this.tone(f, f * 0.96, 0.08 + Math.random() * 0.12, v * 0.12), 30 + i * (40 + Math.random() * 60));
    }
    this.spawnDust(point, 8);
    this.shake = Math.max(this.shake, move.shakeOnBeat * 2);
  }

  /** 철문 셔터가 내려옴: 레버 딸깍 + 쇠 굴러가는 소리 + 쾅 */
  door(point: THREE.Vector3) {
    const v = move.thumpVolume;
    this.tone(900, 700, 0.05, v * 0.25);
    this.noiseHit(300, 0.5, v * 0.35, 'bandpass');
    setTimeout(() => {
      this.tone(80, 40, 0.3, v * 0.7);
      this.noiseHit(500, 0.25, v * 0.6);
    }, 420);
    this.spawnDust(point, 6);
  }

  /** 정전: 윙 하고 꺼짐 / 켜짐 */
  powerDown() {
    this.tone(240, 30, 1.2, move.thumpVolume * 0.5);
    this.noiseHit(200, 0.4, move.thumpVolume * 0.4);
  }
  powerUp() {
    this.tone(40, 220, 0.8, move.thumpVolume * 0.35);
  }

  /** 물에 떨어짐: 첨벙 (수영장 맵) */
  splash(point: THREE.Vector3, power: number) {
    this.noiseHit(1300, 0.35, move.thumpVolume * Math.min(1, 0.35 + power * 0.35), 'bandpass');
    this.noiseHit(450, 0.25, move.thumpVolume * 0.4);
    this.spawnDust(point, 6 + Math.round(power * 6));
  }

  /** 인형 부위가 떨어져 나감: 날카로운 "뚝" */
  snap(point: THREE.Vector3) {
    this.sfx('tear', point, 1, 1.1, 60);
    this.sfx('splat', point, 0.7, 1, 150);
    this.spawnDust(point, 8);
    this.shake = Math.max(this.shake, move.shakeOnBeat * 3);
  }

  /** 칼로 베임: 날이 살을 가르는 소리 + 뼈 + 피 튐 */
  cut(point: THREE.Vector3) {
    this.sfx('slice', point, 1, 1, 30);
    this.sfx('splat', point, 0.7, 1, 150);
    this.spawnDust(point, 8);
    this.shake = Math.max(this.shake, move.shakeOnBeat * 3);
  }

  /** 인형 부위 파손(내구도 0): 둔탁한 "우직" */
  crunch(point: THREE.Vector3) {
    this.sfx('crush', point, 1);
    this.spawnDust(point, 10);
    this.shake = Math.max(this.shake, move.shakeOnBeat * 4);
  }

  /** 질척한 살 찢기는 소리 (잔혹 효과). 멀면 작게 */
  squish(point: THREE.Vector3, strength: number) {
    this.sfx('squelch', point, Math.min(1.3, 0.4 + strength * 0.6), 1, 50);
    if (strength >= 1) this.sfx('splat', point, Math.min(1, strength * 0.7), 1, 150);
  }

  /** 망치로 산산조각: 뼈가 으스러지는 큰 소리 */
  crunchBig(point: THREE.Vector3) {
    const vol = Math.max(0, 1 - point.distanceTo(this.listener) / 40);
    this.sfx('crush', point, 0.9, 0.9, 0);
    this.sfx('burst', point, 1, 1, 200);
    this.shake = Math.max(this.shake, move.shakeOnBeat * 6 * (vol > 0 ? 1 : 0));
  }

  /** 동맥에서 피 뿜는 소리 (쉬익) */
  spurt(point: THREE.Vector3, strength: number) {
    // 부드러운 "쏴아" (짧고 센 소리 반복 → 총소리 같다는 피드백으로 바꿈). 1.1초에 한 번만
    // 상처가 생길 때 한 번: 큰 상처는 확 뿜는 소리, 작은 상처는 줄줄 흐르는 소리
    if (strength >= 1.4) this.sfx('gush', point, 0.6, 1, 600);
    else this.sfx('bleed', point, 0.55, 1, 600);
  }

  /** 인형에 큰 충격 (피해가 들어감) */
  hit(point: THREE.Vector3, strength: number) {
    // 작은 부딪힘(바닥에 구르는 인형·떨어진 부위)은 소리 없음, 세게 부딪힐 때만 작게
    if (strength > 0.6) this.sfx('thud', point, Math.min(0.45, strength * 0.3), 1.1, 350);
    this.spawnDust(point, Math.round(2 + strength * 4));
  }

  /** 무기 타격: 약하면 "퍽", 강타면 "콰직" + 멈칫 + 크게 흔들림 */
  strike(point: THREE.Vector3, strong: boolean, strength: number) {
    if (strong) {
      this.sfx('thud', point, 0.8, 0.9, 0);
      this.sfx('squelch', point, 0.7, 1, 0);
      this.spawnDust(point, 14);
      this.shake = Math.max(this.shake, move.shakeOnBeat * 7);
      this.hitStop = Math.max(this.hitStop, move.hitStopStrongMs / 1000);
    } else {
      this.sfx('thud', point, Math.min(1, 0.4 + strength * 0.5), 1.1, 0);
      this.spawnDust(point, 4);
      this.shake = Math.max(this.shake, move.shakeOnBeat * (1 + strength * 2));
      this.hitStop = Math.max(this.hitStop, move.hitStopMs / 1000);
    }
  }

  // ---- 술래 판 (6단계) / 분위기 (7단계) ----
  /** 다른 유인원(AI) 발소리: 거리에 따라 작아짐. 몬스터는 무겁게 쿵쿵 */
  /** followed = 카메라가 따라가는 몸 (관전 중 몬스터): 귀 바로 옆이라 작게, 화면 안 흔듦 */
  remoteStep(point: THREE.Vector3, heavy: boolean, strength: number, followed = false) {
    const d = followed ? 6 : point.distanceTo(this.listener);
    const range = heavy ? 40 : 18;
    if (d > range) return;
    const fall = 1 - d / range;
    const v = move.stepVolume * fall * fall * Math.min(1.3, 0.6 + strength * 0.4);
    if (heavy) {
      this.tone(65, 28, 0.22, v * 0.8);
      this.noiseHit(300, 0.15, v * 0.5);
      if (d < 10 && !followed) this.shake += 0.012 * (1 - d / 10);
    } else {
      this.tone(120, 50, 0.08, v * 0.35);
      this.noiseHit(700, 0.06, v * 0.3);
    }
  }

  /** 심장 박동 "쿵-쿵" */
  heartbeat(vol: number) {
    this.tone(62, 38, 0.13, vol);
    setTimeout(() => this.tone(55, 34, 0.12, vol * 0.65), 150);
  }

  /** 형광등 지직 */
  crackle(vol: number) {
    this.noiseHit(3200, 0.05, vol, 'bandpass');
    this.tone(120, 118, 0.05, vol * 0.4);
  }

  /** 소나 핑: 맵 전체에 울리는 "핑" */
  ping() {
    this.tone(1400, 1350, 0.35, 0.18);
    setTimeout(() => this.tone(1400, 1300, 0.5, 0.1), 180);
  }

  /** 판 시작 / 사냥 시작 알림 */
  horn(high: boolean) {
    this.tone(high ? 220 : 110, high ? 200 : 90, 0.7, 0.25);
  }

  /** 탈출 모드: 열쇠 주움 (딩동) · 출구 열림/탈출 (올라가는 소리) */
  keyPick(big: boolean) {
    this.tone(880, 1320, 0.16, 0.16);
    setTimeout(() => this.tone(1320, 1760, 0.22, 0.13), 110);
    if (big) setTimeout(() => this.tone(520, 1560, 0.7, 0.18), 240);
  }

  /** 누가 잡힘 */
  caught(point: THREE.Vector3) {
    this.sfx('thud', point, 0.9);
    this.spawnDust(point, 8);
  }

  blocked() {
    this.tone(140, 120, 0.08, move.thumpVolume * 0.25);
  }

  grab() {
    this.tone(260, 180, 0.06, move.thumpVolume * 0.35);
    this.noiseHit(1200, 0.04, move.thumpVolume * 0.2);
  }

  release() {
    this.noiseHit(2200, 0.04, move.thumpVolume * 0.12, 'bandpass');
  }

  throwObj(power: number) {
    this.noiseHit(600 + power * 1600, 0.2, move.thumpVolume * 0.35, 'bandpass');
  }

  whiff() {
    this.noiseHit(1800, 0.08, move.thumpVolume * 0.15, 'bandpass');
  }

  // ---------------------------------------------------------------- 먼지

  private spawnDust(point: THREE.Vector3, count: number) {
    for (let i = 0; i < count; i++) {
      const d = this.dust[this.nextDust];
      this.nextDust = (this.nextDust + 1) % this.dust.length;
      d.mesh.position.copy(point);
      d.mesh.position.y += 0.05;
      d.vel.set((Math.random() - 0.5) * 1.6, Math.random() * 1.2 + 0.3, (Math.random() - 0.5) * 1.6);
      d.life = 0.45;
      d.mesh.visible = true;
    }
  }

  update(dt: number) {
    this.shake *= Math.exp(-9 * dt);
    if (this.shake < 0.001) this.shake = 0;
    for (const d of this.dust) {
      if (d.life <= 0) continue;
      d.life -= dt;
      d.vel.y -= 3 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      d.mat.opacity = Math.max(0, d.life / 0.45) * 0.7;
      if (d.life <= 0) d.mesh.visible = false;
    }
  }
}
