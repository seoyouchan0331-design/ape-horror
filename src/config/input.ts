/**
 * 입력 관련 튜닝 값.
 * 기획서 3.6 [가설]: 탭 / 더블탭 / 길게 누르기 / 스와이프 구분 기준은 설정값으로 두고 테스트하며 조정한다.
 * 숫자만 바꾸면 되도록 전부 여기에 모아 둔다.
 */
export const touchConfig = {
  /** 이 시간(ms) 안에 떼면 탭 */
  tapMaxMs: 220,
  /** 이 거리(px) 넘게 움직이면 탭이 아니라 드래그 */
  tapMaxMovePx: 14,
  /** 첫 탭 후 이 시간(ms) 안에 다시 탭하면 더블탭 */
  doubleTapWindowMs: 320,
  /** 더블탭 두 번째 탭이 첫 탭에서 이 거리(px) 안이어야 함 */
  doubleTapMaxDistPx: 50,
  /** 움직이지 않고 이 시간(ms) 이상 누르면 길게 누르기 */
  longPressMs: 450,
  /** 떼기 직전 속도가 이 값(px/ms) 이상이면 스와이프 */
  swipeMinSpeed: 0.9,
  /** 스와이프 속도를 계산할 때 쓰는 최근 구간(ms) */
  swipeSampleMs: 80,
  /** 손 위치 커서를 손가락보다 이만큼(px) 위에 표시 (기획서 3.3) */
  cursorOffsetY: 60,
} as const;

/** 게임 동작 이름 */
export type Action =
  | 'moveForward'
  | 'moveBack'
  | 'moveLeft'
  | 'moveRight'
  | 'pushLeft'
  | 'pushRight'
  | 'switchHand'
  | 'interact'
  | 'weapon'
  | 'cycleWeapon'
  | 'toggleView';

/**
 * 키 → 동작 연결표 (리바인딩용, 기획서 3.6).
 * KeyboardEvent.code(물리 키 위치)를 쓰므로 한/영 상태와 상관없이 같은 키로 인식된다.
 */
export const defaultKeyBindings: Record<string, Action> = {
  KeyW: 'moveForward',
  KeyS: 'moveBack',
  KeyA: 'moveLeft',
  KeyD: 'moveRight',
  KeyQ: 'pushLeft',
  KeyE: 'pushRight',
  ShiftLeft: 'switchHand',
  ShiftRight: 'switchHand',
  Space: 'interact',
  KeyR: 'weapon',
  KeyT: 'cycleWeapon',
  KeyV: 'toggleView',
};

/** 화면에 표시할 키 이름 */
export const actionLabels: Record<Action, string> = {
  moveForward: 'W 앞',
  moveBack: 'S 뒤',
  moveLeft: 'A 왼쪽',
  moveRight: 'D 오른쪽',
  pushLeft: 'Q 왼팔',
  pushRight: 'E 오른팔',
  switchHand: 'Shift 손 전환',
  interact: 'Space 상호작용',
  weapon: 'R 무기',
  cycleWeapon: 'T 무기 종류',
  toggleView: 'V 1인칭/3인칭',
};
