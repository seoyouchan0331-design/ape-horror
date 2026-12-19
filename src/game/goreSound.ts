import * as THREE from 'three';
import { move } from '../config/movement';

/**
 * 잔혹 소리 (사용자 요청 2026-12-19 "죽고 다치는 소리 훨씬 더 리얼하게").
 * 녹음 파일 없이 코드로 소리를 "합성"해서 미리 만들어 둠 (무료·원작 소리 안 씀):
 * - 뼈: 셀러리 꺾는 소리처럼 날카로운 딱 + 잘게 쪼개지는 파편음 + 둔한 쿵
 * - 살·피: 물방울(올라가는 짧은 음)을 잔뜩 겹쳐 질척한 소리
 * - 목소리: 성대 떨림(펄스) → 입 모양(모음 공명) 필터로 사람 비명·신음·꾸르륵
 * 재생할 때는 거리만큼 작고 먹먹하게, 좌우로 나뉘고, 방 울림(잔향)을 섞음.
 */

export type GoreSfx = 'bone' | 'crush' | 'squelch' | 'tear' | 'slice' | 'stab' | 'splat' | 'gush' | 'thud' | 'drip';
export type VoiceKind = 'pain' | 'grunt' | 'scream' | 'groan' | 'death';

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const gauss = () => {
  let u = 0;
  for (let i = 0; i < 4; i++) u += Math.random();
  return (u - 2) * 1.22;
};

// ------------------------------------------------------------------ 합성 도구

class Buf {
  d: Float32Array;
  constructor(public sr: number, sec: number) {
    this.d = new Float32Array(Math.ceil(sr * sec));
  }
  /** 다른 층을 t초 위치에 더함 */
  mix(src: Float32Array, t: number, gain = 1) {
    const o = Math.floor(t * this.sr);
    const n = Math.min(src.length, this.d.length - o);
    for (let i = 0; i < n; i++) this.d[o + i] += src[i] * gain;
  }
  layer(sec: number) {
    return new Float32Array(Math.ceil(this.sr * sec));
  }
  /** 감쇠하는 사인 (나무·뼈 울림, 쿵) */
  ring(t0: number, f: number, decay: number, amp: number, fEnd = f) {
    const sr = this.sr;
    const o = Math.floor(t0 * sr);
    const n = Math.min(this.d.length - o, Math.floor(decay * 7 * sr));
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const ff = f + (fEnd - f) * Math.min(1, t / (decay * 3));
      ph += (TAU * ff) / sr;
      this.d[o + i] += amp * Math.sin(ph) * Math.exp(-t / decay) * Math.min(1, i / 8);
    }
  }
  /** 물방울: 짧게 울리며 음이 올라감 (질척한 소리의 재료) */
  bubble(t0: number, f: number, dur: number, amp: number) {
    const sr = this.sr;
    const o = Math.floor(t0 * sr);
    const n = Math.min(this.d.length - o, Math.floor(dur * sr));
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * f * (1 + (1.6 * t) / dur)) / sr;
      this.d[o + i] += amp * Math.sin(ph) * Math.exp(-t / (dur * 0.35)) * Math.min(1, i / 20);
    }
  }
  /** 거친 소리 조각 (필터는 따로) */
  static burst(dst: Float32Array, sr: number, t0: number, dur: number, amp: number, attack = 0.001) {
    const o = Math.floor(t0 * sr);
    const n = Math.min(dst.length - o, Math.floor(dur * 4 * sr));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = t < attack ? t / attack : Math.exp(-(t - attack) / (dur * 0.3));
      dst[o + i] += amp * (Math.random() * 2 - 1) * env;
    }
  }
  normalize(peak = 0.9) {
    let m = 0;
    for (const v of this.d) m = Math.max(m, Math.abs(v));
    if (m > 0) for (let i = 0; i < this.d.length; i++) this.d[i] *= peak / m;
    // 끝을 살짝 줄여 딸깍 방지
    const fade = Math.min(this.d.length, Math.floor(this.sr * 0.01));
    for (let i = 0; i < fade; i++) this.d[this.d.length - 1 - i] *= i / fade;
    return this;
  }
}

/** RBJ 바이쿼드 필터 (제자리) */
function biquad(x: Float32Array, sr: number, type: 'lp' | 'hp' | 'bp', f: number, q = 0.707) {
  const w = (TAU * Math.min(f, sr * 0.45)) / sr;
  const cw = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'lp') [b0, b1, b2] = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2];
  else if (type === 'hp') [b0, b1, b2] = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2];
  else [b0, b1, b2] = [al, 0, -al];
  const a0 = 1 + al;
  const a1 = -2 * cw;
  const a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    x[i] = y0;
  }
  return x;
}

