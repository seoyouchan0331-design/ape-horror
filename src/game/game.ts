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
import { buildProps, syncProps } from './props';
import { HandController } from './handController';
import { Ragdoll, PART_NAMES, PART_LABEL } from './ragdoll';
import { WeaponSystem } from './weapons';
import { Multiplayer, makeRoomCode, cleanRoomCode } from '../net/multiplayer';

const FIXED_DT = 1 / 60;
/** 더미 인형 처음 위치 (몸통 중심) — 시작 위치 오른쪽 앞 */
const DUMMY_HOME = new THREE.Vector3(2.6, 0.62, 8.2);

/** 1~5단계: 이동 + 손 조작 + 부위 분리 인형 + 무기 + 온라인 멀티(P2P) 프로토타입 */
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
      조작 손: <b id="st-hand">오른손</b> · <b id="st-hold">비어 있음</b><br/>
      무기: <b id="st-weapon">식칼</b> <span id="st-weapon-state"></span><br/>
      방: <b id="st-room">혼자 하기</b> <span id="st-net"></span>
    </div>
    <div id="hud-dummy" class="hud">
      <div class="dummy-title">더미 인형 <span id="dummy-dead"></span></div>
      <div id="dummy-parts"></div>
    </div>
    <div id="charge" hidden><div></div></div>
    <div id="squeeze" hidden><div></div></div>
    <div id="aim-cursor" hidden></div>
    <div id="hud-help" class="hud">
      <b>Q/E</b> 왼팔/오른팔로 밀기 → 시점 방향으로 달림 · <b>Q+E 꾹 → 떼기</b> 점프 · 벽 앞에서 <b>Q/E</b> 벽 타기<br/>
      <b>물건 근처를 누르고 끌기</b> 쥐고 옮기기 (떼도 계속 쥠) · <b>빠르게 끌다 떼기</b> 던지기 · <b>더블탭</b> 놓기 · 쥔 채 <b>꾹</b> 쥐어짜기 · <b style="color:#ff3b30">빨간 표시</b> = 팔이 안 닿음<br/>
      손은 자동 선택 (방금 안 민 쪽 손, <b>Shift</b>로 직접 바꾸기도 가능) · 누른 채 대상 위로 밀면 쥠 · 시점: <b>두 손가락 드래그</b> (PC: 마우스 오른쪽 드래그 / 화살표 키)<br/>
      무기: <b>R</b> 꺼내기/넣기 · <b>T</b> 종류 바꾸기 · <b>화면 아무 데나 누르고 움직이기</b> = 무기가 그만큼 움직임 (앞에 인형이 있으면 앞뒤 거리는 자동으로 맞춰짐) · <b>빠르게 휘두르면 강타 한방</b> · <b>더블탭</b> 꽂힌/물린 부위 빼기
    </div>
    <div id="buttons">
      <button id="btn-mic" hidden>🎤 마이크 끄기</button>
      <button id="btn-respawn">처음 위치로</button>
      <button id="btn-dummy">인형 리셋</button>
      <button id="btn-tune">⚙ 튜닝</button>
    </div>
    <div id="start-overlay">
      <h1>5단계 · 온라인 멀티 테스트</h1>
      <p>방을 만들면 4글자 <b>방 코드</b>가 생겨요. 친구는 같은 주소로 들어와서 그 코드를 넣으면 같이 놀 수 있어요.<br/>
      가까이 있으면 목소리가 크게, 멀어지면 작게 들려요 (마이크 허락 필요).</p>
      <div class="lobby" id="lobby" hidden>
        <button id="btn-solo">혼자 하기</button>
        <button id="btn-host">방 만들기</button>
        <div class="join"><input id="room-code" maxlength="4" placeholder="방 코드" autocomplete="off" autocapitalize="characters" spellcheck="false" /><button id="btn-join">들어가기</button></div>
      </div>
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
  const handholds = buildLevel(scene, world);
  const props = buildProps(scene, world);

  const fx = new Feedback(scene);
  const player = new Player(world, scene, SPAWN, fx);
  const handList = [player.hands.left, player.hands.right];

  // 더미 인형 (3단계). 판정은 ragdoll.ts, 연출(소리·먼지)은 여기서 연결 (기획서 6.6: 판정과 연출 분리)
  const ragdoll = new Ragdoll(world, scene, DUMMY_HOME, {
    detach: (_p, at) => fx.snap(at),
    destroy: (_p, at) => fx.crunch(at),
    hit: (_p, at, s) => fx.hit(at, s),
    death: () => {},
  });
  const resetDummy = () => {
    weapons?.dropParts();
    for (const h of handList) if (ragdoll.partOf(h.heldBody)) h.release();
    ragdoll.reset();
  };
  let weapons: WeaponSystem | null = null;
  // 손으로 쥘 수 있는 것 = 물건 + 인형 부위
  const grabbables = [...props, ...ragdoll.asProps()];
  const events = new RAPIER.EventQueue(true);
  // 플레이어 몸·손과 부딪힌 건 피해로 안 침 (벽·바닥·물건·다른 부위와의 충격만)
  const noDamageBodies = new Set([player.body.handle, ...handList.map((h) => h.body.handle)]);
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
  // 손 조작: 한 손가락 = 손, 두 손가락 = 시점 (기획서 3.2)
  const hands = new HandController(world, rig.camera, player, grabbables, handholds, fx, touch, scene);
  hands.throwGroup = (b) => ragdoll.connectedBodies(b);
  // 무기 (4단계): R 꺼내기/넣기, T 종류 바꾸기. 무기를 든 동안 손가락은 무기 직접 조종
  weapons = new WeaponSystem(world, scene, rig.camera, player, () => [ragdoll], fx);
  hands.captured = () => weapons!.side !== null; // 무기를 들면 손가락은 무기 조종
  touch.onGesture((g) => {
    if (g.type === 'twoFingerDrag') rig.rotate(-g.dx * move.cameraTouchSpeed, g.dy * move.cameraTouchSpeed);
    hands.onGesture(g);
    weapons!.onGesture(g);
  });
  keyboard.onEvent((e) => {
    if (e.down && e.action === 'switchHand') hands.switchHand();
    if (e.down && e.action === 'weapon') weapons!.toggle();
    if (e.down && e.action === 'cycleWeapon') weapons!.cycle();
  });

  // PC 디버그: 마우스 오른쪽 버튼 드래그로 시점 회전
  let rightDrag: { x: number; y: number } | null = null;
  const layer = $('touch-layer');
  layer.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 2) rightDrag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', (e) => {
    if (!rightDrag) return;
    rig.rotate(-(e.clientX - rightDrag.x) * move.cameraTouchSpeed, (e.clientY - rightDrag.y) * move.cameraTouchSpeed);
    rightDrag = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', (e) => {
    if (e.button === 2) rightDrag = null;
  });

  // ---- 버튼 / 시작 화면 ----
  const tuning = createTuningPanel(app);
  $('btn-tune').onclick = () => tuning.toggle();
  // 내 시작 위치 (멀티에서는 사람마다 조금씩 다른 자리 → 겹쳐서 안 보이는 일 방지)
  const mySpawn = SPAWN.clone();
  $('btn-respawn').onclick = () => player.respawn(mySpawn);
  $('btn-dummy').onclick = resetDummy;
  // ---- 시작 화면: 혼자 하기 / 방 만들기 / 코드로 들어가기 ----
  const net = new Multiplayer(scene, world, player, weapons!, fx);
  const overlay = $('start-overlay');
  const codeInput = $('room-code') as HTMLInputElement;
  const urlRoom = cleanRoomCode(new URLSearchParams(location.search).get('room') ?? '');
  if (urlRoom) codeInput.value = urlRoom;
  $('start-tap').textContent = '고르세요';
  $('lobby').hidden = false;
  // https가 아닌 주소(예: http://192.168...:5173)에서는 멀티 연결·마이크가 브라우저에서 막힘 → 바른 주소 안내
  if (!window.isSecureContext) {
    const good = `https://${location.hostname}:5174`;
    for (const id of ['btn-host', 'btn-join']) ($(id) as HTMLButtonElement).disabled = true;
    $('start-tap').innerHTML = `이 주소로는 멀티가 안 돼요 (https 아님).<br/>주소창에 <b>${good}</b> 를 그대로 쳐서 들어오세요.<br/>PC에서 <b>npm run dev:https</b> 가 켜져 있어야 해요.`;
  }
  // 오버레이를 누른 것이 게임 화면으로 새지 않게
  overlay.addEventListener('pointerdown', (e) => e.stopPropagation());
  codeInput.addEventListener('input', () => (codeInput.value = cleanRoomCode(codeInput.value)));
  const begin = (mode: 'solo' | 'host' | 'join') => {
    let code = '';
    if (mode === 'join') {
      code = cleanRoomCode(codeInput.value);
      if (code.length !== 4) {
        $('start-tap').textContent = '방 코드 4글자를 넣어 주세요';
        codeInput.focus();
        return;
      }
    }
    fx.unlockAudio();
    overlay.remove();
    if (mode === 'solo') return;
    if (mode === 'host') code = makeRoomCode();
    history.replaceState(null, '', `?room=${code}`); // 이 주소를 보내면 친구 화면에 코드가 미리 채워짐
    if (mode === 'join') {
      // 호스트 옆(좌우)에 섬: 서로 시작하자마자 화면에 보이게 (뒤에 서면 카메라에 안 잡힘)
      const side = Math.random() < 0.5 ? -1 : 1;
      mySpawn.set(SPAWN.x + side * (1.6 + Math.random() * 1.4), SPAWN.y, SPAWN.z - Math.random() * 0.8);
      player.respawn(mySpawn);
    }
    void net.start(code, mode === 'host');
    $('btn-mic').hidden = false;
  };
  $('btn-solo').onclick = () => begin('solo');
  $('btn-host').onclick = () => begin('host');
  $('btn-join').onclick = () => begin('join');
  codeInput.addEventListener('keydown', (e) => {
    e.stopPropagation(); // 코드 칠 때 Q/E 등 게임 키로 안 넘어가게
    if (e.key === 'Enter') begin('join');
  });
  $('btn-mic').onclick = () => net.toggleMic();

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

    // 손 상태
    const h = hands.active;
    $('st-hand').textContent = player.activeSide === 'right' ? '오른손' : '왼손';
    $('st-hold').textContent =
      h.hold === 'object' ? '물건 쥠' : h.hold === 'static' ? '매달림/벽 쥠' : h.isPending ? '쥐러 가는 중…' : h.mode === 'touch' ? '뻗는 중' : '비어 있음';

    // 조준점 (손가락보다 위)
    const cur = hands.cursor;
    aimEl.hidden = !cur;
    if (cur) {
      aimEl.style.left = `${cur.x}px`;
      aimEl.style.top = `${cur.y}px`;
      aimEl.classList.toggle('far', !!hands.farTarget); // 팔이 안 닿음 → 빨간색
    }
    // 쥐어짜기 게이지
    const sq = Math.max(player.hands.left.squeeze, player.hands.right.squeeze);
    squeezeEl.hidden = sq <= 0;
    squeezeBar.style.width = `${sq * 100}%`;

    // 무기
    const wp = weapons!;
    $('st-weapon').textContent = wp.label;
    $('st-weapon-state').textContent = wp.side
      ? `· ${wp.side === 'right' ? '오른손' : '왼손'}에 듦${wp.impaledPart ? ' · 꽂힘: ' + PART_LABEL[wp.impaledPart.name] : ''}${wp.clampedPart ? ' · 물음: ' + PART_LABEL[wp.clampedPart.name] : ''}`
      : '(R로 꺼내기, T로 바꾸기)';

    // 멀티
    $('st-room').textContent = net.online ? `${net.code}${net.isHost ? ' (호스트)' : ''}` : '혼자 하기';
    $('st-net').textContent = net.online ? `· ${net.status}${net.micError ? ' · ' + net.micError : ''}` : '';
    $('btn-mic').textContent = net.micOn ? '🎤 마이크 끄기' : '🔇 마이크 켜기';

    // 더미 인형 상태: 부위별 내구도 막대 + 관절에 걸린 힘
    $('dummy-dead').textContent = ragdoll.dead ? `· 사망 (${ragdoll.deathReason})` : '';
    for (const name of PART_NAMES) {
      const p = ragdoll.parts[name];
      const row = dummyRows[name];
      const hp01 = p.hp / Math.max(1, ragdoll.maxHp(name));
      row.bar.style.width = `${hp01 * 100}%`;
      row.state.textContent = p.destroyed
        ? '파손'
        : !p.attached
          ? '떨어짐'
          : p.tension > 1
            ? `당김 ${Math.round(p.tension)}N`
            : '';
      row.el.classList.toggle('off', !p.attached || p.destroyed);
    }
  }
  const dummyRows = Object.fromEntries(
    PART_NAMES.map((name) => {
      const el = document.createElement('div');
      el.className = 'dummy-row';
      el.innerHTML = `<span class="nm">${PART_LABEL[name]}</span><span class="hp"><i></i></span><span class="st"></span>`;
      $('dummy-parts').appendChild(el);
      return [name, { el, bar: el.querySelector('i') as HTMLElement, state: el.querySelector('.st') as HTMLElement }];
    }),
  ) as unknown as Record<(typeof PART_NAMES)[number], { el: HTMLElement; bar: HTMLElement; state: HTMLElement }>;
  const aimEl = $('aim-cursor');
  const squeezeEl = $('squeeze');
  const squeezeBar = squeezeEl.firstElementChild as HTMLElement;

  // 개발 중 테스트용: 브라우저 콘솔에서 게임 상태를 볼 수 있게 (배포 빌드에는 포함 안 됨)
  if (import.meta.env.DEV) Object.assign(window, { __game: { player, props, rig, hands, ragdoll, world, weapons, net, fixedStep: (n: number) => fixedStep(n), THREE } });

  /** 물리 한 단계 (1/60초) */
  function fixedStep(now: number) {
    weapons!.fixedUpdate(FIXED_DT);
    net.fixedUpdate();
    player.fixedUpdate(FIXED_DT, now);
    ragdoll.fixedUpdate(FIXED_DT, handList);
    world.step(events);
    events.drainContactForceEvents((e) => {
      for (const [mine, other] of [
        [e.collider1(), e.collider2()],
        [e.collider2(), e.collider1()],
      ]) {
        const part = ragdoll.partOfCollider(mine);
        if (!part) continue;
        const otherBody = world.getCollider(other)?.parent();
        if (otherBody && noDamageBodies.has(otherBody.handle)) continue;
        ragdoll.onContactForce(part);
      }
    });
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
    if (fx.hitStop > 0) {
      fx.hitStop -= dt; // 타격 멈칫: 이 동안 물리를 멈춰서 "딱" 하는 느낌
    } else {
      acc += dt;
      while (acc >= FIXED_DT) {
        fixedStep(now);
        acc -= FIXED_DT;
      }
    }

    if (player.body.translation().y < -10) player.respawn(mySpawn);
    if (ragdoll.parts.torso.body.translation().y < -10) resetDummy();

    fx.update(dt);
    syncProps(props);
    hands.update();
    ragdoll.render(handList); // hands.update의 찌그러짐 표시를 인형 쪽 표시로 덮어씀
    weapons!.render();
    net.update(dt);
    player.render(dt, now);
    const p = player.body.translation();
    const lv = player.body.linvel();
    rig.update(dt, new THREE.Vector3(p.x, p.y, p.z), fx.shake, Math.hypot(lv.x, lv.z));
    updateHud(now);
    renderer.render(scene, rig.camera);
  });
}
