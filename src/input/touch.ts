import { touchConfig } from '../config/input';

export type Gesture =
  /** 한 손가락이 화면에 닿는 순간 (누르고 끌기 쥐기용) */
  | { type: 'press'; x: number; y: number }
  | { type: 'tap'; x: number; y: number }
  | { type: 'doubleTap'; x: number; y: number }
  | { type: 'longPressStart'; x: number; y: number }
  | { type: 'longPressEnd'; x: number; y: number; heldMs: number }
  | { type: 'dragStart'; x: number; y: number }
  | { type: 'drag'; x: number; y: number }
  | { type: 'dragEnd'; x: number; y: number }
  | { type: 'swipe'; x: number; y: number; vx: number; vy: number; speed: number }
  | { type: 'twoFingerDrag'; dx: number; dy: number };

export interface ActivePointer {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
  moved: boolean;
  longPressed: boolean;
  samples: { x: number; y: number; t: number }[];
  pointerType: string;
}

/**
 * 터치(포인터) 입력과 제스처 판정.
 * 한 손가락: 탭 / 더블탭 / 길게 누르기 / 드래그 / 스와이프
 * 두 손가락: 카메라 회전용 드래그
 */
export class TouchInput {
  readonly pointers = new Map<number, ActivePointer>();
  private listeners: ((g: Gesture) => void)[] = [];
  private lastTap: { x: number; y: number; t: number } | null = null;
  private twoFingerMid: { x: number; y: number } | null = null;
  private longPressTimer: number | null = null;
  /** 마지막으로 닿은 포인터 종류: 'touch' | 'mouse' | 'pen' */
  lastPointerType = 'touch';

  constructor(private el: HTMLElement) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    // 사파리의 핀치 확대 / 더블탭 확대 / 길게 눌러 메뉴 막기
    for (const type of ['gesturestart', 'gesturechange', 'gestureend', 'contextmenu']) {
      el.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    }
    el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  }

  onGesture(fn: (g: Gesture) => void) {
    this.listeners.push(fn);
  }

  private emit(g: Gesture) {
    for (const fn of this.listeners) fn(g);
  }

  private primary(): ActivePointer | undefined {
    return this.pointers.values().next().value;
  }

  private clearLongPress() {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  private onDown = (e: PointerEvent) => {
    e.preventDefault();
    // 마우스는 왼쪽 버튼만 손가락으로 취급 (오른쪽 버튼은 PC용 시점 회전)
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      this.el.setPointerCapture?.(e.pointerId);
    } catch {
      // 일부 환경(합성 이벤트 등)에서는 캡처가 실패할 수 있음 — 무시해도 동작에는 지장 없음
    }
    const now = performance.now();
    const p: ActivePointer = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      startTime: now,
      moved: false,
      longPressed: false,
      samples: [{ x: e.clientX, y: e.clientY, t: now }],
      pointerType: e.pointerType,
    };
    this.pointers.set(e.pointerId, p);

    if (this.pointers.size === 2) {
      // 두 번째 손가락이 닿으면 한 손가락 제스처는 취소하고 카메라 모드로
      this.clearLongPress();
      this.twoFingerMid = this.midpoint();
    } else if (this.pointers.size === 1) {
      this.lastPointerType = e.pointerType;
      this.emit({ type: 'press', x: p.x, y: p.y });
      this.longPressTimer = window.setTimeout(() => {
        if (!p.moved && this.pointers.size === 1 && this.pointers.has(p.id)) {
          p.longPressed = true;
          this.emit({ type: 'longPressStart', x: p.x, y: p.y });
        }
      }, touchConfig.longPressMs);
    }
  };

  private onMove = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const now = performance.now();
    p.x = e.clientX;
    p.y = e.clientY;
    p.samples.push({ x: p.x, y: p.y, t: now });
    while (p.samples.length > 2 && now - p.samples[0].t > touchConfig.swipeSampleMs) p.samples.shift();

    if (this.pointers.size >= 2) {
      const mid = this.midpoint();
      if (this.twoFingerMid) {
        this.emit({ type: 'twoFingerDrag', dx: mid.x - this.twoFingerMid.x, dy: mid.y - this.twoFingerMid.y });
      }
      this.twoFingerMid = mid;
      return;
    }

    if (!p.moved && Math.hypot(p.x - p.startX, p.y - p.startY) > touchConfig.tapMaxMovePx) {
      p.moved = true;
      this.clearLongPress();
      if (!p.longPressed) this.emit({ type: 'dragStart', x: p.x, y: p.y });
    }
    if (p.moved) this.emit({ type: 'drag', x: p.x, y: p.y });
  };

  private onUp = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    const now = performance.now();

    // 두 손가락 중 하나를 뗀 경우: 남은 손가락은 제스처 없이 끝날 때까지 무시
    if (this.twoFingerMid) {
      if (this.pointers.size < 2) this.twoFingerMid = null;
      for (const rest of this.pointers.values()) rest.moved = true;
      p.moved = true;
      if (this.pointers.size === 0) this.clearLongPress();
      return;
    }
    this.clearLongPress();

    if (p.longPressed) {
      this.emit({ type: 'longPressEnd', x: p.x, y: p.y, heldMs: now - p.startTime });
      return;
    }

    if (p.moved) {
      const first = p.samples[0];
      const dt = Math.max(1, now - first.t);
      const vx = (p.x - first.x) / dt;
      const vy = (p.y - first.y) / dt;
      const speed = Math.hypot(vx, vy);
      if (speed >= touchConfig.swipeMinSpeed) {
        this.emit({ type: 'swipe', x: p.x, y: p.y, vx, vy, speed });
      }
      this.emit({ type: 'dragEnd', x: p.x, y: p.y });
      return;
    }

    if (now - p.startTime <= touchConfig.tapMaxMs) {
      const lt = this.lastTap;
      if (
        lt &&
        now - lt.t <= touchConfig.doubleTapWindowMs &&
        Math.hypot(p.x - lt.x, p.y - lt.y) <= touchConfig.doubleTapMaxDistPx
      ) {
        this.lastTap = null;
        this.emit({ type: 'doubleTap', x: p.x, y: p.y });
      } else {
        this.lastTap = { x: p.x, y: p.y, t: now };
        this.emit({ type: 'tap', x: p.x, y: p.y });
      }
    }
  };

  private midpoint() {
    let x = 0;
    let y = 0;
    for (const p of this.pointers.values()) {
      x += p.x;
      y += p.y;
    }
    const n = Math.max(1, this.pointers.size);
    return { x: x / n, y: y / n };
  }

  /** 현재 첫 번째 손가락 (손 조작용) */
  get primaryPointer() {
    return this.primary();
  }
}