/** 잘게 쪼개지는 딱딱 소리들 (뼈 파편, 힘줄 끊김) */
function clicks(b: Buf, t0: number, span: number, count: number, amp: number, freq: number, rising = false) {
  const L = b.layer(t0 + span + 0.05);
  for (let i = 0; i < count; i++) {
    const u = rising ? Math.sqrt(Math.random()) : Math.pow(Math.random(), 1.8);
    const t = t0 + u * span;
    const a = amp * rnd(0.3, 1) * (rising ? 0.4 + u * 0.6 : 1 - u * 0.7);
    Buf.burst(L, b.sr, t, rnd(0.0008, 0.0025), a);
  }
  biquad(L, b.sr, 'bp', freq, 1.2);
  b.mix(L, 0, 2.2);
}

/** 질척한 물방울 무리 */
function wet(b: Buf, t0: number, span: number, count: number, amp: number, fLo = 180, fHi = 900) {
  for (let i = 0; i < count; i++) {
    const t = t0 + Math.pow(Math.random(), 1.5) * span;
    b.bubble(t, rnd(fLo, fHi), rnd(0.012, 0.05), amp * rnd(0.35, 1));
  }
}

function noiseLayer(b: Buf, t0: number, dur: number, amp: number, type: 'lp' | 'hp' | 'bp', f: number, q = 0.707, attack = 0.001) {
  const L = b.layer(t0 + dur * 4 + 0.01);
  Buf.burst(L, b.sr, t0, dur, amp, attack);
  biquad(L, b.sr, type, f, q);
  b.mix(L, 0);
}

function crack(b: Buf, t0: number, amp: number) {
  noiseLayer(b, t0, 0.005, amp, 'hp', 1500);
  b.ring(t0, rnd(850, 1400), 0.012, amp * 0.5);
  b.ring(t0, rnd(1900, 2700), 0.008, amp * 0.35);
  b.ring(t0, rnd(3300, 4200), 0.005, amp * 0.2);
}

