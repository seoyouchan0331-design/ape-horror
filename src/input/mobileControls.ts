import type { KeyboardInput } from './keyboard';
import type { Action } from '../config/input';

/**
 * 폰 조작 (사용자 요청 "모바일 폰으로도 조작 가능한 버전"): 키보드 없이 화면 버튼으로.
 * - 왼쪽 아래 큰 버튼 = 왼팔(Q), 오른쪽 아래 큰 버튼 = 오른팔(E). 번갈아 누르면 달림, 둘 다 꾹 → 떼면 점프.
 * - 팔 버튼을 누른 채 손가락을 옆으로 밀면 시점이 돎 (엄지 하나로 밀면서 방향 바꾸기).
 * - 작은 버튼: 무기(R) · 무기 종류(T) · 손 바꾸기(Shift) · 쓰기(Space, 철문 레버).
 * - 나머지 화면은 그대로 손 조작 (누르고 끌기 / 두 손가락 = 시점).
 * 버튼은 동작(가짜 키 입력)을 보냄 → 게임 쪽은 키보드와 똑같이 처리 (키 설정을 바꿔도 그대로 됨).
 */

const KEY = 'ape-horror.mobile';

/** 폰 모드인지: 주소에 ?mobile(또는 ?m)이 있으면 켜고 기억, 아니면 기억해 둔 값 */
export function mobileWanted() {
  const q = new URLSearchParams(location.search);
  if (q.has('mobile') || q.has('m')) localStorage.setItem(KEY, '1');
  if (q.has('pc')) localStorage.setItem(KEY, '0');
  return localStorage.getItem(KEY) === '1';
}

export function setMobileWanted(on: boolean) {
  localStorage.setItem(KEY, on ? '1' : '0');
}

/** 터치 화면 기기인지 (폰 모드 추천용) */
export function looksLikePhone() {
  return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
}

export class MobileControls {
  readonly root: HTMLDivElement;
  /** 팔 버튼을 누른 채 밀면 시점 회전 (px 단위 이동량을 넘겨 줌) */
  onLook: (dx: number, dy: number) => void = () => {};

  constructor(
    parent: HTMLElement,
    private keys: KeyboardInput,
  ) {
    document.body.classList.add('mobile');
    this.root = document.createElement('div');
    this.root.id = 'mobile-ctl';
    this.root.innerHTML = `
      <button class="arm left" data-act="pushLeft"><span>왼팔</span></button>
      <button class="arm right" data-act="pushRight"><span>오른팔</span></button>
      <div class="small">
        <button data-act="weapon">🔪<small>무기</small></button>
        <button data-act="cycleWeapon">🔁<small>종류</small></button>
        <button data-act="switchHand">✋<small>손</small></button>
        <button data-act="interact">🚪<small>쓰기</small></button>
      </div>
      <div id="rotate-hint"><div>📱↻<br/>폰을 가로로 돌려 주세요</div></div>
    `;
    parent.appendChild(this.root);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('button[data-act]')) this.bind(b, b.dataset.act as Action, b.classList.contains('arm'));
  }

  private bind(b: HTMLButtonElement, code: Action, look: boolean) {
    let id: number | null = null;
    let lx = 0;
    let ly = 0;
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      b.classList.remove('down');
      this.keys.virtual(code, false);
    };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (id !== null) return;
      id = e.pointerId;
      lx = e.clientX;
      ly = e.clientY;
      try {
        b.setPointerCapture(e.pointerId);
      } catch {
        /* 가짜 포인터 등 */
      }
      b.classList.add('down');
      this.keys.virtual(code, true);
      navigator.vibrate?.(8);
    });
    b.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id || !look) return;
      this.onLook(e.clientX - lx, e.clientY - ly);
      lx = e.clientX;
      ly = e.clientY;
    });
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** 시작 버튼을 누를 때: 전체 화면 + 가로 고정 (되는 기기만) */
  static async goFullscreen() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
      await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
    } catch {
      /* 아이폰 등은 안 됨 → 그냥 진행 */
    }
  }
}
