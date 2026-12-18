/**
 * Rapier 충돌 그룹. 32비트 = 위 16비트(나는 누구) + 아래 16비트(누구와 부딪히나).
 * - 플레이어 몸과 자기 손은 서로 부딪히지 않는다.
 * - 광선 검사(바닥 확인, 카메라, 터치 조준)는 손을 무시한다.
 */
const PLAYER = 0x0001;
const HAND = 0x0002;

const groups = (membership: number, filter: number) => ((membership << 16) | filter) >>> 0;

export const PLAYER_GROUPS = groups(PLAYER, 0xffff & ~HAND);
export const HAND_GROUPS = groups(HAND, 0xffff & ~(PLAYER | HAND));
/** 광선 검사용: 손에는 맞지 않음 */
export const QUERY_NO_HANDS = groups(0xffff, 0xffff & ~HAND);
/** 쥐러 가는 중인 손: 아무것과도 부딪히지 않음 (물건을 밀어내지 않게). 질량은 유지됨 */
export const HAND_GHOST_GROUPS = groups(HAND, 0);