const SFX: Record<GoreSfx, (sr: number) => Buf> = {
  bone(sr) {
    const b = new Buf(sr, 0.45);
    crack(b, 0.002, 1);
    clicks(b, 0.006, rnd(0.04, 0.11), Math.floor(rnd(6, 15)), 0.7, rnd(2600, 4200));
    b.ring(0, rnd(95, 125), 0.05, 0.6, 50);
    wet(b, 0.01, 0.12, Math.floor(rnd(3, 6)), 0.15, 300, 800);
    return b.normalize();
  },
  crush(sr) {
    const b = new Buf(sr, 0.85);
    b.ring(0, rnd(60, 80), 0.09, 0.9, 38);
    noiseLayer(b, 0, 0.25, 0.7, 'lp', 700);
    clicks(b, 0.004, 0.35, Math.floor(rnd(40, 70)), 0.75, rnd(2600, 3400));
    clicks(b, 0.01, 0.3, Math.floor(rnd(20, 35)), 0.6, rnd(1000, 1500));
    crack(b, rnd(0.08, 0.2), 0.7);
    wet(b, 0.02, 0.4, Math.floor(rnd(10, 18)), 0.3, 150, 600);
    return b.normalize();
  },
  squelch(sr) {
    const b = new Buf(sr, 0.55);
    const L = b.layer(0.4);
    Buf.burst(L, sr, 0, 0.18, 0.5, 0.01);
    biquad(L, sr, 'lp', rnd(700, 1100), 3);
    b.mix(L, 0);
    wet(b, 0, 0.3, Math.floor(rnd(14, 26)), 0.6, 160, 900);
    b.ring(0.02, 320, 0.06, 0.2, 120);
    return b.normalize();
  },
  tear(sr) {
    const b = new Buf(sr, 1.0);
    const end = rnd(0.4, 0.6);
    // 힘줄이 늘어나며 점점 빨라지는 뚝뚝
    clicks(b, 0, end, Math.floor(rnd(90, 150)), 0.45, rnd(1500, 2200), true);
    // 살이 늘어나는 거친 소리 (점점 커짐)
    const L = b.layer(end + 0.05);
    for (let i = 0; i < L.length; i++) {
      const u = i / (end * sr);
      L[i] = (Math.random() * 2 - 1) * Math.min(1, u * u) * 0.35;
    }
    biquad(L, sr, 'bp', rnd(800, 1100), 2);
    b.mix(L, 0);
    crack(b, end, 1);
    clicks(b, end + 0.003, 0.06, 10, 0.5, 3500);
    wet(b, end, 0.35, Math.floor(rnd(14, 22)), 0.5, 160, 800);
    noiseLayer(b, end, 0.1, 0.4, 'lp', 900, 2);
    return b.normalize();
  },
  slice(sr) {
    const b = new Buf(sr, 0.5);
    noiseLayer(b, 0, 0.03, 0.8, 'hp', rnd(3200, 4200), 0.7, 0.002);
    noiseLayer(b, 0.004, 0.07, 0.45, 'bp', rnd(1300, 1800), 1.5);
    b.ring(0, rnd(140, 170), 0.03, 0.4, 70);
    wet(b, 0.01, 0.2, Math.floor(rnd(10, 16)), 0.45, 200, 1000);
    return b.normalize();
  },
  stab(sr) {
    const b = new Buf(sr, 0.55);
    b.ring(0, rnd(130, 160), 0.05, 0.85, 60);
    noiseLayer(b, 0, 0.08, 0.5, 'lp', 600);
    wet(b, 0.02, 0.22, Math.floor(rnd(8, 13)), 0.5, 180, 600);
    b.ring(0.15, 600, 0.05, 0.1, 200); // 빼낼 때 빨려 나오는 소리
    wet(b, 0.15, 0.15, 6, 0.3, 300, 900);
    return b.normalize();
  },
  splat(sr) {
    const b = new Buf(sr, 0.6);
    noiseLayer(b, 0, 0.12, 0.5, 'lp', rnd(1400, 2000));
    for (let i = 0, n = Math.floor(rnd(25, 40)); i < n; i++) b.bubble(0.02 + Math.pow(Math.random(), 2) * 0.45, rnd(900, 2600), rnd(0.004, 0.012), rnd(0.1, 0.35));
    return b.normalize();
  },
  gush(sr) {
    const b = new Buf(sr, 1.7);
    for (const t of [0, rnd(0.4, 0.5), rnd(0.85, 0.95)]) {
      noiseLayer(b, t, 0.3, 0.5, 'lp', rnd(900, 1300), 0.707, 0.03);
      noiseLayer(b, t, 0.2, 0.15, 'bp', 2500, 2, 0.02);
      wet(b, t, 0.35, 10, 0.4, 250, 900);
    }
    return b.normalize();
  },
  thud(sr) {
    const b = new Buf(sr, 0.5);
    b.ring(0, rnd(70, 85), 0.08, 1, 45);
    noiseLayer(b, 0, 0.1, 0.6, 'lp', 250);
    noiseLayer(b, 0, 0.01, 0.4, 'bp', 1500, 1);
    wet(b, 0.01, 0.08, 4, 0.12, 200, 500);
    return b.normalize();
  },
  drip(sr) {
    const b = new Buf(sr, 0.25);
    b.bubble(0, rnd(1200, 2200), 0.03, 1);
    noiseLayer(b, 0, 0.01, 0.1, 'hp', 3000);
    return b.normalize(0.6);
  },
};

// ------------------------------------------------------------------ 목소리 합성

interface Key {
  t: number;
  f0: number;
  amp: number;
  /** 입 모양 공명 F1 F2 F3 */
  F: [number, number, number];
  rough: number;
  breath: number;
  jitter: number;
}

const V = {
  a: [800, 1200, 2600] as [number, number, number],
  A: [950, 1450, 2900] as [number, number, number], // 비명용 "아" (입 크게)
  e: [650, 1750, 2700] as [number, number, number],
  o: [570, 860, 2450] as [number, number, number],
  u: [430, 1000, 2300] as [number, number, number],
};

function lerpKey(keys: Key[], t: number): Key {
  if (t <= keys[0].t) return keys[0];
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i];
    if (t <= b.t) {
      const a = keys[i - 1];
      const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
      const l = (x: number, y: number) => x + (y - x) * u;
      return {
        t,
        f0: l(a.f0, b.f0),
        amp: l(a.amp, b.amp),
        F: [l(a.F[0], b.F[0]), l(a.F[1], b.F[1]), l(a.F[2], b.F[2])],
        rough: l(a.rough, b.rough),
        breath: l(a.breath, b.breath),
        jitter: l(a.jitter, b.jitter),
      };
    }
  }
  return keys[keys.length - 1];
}

