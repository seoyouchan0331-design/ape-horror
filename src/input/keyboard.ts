import { type Action, defaultKeyBindings } from '../config/input';

export interface KeyEventInfo {
  code: string;
  action: Action | null;
  down: boolean;
  time: number;
}

/**
 * 키보드 입력. 현재 눌린 키(code)와 동작(action)을 추적한다.
 * 게임 로직은 isDown('pushLeft')처럼 동작 이름으로만 묻는다 → 나중에 키를 바꿔도 로직은 그대로.
 */
export class KeyboardInput {
  readonly held = new Set<string>();
  bindings: Record<string, Action>;
  private listeners: ((e: KeyEventInfo) => void)[] = [];

  constructor(bindings: Record<string, Action> = defaultKeyBindings) {
    this.bindings = { ...bindings };
    window.addEventListener('keydown', this.onDown, { passive: false });
    window.addEventListener('keyup', this.onUp, { passive: false });
    // 창 포커스를 잃으면 keyup이 안 올 수 있으므로 전부 뗀 것으로 처리
    window.addEventListener('blur', this.releaseAll);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
  }

  onEvent(fn: (e: KeyEventInfo) => void) {
    this.listeners.push(fn);
  }

  isDown(action: Action): boolean {
    if (this.virtualHeld.has(action)) return true;
    for (const code of this.held) if (this.bindings[code] === action) return true;
    return false;
  }

  private emit(e: KeyEventInfo) {
    for (const fn of this.listeners) fn(e);
  }

  private onDown = (e: KeyboardEvent) => {
    const action = this.bindings[e.code] ?? null;
    // 게임에 쓰는 키는 브라우저 기본 동작(스페이스 스크롤 등)을 막는다
    if (action) e.preventDefault();
    if (e.repeat || this.held.has(e.code)) return;
    this.held.add(e.code);
    this.emit({ code: e.code, action, down: true, time: performance.now() });
  };

  private onUp = (e: KeyboardEvent) => {
    const action = this.bindings[e.code] ?? null;
    if (action) e.preventDefault();
    if (!this.held.delete(e.code)) return;
    this.emit({ code: e.code, action, down: false, time: performance.now() });
  };

  /** 화면 버튼(폰 조작)이 누르는 동작: 키 설정과 상관없이 그 동작으로 처리 */
  private virtualHeld = new Set<Action>();
  virtual(action: Action, down: boolean) {
    if (down) {
      if (this.virtualHeld.has(action)) return;
      this.virtualHeld.add(action);
    } else if (!this.virtualHeld.delete(action)) return;
    this.emit({ code: 'Virtual:' + action, action, down, time: performance.now() });
  }

  private releaseAll = () => {
    for (const code of [...this.held]) {
      this.held.delete(code);
      this.emit({ code, action: this.bindings[code] ?? null, down: false, time: performance.now() });
    }
  };
}
