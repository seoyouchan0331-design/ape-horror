import { move } from '../config/movement';
import type { WeaponKind } from './weapons';

/**
 * 몬스터 4종 (8단계, 기준 그림 reference/monsters_lineup.png · monster_*.png).
 * 종류 = 무기. 판마다 랜덤 [가설]. 이름은 가제 (원작 이름 아님).
 * 수치는 튜닝 패널 "몬스터 종류"·"몬스터 능력".
 */
export interface MonsterInfo {
  name: string;
  /** 털 색 (기본 유인원 색에 섞음) */
  tint: number;
  /** 털 색을 얼마나 바꿀지 (0~1) */
  mix: number;
  /** HUD에 보여 줄 능력 한 줄 */
  hint: string;
  speed(): number;
  size(): number;
}

export const MONSTERS: Record<WeaponKind, MonsterInfo> = {
  cleaver: {
    name: '도살자',
    tint: 0x7a1c1c,
    mix: 0.78,
    hint: '빠름 · 식칼로 팔다리를 잘라 내요',
    speed: () => move.butcherSpeed,
    size: () => move.butcherSize,
  },
  spear: {
    name: '꼬챙이',
    tint: 0x3e2226,
    mix: 0.8,
    hint: '꽂은 채 들어 올리기 · 벽에 대면 박아 고정',
    speed: () => move.skewerSpeed,
    size: () => move.skewerSize,
  },
  hammer: {
    name: '분쇄자',
    tint: 0x26262a,
    mix: 0.92,
    hint: '바닥을 세게 내려찍으면 충격파',
    speed: () => move.crusherSpeed,
    size: () => move.crusherSize,
  },
  claw: {
    name: '집게손',
    tint: 0x55482e,
    mix: 0.8,
    hint: '물고 당기면 뜯어내기 · 오래 물면 으스러짐',
    speed: () => move.pincherSpeed,
    size: () => move.pincherSize,
  },
};