/**
 * 성대 펄스(로젠버그 파형의 미분) + 숨소리 → 모음 공명 3개(+밝은 4번째) 병렬 필터.
 * rough = 주기마다 세기·길이가 흔들림 + 한 주기 걸러 약해짐(찢어지는 비명), jitter = 음 흔들림.
 */
function voice(sr: number, dur: number, keys: Key[], opt: { vib?: number; vibRate?: number; gurgle?: number; bw?: number } = {}) {
  const b = new Buf(sr, dur);
  const n = b.d.length;
  const vib = opt.vib ?? 0.02;
  const vibRate = opt.vibRate ?? 6;
  const bwK = opt.bw ?? 1;
  // 공명기 상태
  const ys = [0, 0, 0, 0, 0, 0, 0, 0];
  const gains = [1, 0.55, 0.3, 0.12];
  const bws = [90 * bwK, 120 * bwK, 170 * bwK, 300];
  let coef: number[][] = [];
  let ph = 0;
  let periodF = 1;
  let periodA = 1;
  let odd = false;
  let gPrev = 0;
  let k: Key = keys[0];
  let gurglePh = 0;
  let gurgleAmp = 1;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if ((i & 31) === 0) {
      k = lerpKey(keys, t);
      const Fs = [k.F[0], k.F[1], k.F[2], 3500];
      coef = Fs.map((F, j) => {
        const r = Math.exp((-Math.PI * bws[j]) / sr);
        return [-2 * r * Math.cos((TAU * Math.min(F, sr * 0.45)) / sr), r * r, 1 - r];
      });
      if (opt.gurgle) {
        // 목에 피가 고여 꾸르륵: 불규칙하게 막혔다 뚫림
        gurglePh += (TAU * rnd(8, 22) * 32) / sr;
        gurgleAmp = 1 - opt.gurgle * 0.5 * (1 + Math.sin(gurglePh)) * rnd(0.6, 1);
      }
    }
    const f0 = k.f0 * periodF * (1 + vib * Math.sin(TAU * vibRate * t));
    ph += f0 / sr;
    if (ph >= 1) {
      ph -= 1;
      // 새 주기: 흔들림
      periodF = 1 + k.jitter * gauss();
      odd = !odd;
      periodA = (1 + k.rough * 0.35 * gauss()) * (odd ? 1 - k.rough * 0.55 : 1);
    }
    // 로젠버그 성문 흐름
    const Tp = 0.42;
    const Tn = 0.16;
    const g = ph < Tp ? 0.5 * (1 - Math.cos((Math.PI * ph) / Tp)) : ph < Tp + Tn ? Math.cos((Math.PI * (ph - Tp)) / (2 * Tn)) : 0;
    const exc = (g - gPrev) * (sr / Math.max(60, f0)) * 0.05 * periodA;
    gPrev = g;
    const asp = (Math.random() * 2 - 1) * k.breath * (0.35 + g * 0.65);
    const x = (exc + asp) * k.amp * gurgleAmp;
    let y = 0;
    for (let j = 0; j < 4; j++) {
      const [a1, a2, gn] = coef[j];
      const y0 = gn * x - a1 * ys[j * 2] - a2 * ys[j * 2 + 1];
      ys[j * 2 + 1] = ys[j * 2];
      ys[j * 2] = y0;
      y += y0 * gains[j];
    }
    b.d[i] = y;
  }
  return b;
}

const key = (t: number, f0: number, amp: number, F: [number, number, number], rough: number, breath: number, jitter = 0.02): Key => ({
  t,
  f0,
  amp,
  F,
  rough,
  breath,
  jitter,
});

