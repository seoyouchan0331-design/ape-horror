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

  // ---- 손 (터치 조작, 2단계) ----
  armReach: { label: '터치로 손을 뻗을 수 있는 거리 (m)', group: '손 (터치)', min: 0.6, max: 4, step: 0.05, def: 2 },
  grabAssistPx: { label: '조준 보조: 조준점에서 이 거리(px) 안의 물건을 쥠', group: '손 (터치)', min: 0, max: 250, step: 5, def: 100 },
  grabAssistMoveBoost: { label: '조준 보조: 최고 속도로 달릴 때 반경 추가 배율 (1 = 2배)', group: '손 (터치)', min: 0, max: 3, step: 0.1, def: 1 },
  autoHandMs: { label: '손 자동 선택: Q/E 누른 뒤 이 시간(ms) 안에 터치하면 반대 손이 쥠', group: '손 (터치)', min: 0, max: 3000, step: 50, def: 900 },
  handStiffness: { label: '손이 목표를 따라가는 빠르기', group: '손 (터치)', min: 3, max: 60, step: 0.5, def: 26 },
  handMaxForce: { label: '손 최대 힘 (N) — 무거운 물건은 처짐', group: '손 (터치)', min: 50, max: 3000, step: 25, def: 900 },
  handMaxSpeed: { label: '손 최대 속도 (m/s)', group: '손 (터치)', min: 1, max: 30, step: 0.5, def: 15 },
  handMass: { label: '손 무게 (kg)', group: '손 (터치)', min: 0.5, max: 10, step: 0.1, def: 2 },
  grabSnapDist: { label: '쥘 때 손이 이 거리 안에 오면 잡힘 (m)', group: '손 (터치)', min: 0.05, max: 0.6, step: 0.01, def: 0.22 },
  grabTimeoutMs: { label: '쥐러 가다가 포기하는 시간 (ms)', group: '손 (터치)', min: 200, max: 3000, step: 50, def: 1200 },
  throwPower: { label: '던지기 세기 (스와이프 속도 → m/s)', group: '손 (터치)', min: 0, max: 30, step: 0.5, def: 8 },
  throwMaxSpeed: { label: '던지기 최대 속도 (m/s)', group: '손 (터치)', min: 2, max: 50, step: 1, def: 24 },
  squeezeTimeMs: { label: '쥐어짜기 압력이 최대가 되는 시간 (ms)', group: '손 (터치)', min: 200, max: 5000, step: 100, def: 1500 },
  holdPushScale: { label: '한 손에 물건 들고 밀 때 추진력 배율', group: '손 (터치)', min: 0, max: 1, step: 0.05, def: 0.6 },
  hangPullForce: { label: '매달려서 몸 끌어올리는 힘 (N)', group: '손 (터치)', min: 0, max: 4000, step: 50, def: 1300 },
  hangPullSpeed: { label: '매달려서 몸 끌어올리는 최대 속도 (m/s)', group: '손 (터치)', min: 0.5, max: 10, step: 0.25, def: 3.5 },
  playerMass: { label: '몸무게 (kg)', group: '손 (터치)', min: 5, max: 150, step: 1, def: 40 },

  // ---- 인형 (3단계, 기획서 6장) ----
  aiCount: { label: 'AI 수 (다음 판부터)', group: '술래 (AI 판)', min: 1, max: 9, step: 1, def: 4 },
  hideSeconds: { label: '숨는 시간 (초) — 이 동안 몬스터는 못 움직임', group: '술래 (AI 판)', min: 3, max: 30, step: 1, def: 12 },
  roundSeconds: { label: '사냥 시간 (초)', group: '술래 (AI 판)', min: 30, max: 300, step: 5, def: 120 },
  escapeKeys: { label: '탈출 모드: 출구를 여는 열쇠 수', group: '탈출 모드', min: 1, max: 6, step: 1, def: 3 },
  escapeKeyNoise: { label: '탈출 모드: 열쇠 주울 때 몬스터가 듣는 거리 (m)', group: '탈출 모드', min: 0, max: 100, step: 5, def: 35 },
  escapeKeyDist: { label: '탈출 모드: 열쇠·출구가 생존자 시작점에서 최소 이만큼 (m)', group: '탈출 모드', min: 5, max: 80, step: 5, def: 25 },
  pingIntervalSec: { label: '소나 핑 간격 (초)', group: '술래 (AI 판)', min: 10, max: 90, step: 1, def: 45 },
  pingShowSec: { label: '소나 핑 표시 시간 (초)', group: '술래 (AI 판)', min: 0.5, max: 6, step: 0.5, def: 2.5 },
  pingToAll: { label: '소나 핑을 누가 보나 (0 = 몬스터만, 1 = 모두)', group: '술래 (AI 판)', min: 0, max: 1, step: 1, def: 0 },
  getUpMs: { label: '놓아준 뒤 다시 일어나기까지 (ms)', group: '술래 (AI 판)', min: 500, max: 10000, step: 100, def: 3000 },
  legLostScale: { label: '다리 하나 잃을 때 미는 힘 배율', group: '술래 (AI 판)', min: 0.2, max: 1, step: 0.05, def: 0.7 },
  resultSeconds: { label: '결과 화면 시간 (초)', group: '술래 (AI 판)', min: 2, max: 20, step: 1, def: 8 },
  monsterSize: { label: '몬스터 몸 크기 (생존자 대비 — 몸·팔 길이·충돌 모두)', group: '술래 (AI 판)', min: 1, max: 3, step: 0.1, def: 1.5 },
  aiSurvivorPushMs: { label: 'AI 생존자 팔 미는 간격 (ms, 작을수록 빠름)', group: '술래 (AI 판)', min: 120, max: 600, step: 10, def: 250 },
  aiMonsterPushMs: { label: 'AI 몬스터 팔 미는 간격 (ms, 작을수록 빠름)', group: '술래 (AI 판)', min: 120, max: 600, step: 10, def: 190 },
  aiSightRange: { label: 'AI가 보는 거리 (m)', group: '술래 (AI 판)', min: 4, max: 80, step: 1, def: 40 },
  aiHearRange: { label: 'AI 몬스터가 달리는 생존자 발소리를 듣는 거리 (m, 벽 너머로도)', group: '술래 (AI 판)', min: 0, max: 60, step: 1, def: 18 },
  aiMonsterChaseMs: { label: 'AI 몬스터: 쫓거나 핑·소리 난 곳으로 갈 때 팔 미는 간격 (ms, 작을수록 빠름)', group: '술래 (AI 판)', min: 100, max: 600, step: 10, def: 140 },
  aiSearchSec: { label: 'AI 몬스터: 놓친 곳에 도착하면 주변을 뒤지는 시간 (초)', group: '술래 (AI 판)', min: 0, max: 30, step: 1, def: 8 },
  aiSurvivorHear: { label: 'AI 생존자: 몬스터 발소리가 이 거리(m) 안에서 다가오면 자리를 옮김', group: '술래 (AI 판)', min: 0, max: 60, step: 1, def: 22 },
  aiHideRestSec: { label: 'AI 생존자: 숨은 자리에서 쉬는 시간 (초, 지나면 자리를 옮김)', group: '술래 (AI 판)', min: 1, max: 60, step: 1, def: 10 },
  aiFleeRange: { label: 'AI 생존자가 도망치기 시작하는 거리 (m)', group: '술래 (AI 판)', min: 2, max: 40, step: 1, def: 14 },
  monsterGrabReach: { label: '내가 몬스터: 생존자 몸이 어깨에서 이 거리(m) 안이면 누르자마자 바로 잡힘', group: '술래 (AI 판)', min: 1, max: 5, step: 0.1, def: 2.8 },
  monsterTouchCatch: { label: '내가 몬스터: 손이 생존자 몸에 이 거리(m) 안으로 닿기만 해도 바로 잡음 (달리며 짚는 손 포함, 0 = 끔)', group: '술래 (AI 판)', min: 0, max: 1, step: 0.05, def: 0.45 },
  monsterPower: { label: '몬스터(나·AI): 미는 힘·최고 속도 배율 (기획서 7장: 몬스터가 보폭이 큼)', group: '술래 (AI 판)', min: 0.5, max: 2.5, step: 0.05, def: 1.4 },
  monsterJumpScale: { label: '몬스터: 점프 높이·벽 오르기 배율', group: '술래 (AI 판)', min: 0.5, max: 2.5, step: 0.05, def: 1.3 },
  monsterHoldSlow: { label: '몬스터: 생존자를 들면 느려지나 (0 = 안 느려짐, 1 = 느려짐)', group: '술래 (AI 판)', min: 0, max: 1, step: 1, def: 0 },
  monsterStrength: { label: '몬스터: 손 힘·쥐어짜기 배율', group: '술래 (AI 판)', min: 0.5, max: 5, step: 0.1, def: 2 },
  monsterThrowScale: { label: '몬스터: 던지기 세기·최대 속도 배율', group: '술래 (AI 판)', min: 0.5, max: 3, step: 0.1, def: 1.5 },
  monsterTearScale: { label: '몬스터: 생존자 관절 분리 한계 배율 (작을수록 쉽게 뜯김)', group: '술래 (AI 판)', min: 0.1, max: 1.5, step: 0.05, def: 0.5 },
  monsterStrongHitScale: { label: '몬스터: 무기 한방 기준 속도 배율 (작을수록 쉽게 한방)', group: '술래 (AI 판)', min: 0.3, max: 1.5, step: 0.05, def: 0.7 },
  monsterMassScale: { label: '몬스터: 몸무게 배율 (부딪치면 생존자만 튕겨 나감)', group: '술래 (AI 판)', min: 1, max: 10, step: 0.5, def: 3 },
  monsterWallGrab: { label: '몬스터: 화면 눌러 벽·철봉 잡기 (0 = 안 잡음, 1 = 잡음). 벽 타기는 Q/E로', group: '술래 (AI 판)', min: 0, max: 1, step: 1, def: 0 },
  survivorWallGrab: { label: '생존자: 화면 눌러 벽·철봉 잡기 (0 = 안 잡음, 1 = 잡음, 술래 판에서만. 연습장은 항상 잡음)', group: '술래 (AI 판)', min: 0, max: 1, step: 1, def: 0 },
  monsterGrabAssist: { label: '내가 몬스터: 생존자를 쥘 때 조준 보조 반경 배율', group: '술래 (AI 판)', min: 1, max: 4, step: 0.1, def: 2 },
  aiCatchRange: { label: 'AI 몬스터가 잡는 거리 (m)', group: '술래 (AI 판)', min: 0.8, max: 3, step: 0.1, def: 1.3 },
  aiStepMs: { label: 'AI 몬스터: 처형 중 무기 공격 사이 간격 (ms)', group: '술래 (AI 판)', min: 100, max: 3000, step: 50, def: 420 },
  aiHunchSec: { label: 'AI 몬스터 "감": 이 시간(초) 동안 단서가 없으면 가장 가까운 생존자 근처로 찾아감 (0 = 끔)', group: '술래 (AI 판)', min: 0, max: 60, step: 1, def: 6 },
  aiHunchFuzz: { label: 'AI 몬스터 "감"이 어긋나는 거리 (m, 클수록 부정확)', group: '술래 (AI 판)', min: 0, max: 20, step: 0.5, def: 4 },
  aiStrikeExtra: { label: 'AI 몬스터: 잡는 거리보다 이만큼(m) 더 먼 생존자도 무기로 쳐서 쓰러뜨림', group: '술래 (AI 판)', min: 0, max: 3, step: 0.1, def: 1.0 },
  aiKillDelayMs: { label: 'AI 몬스터가 잡고 첫 무기 공격까지 (ms)', group: '술래 (AI 판)', min: 100, max: 6000, step: 50, def: 350 },
  netSendHz: { label: '내 위치를 1초에 몇 번 보낼지', group: '멀티', min: 5, max: 60, step: 1, def: 20 },
  remoteSmooth: { label: '다른 사람 움직임을 따라가는 빠르기 (클수록 즉각, 작을수록 부드러움)', group: '멀티', min: 2, max: 40, step: 1, def: 14 },
  voiceNear: { label: '음성: 이 거리(m) 안에서는 최대 음량', group: '멀티', min: 0, max: 20, step: 0.5, def: 3 },
  voiceFar: { label: '음성: 이 거리(m) 밖에서는 안 들림', group: '멀티', min: 2, max: 80, step: 1, def: 22 },
  dummyMass: { label: '인형 전체 무게 (kg) — 리셋하면 적용', group: '인형', min: 5, max: 150, step: 1, def: 35 },
  jointBreakHead: { label: '목 관절 분리 한계 (N)', group: '인형', min: 50, max: 3000, step: 25, def: 550 },
  jointBreakArm: { label: '어깨 관절 분리 한계 (N)', group: '인형', min: 50, max: 3000, step: 25, def: 550 },
  jointBreakLeg: { label: '엉덩이 관절 분리 한계 (N)', group: '인형', min: 50, max: 3000, step: 25, def: 600 },
  jointBreakHoldMs: { label: '한계를 이 시간(ms) 넘게 버티면 분리', group: '인형', min: 0, max: 2000, step: 25, def: 250 },
  jointBreakStretch: { label: '관절이 이만큼(m) 벌어지면 즉시 분리 (세게 휘두를 때)', group: '인형', min: 0.05, max: 1.5, step: 0.05, def: 0.35 },
  hpHead: { label: '머리 내구도', group: '인형', min: 1, max: 500, step: 1, def: 60 },
  hpTorso: { label: '몸통 내구도', group: '인형', min: 1, max: 500, step: 1, def: 120 },
  hpLimb: { label: '팔·다리 내구도', group: '인형', min: 1, max: 500, step: 1, def: 80 },
  impactMinSpeed: { label: '충격: 속도가 이만큼(m/s) 넘게 확 바뀌어야 피해 (넘어지는 정도는 무시)', group: '인형', min: 0, max: 30, step: 0.5, def: 7 },
  impactDamage: { label: '충격 피해 (넘은 속도 1m/s 당 내구도)', group: '인형', min: 0, max: 40, step: 0.5, def: 7 },
  squeezeDamage: { label: '쥐어짜기 피해 (최대 압력일 때 초당)', group: '인형', min: 0, max: 300, step: 5, def: 45 },
  dummyGraceMs: { label: '리셋 직후 이 시간(ms) 동안은 충격 피해 없음 (쓰러지는 동안)', group: '인형', min: 0, max: 5000, step: 100, def: 1500 },

  // ---- 무기 (4단계, 기획서 3.5·6.4) ----
  weaponHandStiffness: { label: '무기 든 손이 목표를 따라가는 빠르기', group: '무기', min: 3, max: 120, step: 1, def: 45 },
  weaponHandMaxSpeed: { label: '무기 든 손 최대 속도 (m/s)', group: '무기', min: 1, max: 60, step: 1, def: 28 },
  weaponHandMaxForce: { label: '무기 든 손 최대 힘 (N)', group: '무기', min: 100, max: 6000, step: 50, def: 2500 },
  hitCooldownMs: { label: '같은 부위를 다시 때릴 수 있기까지 (ms)', group: '무기', min: 0, max: 2000, step: 50, def: 300 },
  weaponDragGain: { label: '직접 조종: 손가락 1px당 무기가 움직이는 거리 (m)', group: '무기', min: 0.001, max: 0.03, step: 0.0005, def: 0.006 },
  weaponRange: { label: '직접 조종: 어깨에서 무기 머리가 갈 수 있는 위아래·좌우 범위 (m)', group: '무기', min: 0.5, max: 3, step: 0.05, def: 1.7 },
  weaponRestDepth: { label: '직접 조종: 앞에 아무것도 없을 때 무기 머리의 앞쪽 거리 (m)', group: '무기', min: 0.3, max: 3, step: 0.05, def: 0.9 },
  weaponDepthSpeed: { label: '직접 조종: 인형 쪽으로 자동으로 뻗는 빠르기 (m/s)', group: '무기', min: 1, max: 30, step: 0.5, def: 8 },
  weaponLockRange: { label: '직접 조종: 화면에서 이 거리(m) 안에 인형이 있으면 무기 깊이를 인형에 맞춤', group: '무기', min: 0.2, max: 3, step: 0.05, def: 1.2 },
  weaponPierce: { label: '직접 조종: 인형 중심보다 이만큼(m) 더 깊이 뻗음', group: '무기', min: -0.3, max: 0.6, step: 0.02, def: 0.05 },
  stabMinSpeed: { label: '창: 끝이 창 방향으로 이 속도(m/s) 이상 파고들면 꽂힘 (옆으로 휘두르면 그냥 때림)', group: '무기', min: 0.5, max: 20, step: 0.5, def: 2.5 },
  clawBiteStrength: { label: '집게: 강타 대비 이 비율 이상으로 맞히면 물기', group: '무기', min: 0, max: 1.5, step: 0.05, def: 0.3 },
  strongHitSpeed: { label: '강타: 무기 끝이 이 속도(m/s) 이상이면 한방 (부위 파손, 머리·몸통이면 즉사)', group: '무기', min: 2, max: 40, step: 0.5, def: 9 },
  sliceJointSnap: { label: '식칼: 날이 관절에서 이 거리(m) 안을 지나가면 관절에서 깔끔하게 자름, 아니면 칼 궤적대로 자름', group: '무기', min: 0, max: 0.4, step: 0.01, def: 0.1 },
  cutStrength: { label: '식칼: 강타 대비 이 비율 이상 세게 그어야 자름', group: '무기', min: 0, max: 1.5, step: 0.05, def: 0.55 },
  weaponTurnRate: { label: '무기가 방향을 바꾸는 빠르기 (클수록 가볍게)', group: '무기', min: 2, max: 60, step: 1, def: 16 },
  weaponAimAssist: { label: '조준 보조: 손가락을 뗀 동안 무기가 앞의 목표 쪽(좌우)으로 옮겨 가는 빠르기 (0 = 끔)', group: '무기', min: 0, max: 20, step: 0.5, def: 6 },
  weaponRunnerMargin: { label: '술래 판: 무기가 달리는 생존자 몸에서 이 거리(m) 안을 지나가도 맞은 것으로 (쓰러뜨림)', group: '무기', min: 0, max: 0.8, step: 0.05, def: 0.25 },
  weaponTilt: { label: '평소에 무기를 위로 세워 드는 정도', group: '무기', min: 0, max: 2, step: 0.05, def: 0.5 },
  hitStopMs: { label: '맞았을 때 화면 멈칫 (ms)', group: '무기', min: 0, max: 300, step: 10, def: 0 },
  hitStopStrongMs: { label: '강타 때 화면 멈칫 (ms)', group: '무기', min: 0, max: 400, step: 10, def: 0 },
  slashRadius: { label: '베기: 날이 관절에서 이 거리(m) 안을 지나가면 절단', group: '무기', min: 0.05, max: 0.6, step: 0.01, def: 0.22 },
  slashMinSpeed: { label: '휘두름: 무기 속도가 이 값(m/s)보다 느리면 아무 판정 없음', group: '무기', min: 0, max: 20, step: 0.5, def: 4 },
  spearJab: { label: '창: 손가락을 휙 움직이면 앞으로 쿡 찌르는 거리 (m)', group: '무기', min: 0, max: 1.2, step: 0.05, def: 0.5 },
  stabDamage: { label: '찌르기 피해 (창)', group: '무기', min: 0, max: 300, step: 5, def: 35 },
  crushRadius: { label: '분쇄: 무기 머리에서 이 거리(m) 안의 부위가 맞음', group: '무기', min: 0.1, max: 1.5, step: 0.05, def: 0.35 },
  crushDamage: { label: '분쇄 피해 (망치)', group: '무기', min: 0, max: 500, step: 5, def: 130 },
  bluntDamage: { label: '주 용도가 아닌 공격의 피해 (예: 망치로 베기)', group: '무기', min: 0, max: 200, step: 5, def: 15 },
  clawDamage: { label: '집게: 물고 있는 동안 초당 피해', group: '무기', min: 0, max: 300, step: 5, def: 70 },

  // ---- 몬스터 종류·능력 (8단계, 기준 그림 monsters_lineup.png) ----
  butcherSpeed: { label: '도살자(식칼): 속도 배율', group: '몬스터 종류', min: 0.5, max: 2, step: 0.05, def: 1.15 },
  butcherSize: { label: '도살자: 크기 배율 (몬스터 크기 기준)', group: '몬스터 종류', min: 0.6, max: 1.5, step: 0.05, def: 0.85 },
  skewerSpeed: { label: '꼬챙이(창): 속도 배율', group: '몬스터 종류', min: 0.5, max: 2, step: 0.05, def: 0.97 },
  skewerSize: { label: '꼬챙이: 크기 배율', group: '몬스터 종류', min: 0.6, max: 1.5, step: 0.05, def: 1.05 },
  skewerReach: { label: '꼬챙이: AI가 잡는 거리 더하기 (m, 팔이 김)', group: '몬스터 종류', min: 0, max: 2, step: 0.1, def: 0.7 },
  crusherSpeed: { label: '분쇄자(망치): 속도 배율', group: '몬스터 종류', min: 0.5, max: 2, step: 0.05, def: 0.85 },
  crusherSize: { label: '분쇄자: 크기 배율', group: '몬스터 종류', min: 0.6, max: 1.5, step: 0.05, def: 1.15 },
  pincherSpeed: { label: '집게손(집게): 속도 배율', group: '몬스터 종류', min: 0.5, max: 2, step: 0.05, def: 1 },
  pincherSize: { label: '집게손: 크기 배율', group: '몬스터 종류', min: 0.6, max: 1.5, step: 0.05, def: 1 },
  spearPinSpeed: { label: '창: 꽂은 채 이 속도(m/s) 이상으로 벽에 대면 벽에 박음', group: '몬스터 능력', min: 0.5, max: 10, step: 0.5, def: 1.5 },
  spearPinDps: { label: '창: 벽에 박힌 생존자 몸통 초당 피해 (피 흘림)', group: '몬스터 능력', min: 0, max: 100, step: 1, def: 12 },
  spearPinSec: { label: '창: 벽에 박혀 있는 최대 시간 (초)', group: '몬스터 능력', min: 2, max: 60, step: 1, def: 25 },
  clawTearSpeed: { label: '집게: 물고 이 속도(m/s) 이상으로 당기면 그 부위를 뜯어냄', group: '몬스터 능력', min: 0.5, max: 15, step: 0.5, def: 1.8 },
  clawTearPull: { label: '집게: 문 채 계속 당긴 양이 이만큼(m) 쌓이면 뜯어냄', group: '몬스터 능력', min: 0.05, max: 2, step: 0.05, def: 0.3 },
  clawRamp: { label: '집게: 물고 있을수록 피해가 1초에 이만큼 세짐 (배)', group: '몬스터 능력', min: 0, max: 5, step: 0.1, def: 1.2 },
  clawRampMax: { label: '집게: 피해 최대 배율 (으스러뜨림)', group: '몬스터 능력', min: 1, max: 8, step: 0.5, def: 4 },
  slamMinFall: { label: '분쇄자: 점프 후 착지할 때 내려오던 속도가 이 값(m/s) 이상이면 충격파', group: '몬스터 능력', min: 0, max: 20, step: 0.5, def: 2 },
  hammerSlamRadius: { label: '분쇄자: 충격파 반경 (m)', group: '몬스터 능력', min: 1, max: 12, step: 0.5, def: 5.5 },
  hammerSlamPush: { label: '분쇄자: 충격파 세기 (날려 보내는 속도 m/s)', group: '몬스터 능력', min: 0, max: 20, step: 0.5, def: 7 },
  hammerSlamCooldownMs: { label: '분쇄자: 충격파 다시 쓰기까지 (ms)', group: '몬스터 능력', min: 0, max: 10000, step: 100, def: 1500 },
  aiSlamRange: { label: 'AI 분쇄자: 생존자가 이 거리(m) 안이면 뛰어올라 내리찍음', group: '몬스터 능력', min: 1, max: 12, step: 0.5, def: 6 },

  // ---- 맵 장치 (8단계 B) ----
  leverReach: { label: '레버를 쓸 수 있는 거리 (m)', group: '맵 장치', min: 1, max: 5, step: 0.1, def: 2.6 },
  doorCloseSec: { label: '철문이 닫혀 있는 시간 (초)', group: '맵 장치', min: 1, max: 30, step: 0.5, def: 7 },
  doorCooldownSec: { label: '철문 다시 쓰기까지 (초, 닫은 때부터)', group: '맵 장치', min: 1, max: 60, step: 1, def: 16 },
  doorSpeed: { label: '셔터 내려오는 속도 (m/s)', group: '맵 장치', min: 1, max: 20, step: 0.5, def: 7 },
  doorBreakMs: { label: '분쇄자가 닫힌 문을 밀어서 부수는 시간 (ms)', group: '맵 장치', min: 100, max: 5000, step: 100, def: 700 },
  glassBreakSpeed: { label: '유리가 깨지는 부딪히는 속도 (m/s)', group: '맵 장치', min: 1, max: 15, step: 0.5, def: 4.5 },
  glassNoiseRange: { label: '유리 깨지는 소리를 AI 몬스터가 듣는 거리 (m)', group: '맵 장치', min: 0, max: 80, step: 1, def: 35 },
  blackoutSec: { label: '정전 시간 (초, 0 = 정전 없음). 판마다 사냥 중 한 번', group: '맵 장치', min: 0, max: 60, step: 1, def: 14 },
  blackoutSight: { label: '정전 중 AI 시야 배율', group: '맵 장치', min: 0.1, max: 1, step: 0.05, def: 0.35 },

  // ---- 수영장 맵 (8단계 C) ----
  waterDrag: { label: '얕은 물 저항 (클수록 물에서 느림, 1초에 줄어드는 비율)', group: '맵', min: 0, max: 6, step: 0.1, def: 1.4 },
  waterDragDeep: { label: '깊은 풀 저항 (헤엄치듯 느림)', group: '맵', min: 0, max: 10, step: 0.1, def: 3.2 },
  monsterWaterDrag: { label: '몬스터가 물에서 느려지는 정도 (생존자 대비, 몸이 커서 덜 느려짐)', group: '맵', min: 0, max: 1.5, step: 0.05, def: 0.45 },
  waterHideRange: { label: '깊은 물속에 잠긴 몸이 보이는 거리 (m)', group: '맵', min: 0, max: 30, step: 0.5, def: 5 },

  // ---- 화면 (성능) ----
  renderScale: { label: '화질 (화면 해상도 배율, 낮을수록 빠름·흐림. iPad 레티나는 최대 2)', group: '화면', min: 0.5, max: 2, step: 0.25, def: 1.25 },
  showFps: { label: 'FPS 표시 (0=끔 / 1=켬)', group: '화면', min: 0, max: 1, step: 1, def: 1 },
  showDebugHud: { label: '개발용 정보 (상태·속도·높이·손·무기) 표시 (0=끔 / 1=켬, 연습장은 항상 켬)', group: '화면', min: 0, max: 1, step: 1, def: 0 },

  // ---- 소리 · 분위기 (7단계) ----
  ambienceVolume: { label: '배경음 (형광등 윙윙·지직) 크기', group: '소리', min: 0, max: 1, step: 0.05, def: 0.6 },
  stepVolume: { label: '다른 유인원 발소리 크기 (몬스터는 멀리서도 쿵쿵)', group: '소리', min: 0, max: 1, step: 0.05, def: 0.7 },
  goreVolume: { label: '잔혹 소리 (뼈·살·피·비명) 전체 크기', group: '소리', min: 0, max: 2, step: 0.05, def: 1 },
  voiceOn: { label: '비명·신음 켜기 (0 = 끔, 1 = 켬)', group: '소리', min: 0, max: 1, step: 1, def: 0 },
  voiceVolume: { label: '비명·신음 크기', group: '소리', min: 0, max: 2, step: 0.05, def: 0.9 },
  heartbeatVolume: { label: '심장 박동 크기', group: '소리', min: 0, max: 1, step: 0.05, def: 0.8 },
  heartRange: { label: '몬스터가 이 거리(m) 안이면 심장이 뜀', group: '소리', min: 5, max: 60, step: 1, def: 28 },
  fearVignette: { label: '몬스터가 가까우면 화면 가장자리 붉어짐·흔들림 세기', group: '소리', min: 0, max: 1, step: 0.05, def: 0.8 },

  // ---- 잔혹 효과 (피·상처·장기) [가설] ----
  goreBlood: { label: '피 양 배율 (0 = 피·상처·장기 효과 모두 끔)', group: '잔혹 효과', min: 0, max: 3, step: 0.1, def: 1.5 },
  goreGibs: { label: '장기·살점·뼈 조각 수 배율', group: '잔혹 효과', min: 0, max: 2, step: 0.1, def: 1 },
  goreBleedSec: { label: '잘린 곳에서 피 뿜는 시간 (초)', group: '잔혹 효과', min: 2, max: 30, step: 1, def: 12 },
  goreScreen: { label: '가까이서 터지면 화면에 피 튐', group: '잔혹 효과', min: 0, max: 1, step: 0.05, def: 0.8 },

  // ---- 카메라 / 손맛 ----
  cameraDistance: { label: '카메라 거리 (m)', group: '카메라·손맛', min: 1.5, max: 8, step: 0.1, def: 3.4 },
  cameraHeight: { label: '카메라 높이 (m)', group: '카메라·손맛', min: 0, max: 3, step: 0.05, def: 1.1 },
  cameraShoulder: { label: '어깨 옆 거리 (m)', group: '카메라·손맛', min: -1.5, max: 1.5, step: 0.05, def: 0.55 },
  cameraTouchSpeed: { label: '시점 드래그 감도', group: '카메라·손맛', min: 0.001, max: 0.02, step: 0.0005, def: 0.006 },
  mobileLookSpeed: { label: '폰 조작: 팔 버튼 밀어서 시점 돌리는 감도', group: '카메라·손맛', min: 0.001, max: 0.03, step: 0.0005, def: 0.009 },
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
