/**
 * 이동 물리 튜닝 값 (기획서 4장, 3.1).
 * 모든 값은 게임 화면의 "⚙ 튜닝" 패널에서 실시간으로 바꿀 수 있고, 바꾼 값은 브라우저에 저장된다.
 * 여기 적힌 def 값은 "기본값으로" 눌렀을 때 돌아가는 값이다.
 */
export interface ParamDef {
  label: string;
  group: string;
  min: number;
  max: number;
  step: number;
  def: number;
}

const defs = {
  // ---- 기본 ----
  gravity: { label: '중력 (m/s²)', group: '기본', min: 5, max: 30, step: 0.5, def: 14 },
  groundDrag: { label: '땅 마찰 (클수록 빨리 멈춤)', group: '기본', min: 0, max: 12, step: 0.1, def: 1.2 },
  airDrag: { label: '공중 저항', group: '기본', min: 0, max: 3, step: 0.05, def: 0.1 },
  turnSpeed: { label: '몸 회전 속도', group: '기본', min: 1, max: 30, step: 0.5, def: 12 },

  // ---- 팔 밀기 ----
  pushImpulse: { label: '한 번 밀 때 추진력 (m/s)', group: '팔 밀기', min: 0.5, max: 10, step: 0.1, def: 3.2 },
  maxGroundSpeed: { label: '밀기 최고 속도 (m/s, 리듬 켜면 배율이 곱해짐)', group: '팔 밀기', min: 2, max: 25, step: 0.25, def: 11 },
  armLength: { label: '팔 길이 (땅 짚은 손이 떨어지는 거리, m)', group: '팔 밀기', min: 0.6, max: 2, step: 0.05, def: 1.15 },
  handReach: { label: '손 짚는 위치 (몸 앞쪽 거리, m)', group: '팔 밀기', min: 0, max: 1.2, step: 0.05, def: 0.45 },

  // ---- 리듬 달리기 ----
  rhythmEnabled: { label: '리듬 달리기 (0=끔: 누를 때마다 똑같이 나감 / 1=켬)', group: '리듬', min: 0, max: 1, step: 1, def: 0 },
  rhythmMinMs: { label: '박자 최소 간격 (이보다 빠르면 헛손질, ms)', group: '리듬', min: 50, max: 400, step: 10, def: 110 },
  rhythmMaxMs: { label: '박자 최대 간격 (이보다 느리면 리듬 끊김, ms)', group: '리듬', min: 300, max: 1500, step: 20, def: 650 },
  rhythmTolerance: { label: '박자 허용 오차 (0.25 = ±25%)', group: '리듬', min: 0.05, max: 0.8, step: 0.01, def: 0.3 },
  rhythmMultStep: { label: '박자 1회당 배율 증가', group: '리듬', min: 0, max: 0.5, step: 0.01, def: 0.12 },
  rhythmMaxCombo: { label: '최대 연속 박자 수', group: '리듬', min: 1, max: 20, step: 1, def: 8 },
  staggerMs: { label: '비틀거림 시간 (ms)', group: '리듬', min: 0, max: 1500, step: 20, def: 450 },
  staggerPushScale: { label: '비틀거릴 때 추진력 배율', group: '리듬', min: 0, max: 1, step: 0.05, def: 0.3 },
  staggerMinCombo: { label: '이 박자 수 이상일 때만 비틀거림', group: '리듬', min: 0, max: 10, step: 1, def: 2 },

  // ---- 점프 ----
  jumpMinChargeMs: { label: 'Q+E 이 시간 이상 같이 누르면 점프 모으기 (ms)', group: '점프', min: 50, max: 500, step: 10, def: 140 },
  jumpMaxChargeMs: { label: '최대 모으기 시간 (ms)', group: '점프', min: 200, max: 2500, step: 50, def: 900 },
  jumpUpMin: { label: '최소 점프 높이 속도 (m/s)', group: '점프', min: 0, max: 15, step: 0.25, def: 4 },
  jumpUpMax: { label: '최대 점프 높이 속도 (m/s)', group: '점프', min: 0, max: 20, step: 0.25, def: 7.5 },
  jumpForwardMin: { label: '최소 점프 앞 속도 (m/s)', group: '점프', min: 0, max: 15, step: 0.25, def: 2 },
  jumpForwardMax: { label: '최대 점프 앞 속도 (m/s)', group: '점프', min: 0, max: 25, step: 0.25, def: 9 },

  // ---- 벽 타기 ----
  wallReach: { label: '벽을 짚을 수 있는 거리 (m)', group: '벽 타기', min: 0.2, max: 2, step: 0.05, def: 0.8 },
  climbImpulse: { label: '벽 한 번 밀 때 올라가는 속도 (m/s)', group: '벽 타기', min: 0, max: 10, step: 0.1, def: 3.6 },
  wallHangGravity: { label: '벽 짚고 있을 때 중력 배율', group: '벽 타기', min: 0, max: 1, step: 0.05, def: 0.25 },
  ledgeBoostUp: { label: '벽 끝 넘어갈 때 최소 위로 속도 (m/s)', group: '벽 타기', min: 0, max: 10, step: 0.1, def: 3 },
  ledgeBoostForward: { label: '벽 끝 넘어갈 때 앞으로 (m/s)', group: '벽 타기', min: 0, max: 10, step: 0.1, def: 2.5 },
  wallJumpAway: { label: '벽 점프: 벽에서 밀려나는 속도 (m/s)', group: '벽 타기', min: 0, max: 12, step: 0.25, def: 4.5 },

  // ---- 카메라 / 손맛 ----
  cameraDistance: { label: '카메라 거리 (m)', group: '카메라·손맛', min: 1.5, max: 8, step: 0.1, def: 3.4 },
  cameraHeight: { label: '카메라 높이 (m)', group: '카메라·손맛', min: 0, max: 3, step: 0.05, def: 1.1 },
  cameraShoulder: { label: '어깨 옆 거리 (m)', group: '카메라·손맛', min: -1.5, max: 1.5, step: 0.05, def: 0.55 },
  cameraTouchSpeed: { label: '시점 드래그 감도', group: '카메라·손맛', min: 0.001, max: 0.02, step: 0.0005, def: 0.006 },
  cameraKeySpeed: { label: '화살표 키 회전 속도 (PC용)', group: '카메라·손맛', min: 0.5, max: 5, step: 0.1, def: 2.2 },
  speedFovBoost: { label: '빠를 때 시야 넓어짐 (도, 속도감)', group: '카메라·손맛', min: 0, max: 40, step: 1, def: 18 },
  speedFovAt: { label: '시야가 최대로 넓어지는 속도 (m/s)', group: '카메라·손맛', min: 3, max: 30, step: 0.5, def: 13 },
  shakeOnBeat: { label: '박자 맞을 때 화면 흔들림', group: '카메라·손맛', min: 0, max: 0.3, step: 0.005, def: 0.05 },
  thumpVolume: { label: '"턱" 소리 크기', group: '카메라·손맛', min: 0, max: 1, step: 0.05, def: 0.6 },
} satisfies Record<string, ParamDef>;