const VOICES: Record<VoiceKind, (sr: number) => Buf> = {
  /** 맞았을 때 "아악!" */
  pain(sr) {
    const d = rnd(0.55, 0.8);
    const p = rnd(0.9, 1.15);
    const b = voice(sr, d + 0.05, [
      key(0, 330 * p, 0, V.a, 0.3, 0.3),
      key(0.03, 470 * p, 1, V.A, 0.4, 0.25),
      key(0.2, 540 * p, 1, V.A, 0.5, 0.25),
      key(d * 0.7, 400 * p, 0.7, V.a, 0.45, 0.3),
      key(d, 240 * p, 0, V.o, 0.3, 0.5, 0.04),
    ], { vib: 0.025, vibRate: 7, bw: 1.3 });
    return b.normalize();
  },
  /** 짧게 "윽!" */
  grunt(sr) {
    const d = rnd(0.22, 0.32);
    const p = rnd(0.9, 1.1);
    const b = voice(sr, d + 0.05, [
      key(0, 190 * p, 0, V.u, 0.5, 0.4),
      key(0.015, 220 * p, 1, V.u, 0.6, 0.35),
      key(d * 0.6, 170 * p, 0.6, V.o, 0.5, 0.45, 0.04),
      key(d, 130 * p, 0, V.o, 0.4, 0.6, 0.06),
    ], { vib: 0, bw: 1.2 });
    return b.normalize();
  },
  /** 잡혔을 때 길게 찢어지는 비명 + 숨 들이쉼 */
  scream(sr) {
    const d = rnd(1.4, 2.1);
    const p = rnd(0.9, 1.12);
    const total = d + 0.55;
    const b = voice(sr, total, [
      key(0, 500 * p, 0, V.a, 0.4, 0.3),
      key(0.06, 680 * p, 1, V.A, 0.6, 0.3, 0.03),
      key(0.35, 820 * p, 1, V.A, 0.7, 0.3, 0.035),
      key(d * 0.55, 760 * p, 0.95, V.e, 0.65, 0.3, 0.03),
      key(d * 0.85, 650 * p, 0.8, V.A, 0.7, 0.35, 0.04),
      key(d, 420 * p, 0, V.a, 0.5, 0.5, 0.05),
      key(total, 420 * p, 0, V.a, 0.5, 0.5),
    ], { vib: 0.05, vibRate: rnd(5.5, 7.5), bw: 1.5 });
    // 숨을 헉 들이쉼
    const g = b.layer(0.4);
    for (let i = 0; i < g.length; i++) {
      const u = i / g.length;
      g[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * u) * 0.3;
    }
    biquad(g, sr, 'bp', 2200, 3);
    biquad(g, sr, 'bp', 1300, 2);
    b.mix(g, d + 0.12, 0.12);
    return b.normalize();
  },
  /** 쓰러져서 "으으…" 신음 */
  groan(sr) {
    const d = rnd(0.9, 1.4);
    const p = rnd(0.9, 1.1);
    const b = voice(sr, d + 0.05, [
      key(0, 130 * p, 0, V.o, 0.3, 0.4, 0.03),
      key(0.12, 145 * p, 0.8, V.o, 0.35, 0.35, 0.03),
      key(d * 0.6, 120 * p, 0.6, V.u, 0.4, 0.4, 0.05),
      key(d, 85 * p, 0, V.u, 0.6, 0.6, 0.15),
    ], { vib: 0.03, vibRate: 4 });
    return b.normalize(0.7);
  },
  /** 죽을 때: 짧은 외마디 → 피에 막힌 꾸르륵 → 마지막 숨 */
  death(sr) {
    const p = rnd(0.9, 1.1);
    const b = voice(sr, 2.4, [
      key(0, 380 * p, 0, V.a, 0.5, 0.3),
      key(0.03, 460 * p, 1, V.A, 0.6, 0.3),
      key(0.25, 330 * p, 0.8, V.a, 0.6, 0.35, 0.04),
      key(0.4, 110 * p, 0.6, V.o, 0.7, 0.3, 0.12),
      key(1.4, 80 * p, 0.45, V.u, 0.9, 0.35, 0.25),
      key(2.0, 60 * p, 0, V.u, 1, 0.5, 0.3),
    ], { vib: 0.02, gurgle: 0.9 });
    wet(b, 0.4, 1.5, 34, 0.09, 180, 650);
    noiseLayer(b, 1.95, 0.25, 0.08, 'lp', 1200, 0.707, 0.05);
    return b.normalize();
  },
};

// ------------------------------------------------------------------ 재생

const VARIANTS = 4;

export class GoreSound {
  private bank = new Map<string, AudioBuffer[]>();
  private master: GainNode;
  private verb: ConvolverNode;
  private voices = new Map<number, { src: AudioBufferSourceNode; gain: GainNode }>();
  private last = new Map<string, number>();

