import { defaultKeyBindings, type Action } from '../config/input';
import type { KeyboardInput } from '../input/keyboard';

/**
 * 키 설정 바꾸기 화면 (기획서 3.6 "리바인딩", 사용자 요청 "키 설정 바꾸기 화면").
 * - 동작마다 [키] 버튼 → 누르고 나서 원하는 키를 누르면 바뀜 (Esc = 취소). 이미 다른 동작에 쓰던 키면 그쪽에서 빠짐.
 * - 동작 하나에 키 1개. 브라우저에 저장 (다음에 와도 그대로). "처음대로" 버튼.
 */

const KEY = 'ape-horror.keys.v1';

/** 바꿀 수 있는 동작 (화면에 보이는 순서) */
const ACTIONS: { a: Action; label: string }[] = [
  { a: 'pushLeft', label: '왼팔로 밀기 (달리기)' },
  { a: 'pushRight', label: '오른팔로 밀기 (달리기)' },
  { a: 'interact', label: '쓰기 (철문 레버)' },
  { a: 'weapon', label: '무기 꺼내기/넣기' },
  { a: 'cycleWeapon', label: '무기 종류 바꾸기 (연습장)' },
  { a: 'switchHand', label: '조작할 손 바꾸기' },
  { a: 'toggleView', label: '1인칭 / 3인칭' },
];

/** 저장해 둔 키 설정 (없으면 기본) */
export function loadKeyBindings(): Record<string, Action> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Record<string, Action>;
      // 새로 생긴 동작이 저장본에 없으면 기본 키를 넣어 줌 (그 키가 비어 있을 때만)
      const out = { ...saved };
      const have = new Set(Object.values(out));
      for (const [code, a] of Object.entries(defaultKeyBindings)) if (!have.has(a) && !(code in out)) out[code] = a;
      return out;
    }
  } catch {
    /* 깨진 저장본 → 기본 */
  }
  return { ...defaultKeyBindings };
}

/** 키 코드 → 보기 좋은 이름 */
export function codeName(code: string) {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return '숫자판 ' + code.slice(6);
  const map: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: '왼 Shift',
    ShiftRight: '오른 Shift',
    ControlLeft: '왼 Ctrl',
    ControlRight: '오른 Ctrl',
    AltLeft: '왼 Alt',
    AltRight: '오른 Alt',
    Tab: 'Tab',
    CapsLock: 'Caps Lock',
    Enter: 'Enter',
    Backspace: '←Back',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
  };
  return map[code] ?? code;
}

/** 그 동작에 지금 연결된 키 이름 (없으면 "없음") */
export function keyName(kb: KeyboardInput, a: Action) {
  const codes = Object.entries(kb.bindings)
    .filter(([, x]) => x === a)
    .map(([c]) => c);
  return codes.length ? codes.map(codeName).join('/') : '없음';
}

export function createKeyPanel(parent: HTMLElement, kb: KeyboardInput, onChange: () => void) {
  const el = document.createElement('div');
  el.id = 'keys';
  el.hidden = true;
  parent.appendChild(el);
  let waiting: Action | null = null;

  const save = () => {
    localStorage.setItem(KEY, JSON.stringify(kb.bindings));
    onChange();
  };

  const render = () => {
    el.innerHTML = `
      <div class="keys-head"><b>⌨ 키 설정</b><button class="close">닫기</button></div>
      <p class="keys-tip">바꿀 동작의 키 버튼을 누른 다음, 원하는 키를 누르세요. (Esc = 취소)</p>
      ${ACTIONS.map(
        ({ a, label }) => `<div class="keys-row"><span>${label}</span><button data-a="${a}" class="${waiting === a ? 'wait' : ''}">${waiting === a ? '키를 누르세요…' : keyName(kb, a)}</button></div>`,
      ).join('')}
      <p class="keys-tip">시점 돌리기: 화살표 키 / 마우스 오른쪽 드래그 (고정)</p>
      <div class="keys-foot"><button class="reset">처음대로</button></div>
    `;
    el.querySelector<HTMLButtonElement>('.close')!.onclick = () => panel.hide();
    el.querySelector<HTMLButtonElement>('.reset')!.onclick = () => {
      kb.bindings = { ...defaultKeyBindings };
      waiting = null;
      save();
      render();
    };
    for (const b of el.querySelectorAll<HTMLButtonElement>('button[data-a]'))
      b.onclick = () => {
        waiting = b.dataset.a as Action;
        render();
      };
  };

  // 기다리는 중이면 키를 가로챔 (게임에 안 넘어가게, 다른 창 키 처리보다 먼저)
  window.addEventListener(
    'keydown',
    (e) => {
      if (!waiting) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        waiting = null;
        render();
        return;
      }
      if (e.code.startsWith('Arrow')) return; // 화살표는 시점용 (고정)
      const a = waiting;
      // 이 동작의 원래 키와, 이 키가 하던 다른 동작을 뺌
      for (const [c, x] of Object.entries(kb.bindings)) if (x === a || c === e.code) delete kb.bindings[c];
      kb.bindings[e.code] = a;
      waiting = null;
      save();
      render();
    },
    { capture: true },
  );
  // 키 입력이 버튼 눌림으로 새지 않게 (Space·Enter가 포커스된 버튼을 누르는 것 방지)
  el.addEventListener('keydown', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => e.stopPropagation());

  const panel = {
    el,
    show() {
      waiting = null;
      render();
      el.hidden = false;
    },
    hide() {
      waiting = null;
      el.hidden = true;
      (document.activeElement as HTMLElement | null)?.blur?.();
    },
    toggle() {
      if (el.hidden) this.show();
      else this.hide();
    },
  };
  return panel;
}