export type MoveKey = keyof typeof defs;
export const moveDefs: Record<MoveKey, ParamDef> = defs;

// v2: 속도 기본값을 크게 바꿨으므로 이전에 저장된 값은 버림
const STORAGE_KEY = 'ape-horror.movement.v2';

function defaults(): Record<MoveKey, number> {
  const out = {} as Record<MoveKey, number>;
  for (const k of Object.keys(defs) as MoveKey[]) out[k] = defs[k].def;
  return out;
}

/** 현재 이동 값. 게임 코드는 move.pushImpulse 처럼 읽는다. */
export const move: Record<MoveKey, number> = defaults();

try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Record<MoveKey, number>>;
  for (const k of Object.keys(defs) as MoveKey[]) {
    if (typeof saved[k] === 'number' && Number.isFinite(saved[k])) move[k] = saved[k]!;
  }
} catch {
  // 저장된 값이 깨졌으면 기본값 사용
}

/** 기본값과 다른 값만 저장 → 나중에 기본값을 바꾸면 손대지 않은 값은 새 기본값을 따름 */
export function saveMove() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(changedMove()));
}

export function resetMove() {
  Object.assign(move, defaults());
  localStorage.removeItem(STORAGE_KEY);
}

/** 기본값과 다른 값만 모아서 돌려준다 (설정 복사용) */
export function changedMove(): Partial<Record<MoveKey, number>> {
  const out: Partial<Record<MoveKey, number>> = {};
  for (const k of Object.keys(defs) as MoveKey[]) if (move[k] !== defs[k].def) out[k] = move[k];
  return out;
}
