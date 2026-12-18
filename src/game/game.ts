import './game.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { KeyboardInput, type KeyEventInfo } from '../input/keyboard';
import { TouchInput } from '../input/touch';
import { buildLevel, SPAWN } from './level';
import { Player } from './player';
import { Feedback } from './feedback';
import { CameraRig } from './cameraRig';
import { createTuningPanel } from './tuningPanel';

const FIXED_DT = 1 / 60;

/** 1단계: 오프라인 1인 이동 프로토타입 */
export async function startGame(app: HTMLElement) {
  app.innerHTML = `
    <div id="view"></div>
    <div id="touch-layer"></div>
    <div id="hud-stats" class="hud">
      상태: <b id="st-state">-</b> · 속도: <b id="st-speed">0</b> m/s · 높이: <b id="st-height">0</b> m<br/>
      <div id="st-rhythm">
        리듬 배율: <b id="st-mult">x1.00</b> · 간격: <b id="st-int">-</b>
        <div class="combo" id="st-combo"></div>
        <span id="stagger"></span>
      </div>
    </div>
    <div id="charge" hidden><div></div></div>
    <div id="hud-help" class="hud">
      <b>Q/E</b> 왼팔/오른팔로 밀기 → 시점 방향으로 달림 (많이 누를수록 빨라짐)<br/>
      <b>Q+E 꾹 → 떼기</b> 점프 (오래 누를수록 멀리) · 벽 앞에서 <b>Q/E 번갈아</b> 벽 타기<br/>
      시점: <b>화면 드래그</b> (PC: 마우스 드래그 또는 화살표 키)
    </div>
    <div id="buttons">
      <button id="btn-respawn">처음 위치로</button>
      <button id="btn-tune">⚙ 튜닝</button>
    </div>
    <div id="start-overlay">
      <h1>1단계 · 이동 테스트</h1>
      <p>팔로 바닥을 밀어서 달리고, 뛰고, 벽을 오릅니다.<br/>
      Q와 E를 누를 때마다 시점 방향으로 밀고 나갑니다. 많이 누를수록 빨라집니다.</p>
      <div class="tap" id="start-tap">불러오는 중…</div>
    </div>
  `;
  const $ = (id: string) => document.getElementById(id)!;

  await RAPIER.init();

  // ---- 렌더러 / 물리 세계 ----
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  $('view').appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -move.gravity, z: 0 });
  world.timestep = FIXED_DT;
  buildLevel(scene, world);

  const fx = new Feedback(scene);
  const player = new Player(world, scene, SPAWN, fx);
  const rig = new CameraRig(world, player.body);

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    rig.resize(w, h);
  };
  window.addEventListener('resize', resize);
  resize();

  // ---- 입력 ----
  const keyboard = new KeyboardInput();
  const touch = new TouchInput($('touch-layer'));
  const keyQueue: KeyEventInfo[] = [];
  keyboard.onEvent((e) => keyQueue.push(e));
  // 시점 회전: 1단계에서는 한 손가락·두 손가락 드래그, 마우스 드래그 모두 시점을 돌림.
  // (2단계에서 한 손가락 드래그는 "손 뻗기"로 바뀌고, 시점은 두 손가락 드래그가 됨 — 기획서 3.2)
  let lastDrag: { x: number; y: number } | null = null;
  touch.onGesture((g) => {
    if (g.type === 'twoFingerDrag') {
      rig.rotate(-g.dx * move.cameraTouchSpeed, g.dy * move.cameraTouchSpeed);
    } else if (g.type === 'dragStart') {
      lastDrag = { x: g.x, y: g.y };
    } else if (g.type === 'drag') {
      // 꾹 누른 뒤 움직이는 경우도 시점이 돌도록 lastDrag가 없으면 여기서 시작
      if (lastDrag) rig.rotate(-(g.x - lastDrag.x) * move.cameraTouchSpeed, (g.y - lastDrag.y) * move.cameraTouchSpeed);
      lastDrag = { x: g.x, y: g.y };
    } else if (g.type === 'dragEnd' || g.type === 'longPressEnd') {
      lastDrag = null;
    }
  });

  // ---- 버튼 / 시작 화면 ----
  const tuning = createTuningPanel(app);
  $('btn-tune').onclick = () => tuning.toggle();
  $('btn-respawn').onclick = () => player.respawn(SPAWN);
  const overlay = $('start-overlay');
  $('start-tap').textContent = '탭해서 시작';
  overlay.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fx.unlockAudio();
    overlay.remove();
  });

  // ---- HUD ----
  const comboEl = $('st-combo');
  let comboDots = -1;
  const stateNames = { ground: '땅', air: '공중', wall: '벽' } as const;
  const chargeEl = $('charge');
  const chargeBar = chargeEl.firstElementChild as HTMLElement;

  function updateHud(now: number) {
    const v = player.body.linvel();
    $('st-state').textContent = stateNames[player.state];
    $('st-speed').textContent = Math.hypot(v.x, v.z).toFixed(1);
    // 발바닥 높이 (몸 중심 - 0.6m)
    $('st-height').textContent = Math.max(0, player.body.translation().y - 0.6).toFixed(1);
    $('st-rhythm').hidden = !move.rhythmEnabled;
    $('st-mult').textContent = `x${player.multiplier.toFixed(2)}`;
    $('st-int').textContent = player.lastInterval ? `${Math.round(player.lastInterval)} ms` : '-';
    const max = Math.round(move.rhythmMaxCombo);
    if (comboDots !== max) {
      comboEl.innerHTML = '<i></i>'.repeat(max);
      comboDots = max;
    }
    comboEl.querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i < player.combo));
    $('stagger').textContent = player.isStaggering(now) ? '비틀거림!' : '';
    const c = player.chargeProgress(now);
    chargeEl.hidden = c < 0;
    if (c >= 0) chargeBar.style.width = `${c * 100}%`;
  }

  // ---- 게임 루프 (물리는 1/60초 고정 간격) ----
  const moveDir = new THREE.Vector3();
  let acc = 0;
  let last = performance.now();

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    // 화살표 키 카메라 (PC 디버그용)
    const k = keyboard.held;
    const yawIn = (k.has('ArrowLeft') ? 1 : 0) - (k.has('ArrowRight') ? 1 : 0);
    const pitchIn = (k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0);
    if (yawIn || pitchIn) rig.rotate(yawIn * move.cameraKeySpeed * dt, pitchIn * move.cameraKeySpeed * 0.5 * dt);

    // 밀 방향 = 시점(카메라)이 바라보는 방향
    player.setMoveDir(rig.forward(moveDir));

    // 쌓인 키 입력 처리 (누른 시각 그대로 리듬 판정에 사용)
    for (const e of keyQueue.splice(0)) {
      if (e.action === 'pushLeft') (e.down ? player.pressArm : player.releaseArm).call(player, 'left', e.time);
      if (e.action === 'pushRight') (e.down ? player.pressArm : player.releaseArm).call(player, 'right', e.time);
    }

    world.gravity = { x: 0, y: -move.gravity, z: 0 };
    acc += dt;
    while (acc >= FIXED_DT) {
      player.fixedUpdate(FIXED_DT, now);
      world.step();
      acc -= FIXED_DT;
    }

    if (player.body.translation().y < -10) player.respawn(SPAWN);

    fx.update(dt);
    player.render(dt, now);
    const p = player.body.translation();
    const lv = player.body.linvel();
    rig.update(dt, new THREE.Vector3(p.x, p.y, p.z), fx.shake, Math.hypot(lv.x, lv.z));
    updateHud(now);
    renderer.render(scene, rig.camera);
  });
}