  constructor(private a: AudioContext, private listener: THREE.Vector3, private yaw: () => number) {
    this.master = a.createGain();
    // 여러 비명·소리가 겹쳐도 찢어지지 않게 눌러 줌
    const comp = a.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    this.master.connect(comp).connect(a.destination);
    // 방 울림: 짧게 줄어드는 잡음으로 만든 잔향
    this.verb = a.createConvolver();
    const len = Math.floor(a.sampleRate * 1.3);
    const ir = a.createBuffer(2, len, a.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const u = i / len;
        lp += ((Math.random() * 2 - 1) - lp) * (0.6 - u * 0.45); // 갈수록 먹먹하게
        d[i] = lp * Math.pow(1 - u, 2.6) * (i < a.sampleRate * 0.012 ? 0 : 1);
      }
    }
    this.verb.buffer = ir;
    this.verb.connect(this.master);
    // 처음 쓸 때 끊기지 않게 조금씩 미리 만들어 둠
    const names = [...Object.keys(SFX).map((k) => 's:' + k), ...Object.keys(VOICES).map((k) => 'v:' + k)];
    names.forEach((nm, i) => setTimeout(() => this.get(nm), 200 + i * 60));
  }

  private get(name: string) {
    let list = this.bank.get(name);
    if (!list) {
      const [kind, id] = name.split(':');
      const make = kind === 's' ? SFX[id as GoreSfx] : VOICES[id as VoiceKind];
      list = [];
      for (let i = 0; i < VARIANTS; i++) {
        const b = make(this.a.sampleRate);
        const ab = this.a.createBuffer(1, b.d.length, this.a.sampleRate);
        ab.getChannelData(0).set(b.d);
        list.push(ab);
      }
      this.bank.set(name, list);
    }
    return list[Math.floor(Math.random() * list.length)];
  }

  /** 소리 하나를 위치에 놓아 재생: 멀수록 작고 먹먹, 좌우, 잔향 */
  private route(buf: AudioBuffer, at: THREE.Vector3, vol: number, range: number, rate: number) {
    const a = this.a;
    if (a.state !== 'running' || vol <= 0) return null;
    const dist = at.distanceTo(this.listener);
    if (dist > range) return null;
    const near = 1 - dist / range;
    const g = vol * near * near * (1 / (1 + dist * 0.06));
    if (g < 0.004) return null;
    const src = a.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 18000 * Math.pow(0.1, dist / range);
    const gain = a.createGain();
    gain.gain.value = g;
    const pan = a.createStereoPanner();
    const y = this.yaw();
    const rx = Math.cos(y);
    const rz = -Math.sin(y);
    const dx = at.x - this.listener.x;
    const dz = at.z - this.listener.z;
    const len = Math.hypot(dx, dz);
    pan.pan.value = len > 0.5 ? THREE.MathUtils.clamp(((dx * rx + dz * rz) / len) * 0.8, -0.8, 0.8) : 0;
    const send = a.createGain();
    send.gain.value = 0.18 + 0.5 * (1 - near);
    src.connect(lp).connect(gain).connect(pan).connect(this.master);
    gain.connect(send).connect(this.verb);
    src.start();
    return { src, gain };
  }

  /** 잔혹 효과음 (뼈·살·피). minGapMs: 같은 소리가 너무 겹치지 않게 */
  play(kind: GoreSfx, at: THREE.Vector3, vol = 1, rate = 1, minGapMs = 40) {
    const now = performance.now();
    if (now - (this.last.get(kind) ?? -1e9) < minGapMs) return;
    this.last.set(kind, now);
    this.master.gain.value = move.goreVolume;
    this.route(this.get('s:' + kind), at, vol * 0.8, 32, rate * rnd(0.9, 1.1));
  }

  /** 목소리 (비명·신음). 한 사람은 한 번에 한 소리만 (새 소리가 이전 소리를 끊음) */
  voice(owner: number, kind: VoiceKind, at: THREE.Vector3, pitch = 1, vol = 1) {
    const old = this.voices.get(owner);
    if (old) {
      old.gain.gain.setTargetAtTime(0, this.a.currentTime, 0.03);
      try {
        old.src.stop(this.a.currentTime + 0.15);
      } catch {
        /* 이미 끝남 */
      }
      this.voices.delete(owner);
    }
    this.master.gain.value = move.goreVolume;
    const r = this.route(this.get('v:' + kind), at, vol * move.voiceVolume, 60, pitch * rnd(0.96, 1.04));
    if (!r) return;
    this.voices.set(owner, r);
    r.src.onended = () => {
      if (this.voices.get(owner) === r) this.voices.delete(owner);
    };
  }

  /** 사람 목소리를 멈춤 (죽은 뒤 등) */
  hush(owner: number) {
    const old = this.voices.get(owner);
    if (!old) return;
    old.gain.gain.setTargetAtTime(0, this.a.currentTime, 0.05);
    try {
      old.src.stop(this.a.currentTime + 0.3);
    } catch {
      /* 이미 끝남 */
    }
    this.voices.delete(owner);
  }
}
