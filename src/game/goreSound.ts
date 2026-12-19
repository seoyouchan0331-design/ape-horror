import * as THREE from 'three';
import { move } from '../config/movement';

/**
 * 잔혹 소리 (사용자 요청 2026-12-19 "죽고 다치는 소리 훨씬 더 리얼하게").
 * 녹음 파일 없이 코드로 소리를 "합성"해서 미리 만들어 둠 (무료·원작 소리 안 씀):
 * - 뼈: 셀러리 꺾는 소리처럼 날카로운 딱 + 잘게 쪼개지는 파편음 + 둔한 쿵
 * - 살·피: 음높이 없는 짧은 잡음 알갱이를 겹쳐 질척한 소리
 * - 목소리: 성대 떨림(펄스) → 입 모양(모음 공명) 필터로 사람 비명·신음·꾸르륵
 * 재생할 때는 거리만큼 작고 먹먹하게, 좌우로 나뉘고, 방 울림(잔향)을 섞음.
 */

export type GoreSfx = 'bone' | 'crush' | 'squelch' | 'tear' | 'slice' | 'stab' | 'splat' | 'gush' | 'thud' | 'drip' | 'bleed' | 'burst';

/**
 * 사용자가 준 녹음 소리 (public/sfx, 2026-12-19). 불러오면 합성 소리 대신 이걸 씀.
 * - blood-splatter: 순간 피 튐 (Pixabay universfield) / blood-burst: 몸이 터지며 피가 확 (ElevenLabs)
 * - blood-gush: 피 뿜어져 나옴 (ElevenLabs) / blood-ooze: 피가 줄줄 새어 나옴
 */
const SAMPLES: Partial<Record<GoreSfx, string[]>> = {
  splat: ['blood-splatter'],
  burst: ['blood-burst'],
  bleed: ['blood-gush', 'blood-ooze'],
  gush: ['blood-gush'],
};
/** 녹음 소리별 크기 (합성 소리와 맞춤) */
const SAMPLE_VOL: Record<string, number> = { 'blood-splatter': 1, 'blood-burst': 0.9, 'blood-gush': 0.7, 'blood-ooze': 0.8 };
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

/**
 * 축축한 소리 (사용자 피드백: 물방울 → "비눗방울", 날카로운 잡음 → "총소리").
 * 그래서: 음 없는 잡음인데 천천히 커지고(시작이 안 날카로움), 낮은 쪽만 남기고,
 * 세기가 불규칙하게 출렁여서 "찌걱·철퍽" 느낌. 고음은 아주 작은 물기 지글거림만.
 */
function mush(b: Buf, t0: number, dur: number, amp: number, f = 600) {
  const sr = b.sr;
  const L = b.layer(t0 + dur + 0.05);
  const o = Math.floor(t0 * sr);
  const n = Math.floor(dur * sr);
  const att = rnd(0.015, 0.035);
  let mod = 1;
  for (let i = 0; i < n && o + i < L.length; i++) {
    const t = i / sr;
    if ((i & 63) === 0) mod = 0.25 + Math.random() * 0.75; // 불규칙한 출렁임
    const env = Math.min(1, t / att) * Math.pow(1 - t / dur, 1.6);
    L[o + i] = (Math.random() * 2 - 1) * env * mod * amp;
  }
  biquad(L, sr, 'lp', f, 0.6);
  biquad(L, sr, 'lp', f * 1.3, 0.6);
  biquad(L, sr, 'hp', 90);
  b.mix(L, 0);
  // 물기: 아주 작은 지글거림
  const C = b.layer(t0 + dur + 0.05);
  for (let k = 0, m = Math.floor(dur * 120); k < m; k++) Buf.burst(C, sr, t0 + Math.random() * dur * 0.8, 0.0006, amp * rnd(0.05, 0.15));
  biquad(C, sr, 'bp', 3000, 0.8);
  b.mix(C, 0);
}

/** 뼈가 우두둑: 작고 마른 딱딱 소리 여러 개 (큰 "탕" 없이) */
function snapBits(b: Buf, t0: number, span: number, count: number, amp: number) {
  const sr = b.sr;
  const L = b.layer(t0 + span + 0.05);
  for (let k = 0; k < count; k++) {
    const t = t0 + Math.pow(Math.random(), 1.4) * span;
    Buf.burst(L, sr, t, rnd(0.0008, 0.002), amp * rnd(0.3, 1), 0.0004);
  }
  biquad(L, sr, 'bp', rnd(1400, 2200), 1.4);
  biquad(L, sr, 'lp', 4500);
  b.mix(L, 0, 2);
}

