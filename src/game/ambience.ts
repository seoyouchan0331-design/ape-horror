import { move } from '../config/movement';
import type { Feedback } from './feedback';
import type { Facility } from './facility';
import type { Round } from './round';

/**
 * 7단계 (2) 사운드·화면 효과 — 술래 판 분위기. 소리는 모두 Web Audio로 직접 만듦 (원작 소리 안 씀).
 * - 배경음: 형광등 윙윙(60/120Hz) + 아주 작은 지지직. 판에 들어가면 서서히 켜짐.
 * - 형광등 깜빡임: 가끔 근처 등 하나가 깜빡이며 지직 소리.
 * - 심장 박동: 내가 생존자일 때 몬스터가 가까울수록 빠르고 크게 + 화면 가장자리 붉게 어두워짐·살짝 흔들림.
 * (다른 유인원 발소리는 feedback.ts의 remoteStep — 거리에 따라 작아짐)
 */
export class Ambience {
  private hum: { master: GainNode; nodes: AudioScheduledSourceNode[] } | null = null;
  private on = false;
  private nextFlicker = 0;
  private nextBeat = 0;
  /** 화면 가장자리 공포 효과 세기 0~1 (부드럽게) */
  private fear = 0;

  constructor(
    private fx: Feedback,
    private facility: Facility,
    private vignette: HTMLElement,
  ) {}

  /** 술래 판 시작 (맵에 들어갈 때) */
  start() {
    this.on = true;
  }

  private ensureHum() {
    const a = this.fx.audioContext;
    const noise = this.fx.noiseBuffer;
    if (this.hum || !a || !noise || a.state !== 'running') return;
    const master = a.createGain();
    master.gain.value = 0;
    master.connect(a.destination);
    const nodes: AudioScheduledSourceNode[] = [];
    // 윙윙: 120Hz 톱니파를 낮은 필터로 둥글게 + 60Hz 낮은 울림
    const buzz = a.createOscillator();
    buzz.type = 'sawtooth';
    buzz.frequency.value = 120;
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    const bg = a.createGain();
    bg.gain.value = 0.35;
    buzz.connect(lp).connect(bg).connect(master);
    const low = a.createOscillator();
    low.frequency.value = 60;
    const lg = a.createGain();
    lg.gain.value = 0.5;
    low.connect(lg).connect(master);
    // 아주 작은 전기 지지직 (높은 잡음)
    const hiss = a.createBufferSource();
    hiss.buffer = noise;
    hiss.loop = true;
    const bp = a.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 5000;
    const hg = a.createGain();
    hg.gain.value = 0.06;
    hiss.connect(bp).connect(hg).connect(master);
    for (const n of [buzz, low, hiss]) {
      n.start();
      nodes.push(n);
    }
    this.hum = { master, nodes };
  }

  update(dt: number, now: number, round: Round) {
    const a = this.fx.audioContext;
    if (!this.on || !a || a.state !== 'running') return;
    this.ensureHum();
    const me = round.posOf(round.me);
    this.fx.listener.copy(me);

    // 배경음 크기 (서서히)
    if (this.hum) {
      const target = round.active ? move.ambienceVolume * 0.05 : 0;
      this.hum.master.gain.setTargetAtTime(target, a.currentTime, 0.8);
    }

    // 형광등 깜빡임
    if (now >= this.nextFlicker) {
      this.nextFlicker = now + 4000 + Math.random() * 9000;
      const at = this.facility.flicker(me);
      if (at) {
        const d = at.distanceTo(me);
        const vol = move.ambienceVolume * 0.35 * Math.max(0, 1 - d / 30);
        for (let i = 0; i < 4; i++) setTimeout(() => this.fx.crackle(vol * (0.5 + Math.random() * 0.5)), i * 70 + Math.random() * 60);
        // 깜빡이는 동안 윙윙도 잠깐 끊김
        if (this.hum && vol > 0.02) {
          const g = this.hum.master.gain;
          g.cancelScheduledValues(a.currentTime);
          g.setValueAtTime(move.ambienceVolume * 0.02, a.currentTime);
        }
      }
    }
    this.facility.updateFlicker(now);

    // 심장 박동 + 공포 화면 (내가 생존자, 살아 있고, 사냥 중)
    let k = 0;
    const m = round.monster;
    if (round.active && m && !m.isMe && round.me.life !== 'dead' && (round.phase === 'hunt' || round.phase === 'hide')) {
      const d = round.posOf(m).distanceTo(me);
      k = Math.max(0, 1 - d / move.heartRange);
      if (round.me.life === 'caught') k = 1;
    }
    if (k > 0 && now >= this.nextBeat) {
      const bpm = 70 + 95 * k;
      this.nextBeat = now + 60000 / bpm;
      const vol = move.heartbeatVolume * (0.15 + 0.85 * k) * 0.5;
      this.fx.heartbeat(vol);
      this.fx.shake += 0.025 * k * move.fearVignette;
    }
    if (k === 0) this.nextBeat = Math.max(this.nextBeat, now);
    this.fear += (k - this.fear) * Math.min(1, dt * 3);
    this.vignette.style.opacity = String(Math.min(1, this.fear * move.fearVignette));
  }
}