/** 둔한 몸 부딪힘 (낮고 짧게, 시작 부드럽게) */
function bodyThump(b: Buf, t0: number, amp: number) {
  const sr = b.sr;
  const L = b.layer(t0 + 0.2);
  const o = Math.floor(t0 * sr);
  let ph = 0;
  for (let i = 0; i < sr * 0.15 && o + i < L.length; i++) {
    const t = i / sr;
    ph += (TAU * (90 - 40 * Math.min(1, t / 0.08))) / sr;
    L[o + i] = Math.sin(ph) * Math.min(1, t / 0.006) * Math.exp(-t / 0.035) * amp;
  }
  b.mix(L, 0);
  mush(b, t0, 0.08, amp * 0.5, 350);
}

const SFX: Record<Exclude<GoreSfx, 'burst'>, (sr: number) => Buf> = {
  bone(sr) {
    const b = new Buf(sr, 0.35);
    snapBits(b, 0.005, rnd(0.05, 0.12), Math.floor(rnd(8, 16)), 0.8);
    mush(b, 0, 0.15, 0.25, 500);
    return b.normalize(0.6);
  },
  crush(sr) {
    const b = new Buf(sr, 0.7);
    snapBits(b, 0.01, 0.35, Math.floor(rnd(35, 60)), 0.6);
    mush(b, 0, 0.5, 0.8, 450);
    bodyThump(b, 0, 0.5);
    return b.normalize(0.75);
  },
  squelch(sr) {
    const b = new Buf(sr, 0.45);
    mush(b, 0, rnd(0.22, 0.35), 1, rnd(450, 700));
    mush(b, rnd(0.06, 0.12), 0.18, 0.5, rnd(300, 500));
    return b.normalize(0.7);
  },
  tear(sr) {
    const b = new Buf(sr, 0.9);
    const end = rnd(0.35, 0.55);
    // 늘어나며 찢어지는 살 (점점 커짐) + 힘줄 툭툭
    const sr2 = b.sr;
    const L = b.layer(end + 0.05);
    let mod = 1;
    for (let i = 0; i < L.length; i++) {
      const u = i / (end * sr2);
      if ((i & 127) === 0) mod = 0.3 + Math.random() * 0.7;
      L[i] = (Math.random() * 2 - 1) * Math.min(1, u * u) * mod * 0.6;
    }
    biquad(L, sr2, 'lp', 900, 0.6);
    biquad(L, sr2, 'hp', 150);
    b.mix(L, 0);
    snapBits(b, end * 0.5, end * 0.5, 12, 0.4);
    snapBits(b, end, 0.05, 6, 0.7);
    mush(b, end, 0.3, 0.8, 550);
    return b.normalize(0.7);
  },
  slice(sr) {
    const b = new Buf(sr, 0.45);
    // 날이 살을 가르는 "스윽" (짧고 부드럽게) + 축축함
    const L = b.layer(0.2);
    for (let i = 0; i < L.length; i++) {
      const t = i / sr;
      L[i] = (Math.random() * 2 - 1) * Math.min(1, t / 0.01) * Math.exp(-t / 0.05) * 0.5;
    }
    biquad(L, sr, 'bp', 1600, 0.8);
    b.mix(L, 0);
    mush(b, 0.01, 0.28, 0.9, 650);
    return b.normalize(0.65);
  },
  stab(sr) {
    const b = new Buf(sr, 0.5);
    bodyThump(b, 0, 0.6);
    mush(b, 0.01, 0.3, 1, 500);
    mush(b, 0.18, 0.15, 0.4, 400); // 빼낼 때
    return b.normalize(0.7);
  },
  splat(sr) {
    const b = new Buf(sr, 0.5);
    mush(b, 0, 0.12, 0.7, 900);
    const D = b.layer(0.5);
    for (let k = 0, n = Math.floor(rnd(15, 25)); k < n; k++) {
      const t = 0.03 + Math.pow(Math.random(), 2) * 0.4;
      const g = new Float32Array(Math.ceil(sr * 0.03));
      for (let i = 0; i < g.length; i++) g[i] = (Math.random() * 2 - 1) * Math.min(1, i / (sr * 0.003)) * Math.exp(-i / (sr * 0.006));
      const o = Math.floor(t * sr);
      const a = rnd(0.1, 0.35);
      for (let i = 0; i < g.length && o + i < D.length; i++) D[o + i] += g[i] * a;
    }
    biquad(D, sr, 'lp', 1400, 0.6);
    b.mix(D, 0);
    return b.normalize(0.55);
  },
  gush(sr) {
    const b = new Buf(sr, 1.6);
    for (const t of [0, rnd(0.4, 0.5), rnd(0.85, 0.95)]) mush(b, t, 0.4, 1, rnd(600, 900));
    return b.normalize(0.5);
  },
  thud(sr) {
    const b = new Buf(sr, 0.3);
    bodyThump(b, 0, 1);
    return b.normalize(0.6);
  },
  /**
   * 피가 뿜어져 흐름: "쏴아—" (사용자 피드백: 짧고 센 소리를 반복하면 총소리·두드리는 소리 같음)
   * → 시작·끝이 아주 천천히, 낮고 부드러운 물 흐르는 소리, 심장 뛰듯 살짝 커졌다 작아짐.
   */
  bleed(sr) {
    const b = new Buf(sr, 1.3);
    const n = b.d.length;
    const L = b.layer(1.3);
    const H = b.layer(1.3);
    let m1 = 0;
    let m2 = 0;
    const beat = rnd(1.1, 1.4);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = t / 1.3;
      // 천천히 시작해서 천천히 끝남 (딱 하는 시작 없음)
      const env = Math.sin(Math.PI * u) ** 1.5;
      // 심장 박동처럼 출렁 (부드러운 사인)
      const pulse = 0.65 + 0.35 * Math.sin(TAU * beat * t - 1.2);
      // 물 흐름의 느린 흔들림 (부드럽게 바뀌는 무작위)
      m1 += (Math.random() - m1) * 0.0008;
      m2 += (Math.random() - m2) * 0.003;
      L[i] = (Math.random() * 2 - 1) * env * pulse * (0.6 + m1 * 0.8);
      H[i] = (Math.random() * 2 - 1) * env * pulse * (0.3 + m2 * 0.7);
    }
    biquad(L, sr, 'lp', 700, 0.6);
    biquad(L, sr, 'lp', 900, 0.6);
    biquad(L, sr, 'hp', 120);
    biquad(H, sr, 'bp', rnd(1800, 2400), 1.2); // 졸졸 흐르는 물기
    b.mix(L, 0, 1);
    b.mix(H, 0, 0.18);
    return b.normalize(0.35);
  },
  drip(sr) {
    const b = new Buf(sr, 0.15);
    mush(b, 0, 0.04, 1, 800);
    return b.normalize(0.4);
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
    for (let k = 0; k < 8; k++) mush(b, 0.4 + Math.random() * 1.4, 0.12, 0.12, 400);
    mush(b, 1.95, 0.35, 0.1, 900);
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
  private samples = new Map<string, AudioBuffer>();
  /** 지금 나고 있는 효과음 (자리·끝나는 시각) */
  private active: { kind: GoreSfx; at: THREE.Vector3; end: number }[] = [];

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
    const len = Math.floor(a.sampleRate * 0.6);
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
    // 녹음 소리 불러오기 (실패하면 합성 소리 그대로)
    for (const nm of new Set(Object.values(SAMPLES).flat())) {
      fetch(`${import.meta.env.BASE_URL}sfx/${nm}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((ab) => a.decodeAudioData(ab))
        .then((buf) => this.samples.set(nm, buf))
        .catch(() => {});
    }
  }

  private get(name: string) {
    let list = this.bank.get(name);
    if (!list) {
      const [kind, id] = name.split(':');
      const make = kind === 's' ? SFX[id as Exclude<GoreSfx, 'burst'>] : VOICES[id as VoiceKind];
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
    send.gain.value = 0.04 + 0.18 * (1 - near);
    src.connect(lp).connect(gain).connect(pan).connect(this.master);
    gain.connect(send).connect(this.verb);
    src.start();
    return { src, gain };
  }

  /** 잔혹 효과음 (뼈·살·피). minGapMs: 같은 소리가 너무 겹치지 않게 */
  play(kind: GoreSfx, at: THREE.Vector3, vol = 1, rate = 1, minGapMs = 40): void {
    const now = performance.now();
    this.active = this.active.filter((x) => x.end > now);
    const same = this.active.filter((x) => x.kind === kind);
    // 같은 자리에서 같은 소리가 아직 나는 중이면 겹치지 않게 (다른 상처·다른 자리면 따로 남)
    if (now - (this.last.get(kind) ?? -1e9) < minGapMs && same.some((x) => x.at.distanceTo(at) < 3)) return;
    if (same.length >= 4) return; // 한꺼번에 너무 많이 겹치지 않게
    this.master.gain.value = move.goreVolume;
    const names = (SAMPLES[kind] ?? []).filter((n) => this.samples.has(n));
    let buf: AudioBuffer;
    let g: number;
    let range: number;
    let r = rate;
    if (names.length) {
      const nm = names[Math.floor(Math.random() * names.length)];
      buf = this.samples.get(nm)!;
      g = vol * SAMPLE_VOL[nm];
      range = 40;
      r *= rnd(0.92, 1.08);
    } else if (kind === 'burst') {
      this.play('crush', at, vol, rate, 0);
      return;
    } else {
      buf = this.get('s:' + kind);
      g = vol * 0.55;
      range = 32;
      r *= rnd(0.9, 1.1);
    }
    // 실제로 들릴 때만 "방금 냈음"으로 침 (멀어서 안 들리는 소리가 차례를 뺏던 문제)
    if (!this.route(buf, at, g, range, r)) return;
    this.last.set(kind, now);
    this.active.push({ kind, at: at.clone(), end: now + (buf.duration / r) * 1000 });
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
