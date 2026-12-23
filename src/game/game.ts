import './game.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { move } from '../config/movement';
import { KeyboardInput, type KeyEventInfo } from '../input/keyboard';
import { TouchInput } from '../input/touch';
import { createKeyPanel, keyName, loadKeyBindings } from './keySettings';
import { MobileControls, looksLikePhone, mobileWanted, setMobileWanted } from '../input/mobileControls';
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
import { Round } from './round';
import { BACKROOMS, WATER_Y, buildFacility } from './facility';
import { POOLROOMS } from './poolrooms';
import { GIANT_HOUSE } from './gianthouse';
import { Ambience } from './ambience';
import { Abilities } from './abilities';
import { Gore } from './gore';

const FIXED_DT = 1 / 60;
/** 더미 인형 처음 위치 (몸통 중심) — 시작 위치 오른쪽 앞 */
const DUMMY_HOME = new THREE.Vector3(2.6, 0.62, 8.2);

/** 1~6단계: 이동 + 손 조작 + 부위 분리 인형 + 무기 + 온라인 멀티(P2P) 시험판 + 술래 모드(AI 상대) */
export async function startGame(app: HTMLElement) {
  app.innerHTML = `
    <div id="view"></div>
    <div id="touch-layer"></div>
    <div id="hud-fps">FPS <b id="st-fps">-</b></div>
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
      <div class="dummy-title"><span id="dummy-title">더미 인형</span> <span id="dummy-dead"></span></div>
      <div id="dummy-parts"></div>
    </div>
    <div id="monster-tint" hidden></div>
    <div id="hud-round" hidden>
      <div class="phase" id="rd-phase"></div>
      <div class="timer" id="rd-timer"></div>
      <div class="faces" id="rd-faces"></div>
      <div class="role" id="rd-role"></div>
      <div class="info" id="rd-info"></div>
    </div>
    <div id="rd-result" hidden></div>
    <div id="rd-dark" hidden><div>몬스터는 숨는 시간 동안 못 움직여요<br/><b id="rd-dark-sec"></b></div></div>
    <div id="rd-center" hidden></div>
    <div id="rd-notice" hidden></div>
    <div id="rd-lever" hidden></div>
    <div id="fear-vignette"></div>
    <div id="charge" hidden><div></div></div>
    <div id="squeeze" hidden><div></div></div>
    <div id="aim-cursor" hidden></div>
    <div id="hud-help" class="hud" hidden></div>
    <div id="hud-help-m" class="hud" hidden>
      <b>왼팔·오른팔 버튼 번갈아 누르기</b> = 달리기 · <b>둘 다 꾹 → 떼기</b> = 점프 · 벽 앞에서 누르기 = 벽 타기<br/>
      팔 버튼을 <b>누른 채 옆으로 밀기</b> = 방향 돌리기 (또는 화면 <b>두 손가락 드래그</b>)<br/>
      화면을 <b>누르고 끌기</b> = 손으로 쥐기 · <b>빠르게 끌다 떼기</b> = 던지기 · <b>두 번 톡톡</b> = 놓기 · 🔪 무기 · 🔁 종류 · ✋ 손 바꾸기
    </div>
    <div id="buttons">
      <button id="btn-mic" hidden>🎤 마이크 끄기</button>
      <button id="btn-help">?</button>
      <button id="btn-respawn">처음 위치로</button>
      <button id="btn-dummy">인형 리셋</button>
      <button id="btn-view">👁 1인칭</button>
      <button id="btn-keys">⌨ 키</button>
      <button id="btn-tune">⚙ 튜닝</button>
    </div>
    <div id="start-overlay">
      <div class="title">APE HORROR<small>가제 · 술래 모드</small></div>
      <div class="lobby" id="lobby" hidden>
        <button id="btn-ai">AI랑 하기</button>
        <div class="maps" id="map-pick"><span>맵</span><button data-map="random">무작위</button><button data-map="office">노란 사무실</button><button data-map="pool">물에 잠긴 수영장</button><button data-map="house">거인의 집</button></div>
        <div class="maps" id="mode-pick"><span>모드</span><button data-mode="hide">숨바꼭질</button><button data-mode="escape">탈출</button></div>
        <button id="btn-solo">연습장</button>
        <button id="btn-mobile" class="sub">📱 폰 조작</button>
      </div>
      <div class="tap" id="start-tap">불러오는 중…</div>
      <button id="btn-info" class="corner">i</button>
      <div class="more" id="start-more" hidden>
        <p><b>AI랑 하기</b>: 나와 AI들 중 한 명이 랜덤으로 몬스터가 돼요. 생존자는 숨고 도망치고, 몬스터는 잡아서 처치!<br/>
        <b>모드</b>: 숨바꼭질 = 끝까지 살아남기 · 탈출 = 열쇠를 다 모아 출구로 (절반 이상 나가면 생존자 승리).<br/>
        <b>연습장</b>: 더미 인형으로 이동·손·무기 연습.<br/>
        조작: 키보드 <b>Q/E</b>로 팔을 밀어 달리기, 화면을 눌러 손 뻗기. 게임 중 <b>?</b> 버튼으로 조작법을 다시 볼 수 있어요.</p>
        <div class="multi">
          <span>온라인 멀티 (시험판, 보류 중)</span>
          <button id="btn-host" class="sub">방 만들기</button>
          <div class="join"><input id="room-code" maxlength="4" placeholder="방 코드" autocomplete="off" autocapitalize="characters" spellcheck="false" /><button id="btn-join">들어가기</button></div>
        </div>
      </div>
    </div>
  `;
  const $ = (id: string) => document.getElementById(id)!;

  await RAPIER.init();

  // ---- 렌더러 / 물리 세계 ----
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  // 화질: 튜닝 값(renderScale)과 기기 화면 배율 중 작은 쪽 (게임 루프에서 바뀌면 다시 적용)
  let pixelRatio = Math.min(window.devicePixelRatio, move.renderScale);
  renderer.setPixelRatio(pixelRatio);
  $('view').appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const world = new RAPIER.World({ x: 0, y: -move.gravity, z: 0 });
  world.timestep = FIXED_DT;
  const handholds = buildLevel(scene, world);
  const props = buildProps(scene, world);
  // 술래 맵 (7단계): 연습장에서 멀리 떨어진 곳에 미리 지어 둠
  const maps = [buildFacility(scene, world, BACKROOMS), buildFacility(scene, world, POOLROOMS), buildFacility(scene, world, GIANT_HOUSE)];
  for (const m of maps) props.push(...m.props);

  const fx = new Feedback(scene);
  const player = new Player(world, scene, SPAWN, fx);
  const handList = [player.hands.left, player.hands.right];

  // 더미 인형 (3단계). 판정은 ragdoll.ts, 연출(소리·먼지)은 여기서 연결 (기획서 6.6: 판정과 연출 분리)
  const ragdoll = new Ragdoll(world, scene, DUMMY_HOME, {
    detach: (_p, at, why) => (why === 'cut' ? fx.cut(at) : fx.snap(at)),
    sliced: (_p, at) => fx.cut(at),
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
  const baseGrabbables = [...props, ...ragdoll.asProps()];
  const grabbables = [...baseGrabbables]; // 술래 판에서는 round.ts가 생존자 몸·인형을 더 넣음
  const events = new RAPIER.EventQueue(true);
  // 플레이어 몸·손과 부딪힌 건 피해로 안 침 (벽·바닥·물건·다른 부위와의 충격만)
  const noDamageBodies = new Set([player.body.handle, ...handList.map((h) => h.body.handle)]);
  let round: Round | null = null;
  const allDolls = () => (round ? [ragdoll, ...round.dolls] : [ragdoll]);
  const allHands = () => (round ? [...handList, ...round.aiHands] : handList);
  const rig = new CameraRig(world, player.body);
  const goreFx = new Gore(scene, world, rig.camera, fx);
  const powers = new Abilities(world, scene, fx); // 몬스터 능력 (벽에 박기 등)

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h);
    rig.resize(w, h);
  };
  window.addEventListener('resize', resize);
  resize();

  // ---- 입력 ----
  const keyboard = new KeyboardInput(loadKeyBindings()); // 키 설정 화면에서 바꾼 키 (저장본)
  const touch = new TouchInput($('touch-layer'));
  const keyQueue: KeyEventInfo[] = [];
  keyboard.onEvent((e) => keyQueue.push(e));
  // 폰 조작 (화면 버튼): 주소 ?mobile 또는 시작 화면 버튼으로 켬
  const isMobile = mobileWanted();
  const mobile = isMobile ? new MobileControls(app, keyboard) : null;
  if (mobile) mobile.onLook = (dx, dy) => rig.rotate(-dx * move.mobileLookSpeed, dy * move.mobileLookSpeed * 0.6);
  // 손 조작: 한 손가락 = 손, 두 손가락 = 시점 (기획서 3.2)
  const hands = new HandController(world, rig.camera, player, grabbables, handholds, fx, touch, scene);
  hands.throwGroup = (b) => allDolls().find((r) => r.partOf(b))?.connectedBodies(b) ?? [];
  // 무기 (4단계): R 꺼내기/넣기, T 종류 바꾸기. 무기를 든 동안 손가락은 무기 직접 조종
  weapons = new WeaponSystem(world, scene, rig.camera, player, allDolls, fx);
  // 술래 판 (6단계)
  round = new Round({ world, scene, fx, me: player, weapons, grabbables, baseGrabbables, maps });
  // 7단계 사운드·화면 효과 (술래 판 분위기)
  const ambience = new Ambience(fx, $('fear-vignette'));
  for (const b of round.aiBodies) noDamageBodies.add(b.handle);
  // 무기를 들면 손가락은 무기 조종 / 잡혀 있으면 손 조작 잠김
  hands.captured = () => weapons!.side !== null || round!.meLocked;
  hands.grabBoost = (b) => round!.grabBoost(b); // 내가 몬스터: 생존자 몸은 더 쉽게 쥠
  // 술래 판에서는 눌러서 벽을 안 잡음 (사용자 피드백: 자동으로 벽에 붙어 불편). 벽 타기는 Q/E로. 연습장은 그대로
  hands.allowStatic = () => !round!.active || (round!.iAmMonster ? move.monsterWallGrab : move.survivorWallGrab) >= 1;
  hands.throwScale = () => (round!.iAmMonster ? move.monsterThrowScale : 1);
  touch.onGesture((g) => {
    if (g.type === 'twoFingerDrag') rig.rotate(-g.dx * move.cameraTouchSpeed, g.dy * move.cameraTouchSpeed);
    hands.onGesture(g);
    weapons!.onGesture(g);
  });
  keyboard.onEvent((e) => {
    if (e.down && e.action === 'switchHand') hands.switchHand();
    // 무기: 연습장에서는 아무나, 술래 판에서는 몬스터만 (종류는 판마다 랜덤이라 못 바꿈)
    if (e.down && e.action === 'weapon') {
      if (round!.weaponAllowed && !round!.meLocked) weapons!.toggle();
      else fx.blocked();
    }
    // 상호작용 (Space / 폰 🚪): 철문 레버
    if (e.down && e.action === 'interact' && round!.active && !round!.interact(round!.me)) fx.blocked();
    if (e.down && e.action === 'cycleWeapon') {
      if (!round!.active) weapons!.cycle();
      else fx.blocked();
    }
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
  // 조작법 글 (키 설정을 바꾸면 그 키 이름으로 다시 씀)
  const helpHtml = () => {
    const K = (a: Parameters<typeof keyName>[1]) => keyName(keyboard, a);
    const L = K('pushLeft');
    const R = K('pushRight');
    return `<b>${L}/${R}</b> 왼팔/오른팔로 밀기 → 시점 방향으로 달림 · <b>${L}+${R} 꾹 → 떼기</b> 점프 · 벽 앞에서 <b>${L}/${R}</b> 벽 타기 · <b>${K('interact')}</b> 철문 레버<br/>
      <b>물건 근처를 누르고 끌기</b> 쥐고 옮기기 (떼도 계속 쥠) · <b>빠르게 끌다 떼기</b> 던지기 · <b>더블탭</b> 놓기 · 쥔 채 <b>꾹</b> 쥐어짜기 · <b style="color:#ff3b30">빨간 표시</b> = 팔이 안 닿음<br/>
      손은 자동 선택 (방금 안 민 쪽 손, <b>${K('switchHand')}</b>로 직접 바꾸기도 가능) · 누른 채 대상 위로 밀면 쥠 · 시점: <b>두 손가락 드래그</b> (PC: 마우스 오른쪽 드래그 / 화살표 키) · <b>${K('toggleView')}</b> 또는 👁 버튼: 1인칭/3인칭<br/>
      무기: <b>${K('weapon')}</b> 꺼내기/넣기 · <b>${K('cycleWeapon')}</b> 종류 바꾸기 · <b>화면 아무 데나 누르고 움직이기</b> = 무기가 그만큼 움직임 (앞에 인형이 있으면 앞뒤 거리는 자동으로 맞춰짐) · <b>빠르게 휘두르면 강타 한방</b> · <b>더블탭</b> 꽂힌/물린 부위 빼기 · <b>⌨ 키</b> 버튼: 키 바꾸기`;
  };
  $('hud-help').innerHTML = helpHtml();
  const keyPanel = createKeyPanel(app, keyboard, () => ($('hud-help').innerHTML = helpHtml()));
  $('btn-keys').onclick = () => keyPanel.toggle();
  if (isMobile) $('btn-keys').hidden = true;
  $('btn-tune').onclick = () => tuning.toggle();
  // 시점: 3인칭(기본) / 1인칭(옵션). 고른 것은 브라우저에 저장
  const VIEW_KEY = 'ape-horror.view';
  const setView = (fp: boolean) => {
    rig.firstPerson = fp;
    localStorage.setItem(VIEW_KEY, fp ? '1' : '3');
    $('btn-view').textContent = fp ? '👁 3인칭' : '👁 1인칭';
  };
  setView(localStorage.getItem(VIEW_KEY) === '1');
  $('btn-view').onclick = () => setView(!rig.firstPerson);
  keyboard.onEvent((e) => {
    if (e.down && e.action === 'toggleView') setView(!rig.firstPerson);
  });
  // 내 시작 위치 (멀티에서는 사람마다 조금씩 다른 자리 → 겹쳐서 안 보이는 일 방지)
  const mySpawn = SPAWN.clone();
  $('btn-respawn').onclick = () => {
    // 끼었을 때 빼내기용. 술래 판에서는 자유로울 때만 (잡힌 채로 탈출 금지)
    if (round!.active) {
      if (round!.meLocked || player.frozen) return;
      player.respawn(round!.iAmMonster ? round!.monsterSpawn : round!.survivorSpawn);
      return;
    }
    player.respawn(mySpawn);
  };
  $('btn-dummy').onclick = resetDummy;
  // ---- 시작 화면: 혼자 하기 / 방 만들기 / 코드로 들어가기 ----
  const net = new Multiplayer(scene, world, player, weapons!, fx);
  const overlay = $('start-overlay');
  // 조작법(? 버튼): 시작하고 잠깐 보였다가 숨김. 누르면 계속 보임 / 다시 누르면 숨김
  let helpUntil = 0;
  let underwater = false;
  let helpPinned = false;
  $('btn-help').onclick = () => {
    const shown = helpPinned || performance.now() < helpUntil;
    helpPinned = !shown;
    helpUntil = 0;
  };
  const codeInput = $('room-code') as HTMLInputElement;
  const urlRoom = cleanRoomCode(new URLSearchParams(location.search).get('room') ?? '');
  if (urlRoom) codeInput.value = urlRoom;
  $('start-tap').textContent = '';
  $('btn-info').onclick = () => ($('start-more').hidden = !$('start-more').hidden);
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
  const begin = (mode: 'ai' | 'solo' | 'host' | 'join') => {
    if (isMobile) void MobileControls.goFullscreen();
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
    helpUntil = performance.now() + 9000; // 처음 9초만 조작법 보여 주고 숨김 (? 버튼으로 다시)
    if (mode === 'ai') {
      // 술래 판: 더미 인형은 치우고 판 시작
      resetDummy();
      ragdoll.setActive(false);
      $('btn-dummy').hidden = true;
      ambience.start();
      round!.start(performance.now());
      return;
    }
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
  // 맵 고르기 (기억해 둠)
  const MAP_KEY = 'ape-horror.map';
  const pickMap = (id: string) => {
    round!.mapChoice = id;
    localStorage.setItem(MAP_KEY, id);
    for (const b of document.querySelectorAll<HTMLButtonElement>('#map-pick button')) b.classList.toggle('on', b.dataset.map === id);
  };
  pickMap(localStorage.getItem(MAP_KEY) ?? 'random');
  // 모드 고르기 (숨바꼭질 / 탈출, 기억해 둠)
  const MODE_KEY = 'ape-horror.mode';
  const pickMode = (id: string) => {
    const m = id === 'escape' ? 'escape' : 'hide';
    round!.modeChoice = m;
    localStorage.setItem(MODE_KEY, m);
    for (const b of document.querySelectorAll<HTMLButtonElement>('#mode-pick button')) b.classList.toggle('on', b.dataset.mode === m);
  };
  pickMode(localStorage.getItem(MODE_KEY) ?? 'hide');
  for (const b of document.querySelectorAll<HTMLButtonElement>('#mode-pick button')) b.onclick = () => pickMode(b.dataset.mode!);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#map-pick button')) b.onclick = () => pickMap(b.dataset.map!);
  // 폰 조작 켜기/끄기 (다시 불러와서 적용). 폰처럼 보이는데 꺼져 있으면 눈에 띄게
  const mb = $('btn-mobile');
  mb.textContent = isMobile ? '📱 폰 조작 켜짐 (끄기)' : '📱 폰 조작 켜기';
  if (!isMobile && looksLikePhone()) mb.classList.add('hint');
  mb.onclick = () => {
    setMobileWanted(!isMobile);
    location.href = location.pathname + (isMobile ? '?pc' : '?mobile');
  };
  $('btn-ai').onclick = () => begin('ai');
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
    const helpOn = helpPinned || now < helpUntil;
    $('hud-help').hidden = !helpOn || isMobile;
    $('hud-help-m').hidden = !helpOn || !isMobile;
    $('hud-stats').hidden = round!.active && !move.showDebugHud; // 술래 판에서는 개발용 정보 숨김 (튜닝에서 켬)
    const v = player.body.linvel();
    $('st-state').textContent = stateNames[player.state];
    $('st-speed').textContent = Math.hypot(v.x, v.z).toFixed(1);
    // 발바닥 높이 (몸 중심 - 0.6m)
    $('st-height').textContent = Math.max(0, player.feetY).toFixed(1);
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
    updateRoundHud(now);

    // 인형 상태: 부위별 내구도 막대 + 관절에 걸린 힘
    // (연습장 = 더미 인형 / 술래 판 = 내가 잡혔으면 내 인형, 내가 몬스터로 쥐고 있으면 그 인형)
    const doll = round!.active ? round!.focusDoll() : ragdoll;
    $('hud-dummy').hidden = !doll;
    if (doll) $('dummy-title').textContent = !round!.active ? '더미 인형' : doll === round!.me.doll ? '내 몸' : '잡은 생존자';
    if (doll) $('dummy-dead').textContent = doll.dead ? `· 사망 (${doll.deathReason})` : '';
    for (const name of PART_NAMES) {
      if (!doll) break;
      const p = doll.parts[name];
      const row = dummyRows[name];
      const hp01 = p.hp / Math.max(1, doll.maxHp(name));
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
  /** 술래 판 HUD: 역할·남은 시간·생존자 수·다음 핑, 가운데 큰 글자, 몬스터 숨는 시간 어둡게 */
  /** 유인원 얼굴 아이콘 (픽셀 느낌 SVG) */
  const apeFace = (fur: string, face: string) =>
    `<svg viewBox="0 0 32 32" shape-rendering="crispEdges"><circle cx="5" cy="15" r="4" fill="${fur}"/><circle cx="27" cy="15" r="4" fill="${fur}"/>` +
    `<circle cx="16" cy="16" r="13" fill="${fur}"/><ellipse cx="16" cy="19" rx="9" ry="8" fill="${face}"/><rect x="8" y="10" width="16" height="4" rx="1" fill="${fur}"/>` +
    `<rect x="10.5" y="14" width="3" height="3" fill="#111"/><rect x="18.5" y="14" width="3" height="3" fill="#111"/><rect x="13" y="20" width="6" height="2" fill="${fur}"/><rect x="12" y="24" width="8" height="1.5" fill="#3a2a1e"/></svg>`;
  const FACE_SURVIVOR = apeFace('#5a3d2a', '#cfae86');
  const FACE_MONSTER = apeFace('#6e1410', '#b0473a');
  let facesKey = '';
  let resultKey = '';
  $('rd-result').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'btn-next') round!.skipResult(performance.now());
  });
  $('rd-result').addEventListener('pointerdown', (e) => e.stopPropagation());

  function updateRoundHud(now: number) {
    const r = round!;
    $('hud-round').hidden = !r.active || r.phase === 'result';
    $('monster-tint').hidden = !(r.active && r.iAmMonster);
    $('rd-dark').hidden = !(r.active && r.phase === 'hide' && r.iAmMonster);
    // 레버 가까이: 쓰는 방법 안내
    const lever = $('rd-lever');
    const ln = r.active ? r.leverNear : null;
    lever.hidden = !ln;
    if (ln) {
      const ready = ln.state === 'open' && performance.now() >= ln.readyAt;
      const key = isMobile ? '🚪 버튼' : keyName(keyboard, 'interact');
      lever.textContent = ln.state === 'closed' ? '철문 닫힘' : ready ? `${key}: 철문 닫기` : '레버 다시 쓰려면 잠깐 기다려요';
    }
    const center = $('rd-center');
    const notice = $('rd-notice');
    const resultEl = $('rd-result');
    if (!r.active) {
      center.hidden = true;
      notice.hidden = true;
      resultEl.hidden = true;
      return;
    }
    const left = Math.max(0, Math.ceil((r.phaseEnd - now) / 1000));
    const mmss = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
    // 위 가운데: 단계 · 큰 시간 · 생존자 얼굴 · 역할 띠
    const ping = r.phase === 'hunt' ? ` · 다음 핑 ${Math.max(0, Math.ceil((r.nextPingAt - now) / 1000))}초` : '';
    const phaseName = { idle: '', intro: '곧 시작', hide: '숨는 시간', hunt: '사냥', result: '결과' }[r.phase];
    $('rd-phase').textContent = `${r.roundNo}판 · ${phaseName}${ping}`;
    $('rd-timer').textContent = mmss;
    const survivors = r.survivors;
    const key = survivors.map((p) => `${p.id}${p.life}`).join();
    if (key !== facesKey) {
      facesKey = key;
      $('rd-faces').innerHTML = survivors
        .map((p) => `<span class="face ${p.life}${p.isMe ? ' me' : ''}" title="${p.name}">${FACE_SURVIVOR}${p.life === 'dead' ? '<i class="x"></i>' : ''}</span>`)
        .join('');
    }
    const roleEl = $('rd-role');
    roleEl.innerHTML = r.iAmMonster ? `너는 ${r.monsterInfo.name} <small>${r.monsterInfo.hint} · R 무기</small>` : '너는 생존자 <small>숨고 도망쳐!</small>';
    roleEl.className = `role ${r.iAmMonster ? 'monster' : 'survivor'}`;
    const me = r.me;
    const myState = me.role === 'survivor' ? { free: '', caught: '잡혔어요!', down: '쓰러짐 — 곧 일어나요', dead: '죽음 — 몬스터 시점으로 관전 중', escaped: '탈출! — 몬스터 시점으로 관전 중' }[me.life] : '';
    const esc = r.mode === 'escape' ? ` · ${r.escape.open ? '🚪 출구 열림! 초록 빛기둥으로' : `🔑 열쇠 ${r.escape.got}/${r.escape.need}`} · 탈출 ${r.escapedCount}` : '';
    $('rd-info').textContent = `남은 생존자 ${r.aliveCount}/${survivors.length}${esc}${myState ? ' · ' + myState : ''}`;
    $('rd-dark-sec').textContent = `${left}초`;

    // 가운데 큰 글자 (판 시작·숨는 시간)
    let big = '';
    const modeLine = r.mode === 'escape' ? `<small>탈출 모드: 노란 빛기둥의 열쇠 ${r.escape.need}개를 모으면 출구(빨강→초록)가 열려요. 절반 이상 나가면 생존자 승리!</small><br/>` : '';
    if (r.phase === 'intro') big = `<small>맵: ${r.map.name}</small><br/>` + modeLine + (r.iAmMonster ? `이번 판 몬스터는…<br/><b>나! (${r.monsterInfo.name})</b><br/><small>${r.monsterInfo.hint}</small>` : `이번 판 몬스터는…<br/><b>${r.monster!.name} (${r.monsterInfo.name})</b>`);
    else if (r.phase === 'hide' && !r.iAmMonster) big = `숨어라!<br/><b>${left}</b>초 뒤 몬스터가 풀려나요`;
    center.hidden = !big;
    if (big) center.innerHTML = big;

    // 결과 화면: 플레이어 카드
    resultEl.hidden = r.phase !== 'result';
    if (r.phase === 'result') {
      const rk = `${r.roundNo}`;
      if (rk !== resultKey) {
        resultKey = rk;
        const iWon = r.monsterWon === r.iAmMonster;
        const rows = [...survivors, r.monster!]
          .map((p) => {
            const mon = p.role === 'monster';
            const esc = r.mode === 'escape';
            const badge = mon ? r.monsterInfo.name : p.life === 'dead' ? '사망' : p.life === 'escaped' ? '탈출' : esc ? '갇힘' : '생존';
            const stat = mon ? `처치 ${p.kills}` : p.life === 'dead' ? p.deathReason : p.life === 'escaped' ? '출구로 나감' : esc ? '못 나감' : '살아남음';
            return `<div class="res-row${mon ? ' monster' : ''}${p.life === 'dead' ? ' dead' : ''}${p.isMe ? ' me' : ''}">
              <span class="face">${mon ? FACE_MONSTER : FACE_SURVIVOR}</span><span class="nm">${p.name}</span>
              <span class="badge">${badge}</span><span class="stat">${stat}</span></div>`;
          })
          .join('');
        resultEl.innerHTML = `<div class="res-panel">
          <div class="res-head ${r.monsterWon ? 'lose' : 'win'}">${r.monsterWon ? '몬스터 승리' : '생존자 승리'}</div>
          <div class="res-sub">${iWon ? '내가 이겼어요!' : '졌어요…'}${r.mode === 'escape' ? ` · 탈출 ${r.escapedCount}/${survivors.length}명` : ''}</div>
          ${rows}
          <div class="res-foot"><button id="btn-next">다음 판 ▶</button><span id="res-left"></span></div></div>`;
      }
      const leftEl = document.getElementById('res-left');
      if (leftEl) leftEl.textContent = `${left}초 뒤 자동으로`;
    }
    notice.hidden = now > r.noticeUntil;
    if (!notice.hidden) notice.textContent = r.notice;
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
  if (import.meta.env.DEV) Object.assign(window, { __game: { player, props, rig, hands, ragdoll, world, weapons, net, round, goreFx, powers, fixedStep: (n: number) => fixedStep(n), THREE } });

  /** 물리 한 단계 (1/60초) */
  function fixedStep(now: number) {
    weapons!.fixedUpdate(FIXED_DT);
    net.fixedUpdate();
    player.fixedUpdate(FIXED_DT, now);
    round!.fixedUpdate(FIXED_DT, now); // 판 흐름 + AI 유인원
    powers.fixedUpdate(FIXED_DT);
    const dolls = allDolls();
    const hs = allHands();
    for (const d of dolls) d.fixedUpdate(FIXED_DT, hs);
    world.step(events);
    events.drainContactForceEvents((e) => {
      for (const [mine, other] of [
        [e.collider1(), e.collider2()],
        [e.collider2(), e.collider1()],
      ]) {
        let part = null;
        for (const d of dolls) if ((part = d.partOfCollider(mine))) break;
        if (!part) continue;
        const otherBody = world.getCollider(other)?.parent();
        if (otherBody && noDamageBodies.has(otherBody.handle)) continue;
        part.owner.onContactForce(part);
      }
    });
  }

  // ---- 게임 루프 (물리는 1/60초 고정 간격) ----
  const moveDir = new THREE.Vector3();
  let acc = 0;
  let last = performance.now();
  let seenRound = 0;

  let fpsFrames = 0;
  let fpsSince = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // FPS (1초마다 갱신) · 화질 변경 적용
    fpsFrames++;
    if (now - fpsSince >= 1000) {
      $('st-fps').textContent = String(Math.round((fpsFrames * 1000) / (now - fpsSince)));
      $('hud-fps').hidden = !move.showFps;
      fpsFrames = 0;
      fpsSince = now;
      const want = Math.min(window.devicePixelRatio, move.renderScale);
      if (want !== pixelRatio) {
        pixelRatio = want;
        renderer.setPixelRatio(pixelRatio);
        resize();
      }
    }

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

    if (!round!.active && player.body.translation().y < -10) player.respawn(mySpawn);
    if (ragdoll.active && ragdoll.parts.torso.body.translation().y < -10) resetDummy();

    fx.update(dt);
    goreFx.update(dt);
    powers.update(dt);
    syncProps(props);
    hands.update();
    for (const d of allDolls()) d.render(allHands()); // hands.update의 찌그러짐 표시를 인형 쪽 표시로 덮어씀
    weapons!.render();
    net.update(dt);
    player.render(dt, now);
    round!.render(dt, now);
    fx.listener.copy(rig.camera.position);
    fx.listenerYaw = rig.yaw;
    ambience.update(dt, now, round!);
    // 새 판이 시작되면 카메라를 내 몸이 보는 쪽으로 (몬스터는 반대편 끝에서 시작함)
    if (round!.roundNo !== seenRound) {
      seenRound = round!.roundNo;
      rig.yaw = player.facing + Math.PI;
    }
    // 카메라: 평소엔 내 몸, 잡혔으면 내 인형, 죽었으면 몬스터 (관전)
    const follow = round!.cameraTarget();
    rig.exclude = follow ? follow.body : player.body;
    // 1인칭은 내 몸으로 다닐 때만 (잡혔거나 관전 중이면 잠깐 3인칭)
    rig.scale = follow ? (follow.size ?? 1) : player.size; // 몬스터(2배)면 눈 높이·카메라 거리도 커짐
    const fp = rig.firstPerson;
    if (follow) rig.firstPerson = false;
    player.hideBody = rig.firstPerson;
    if (follow?.facing !== undefined) {
      // 관전: 카메라가 몬스터가 보는 방향으로 천천히 돎 (카메라 yaw = 몸 방향 + 180°)
      let d = follow.facing + Math.PI - rig.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      rig.rotate(d * (1 - Math.exp(-3 * dt)), 0);
    }
    const p = follow ? follow.pos : new THREE.Vector3().copy(player.body.translation());
    const lv = follow ? follow.body.linvel() : player.body.linvel();
    rig.update(dt, p, fx.shake, Math.hypot(lv.x, lv.z));
    rig.firstPerson = fp;
    // 수영장 맵: 카메라가 물속이면 화면이 푸르고 뿌옇게
    const cam = rig.camera.position;
    const uw = !!round?.active && cam.y < WATER_Y && round.map.nav.inWater(cam);
    if (uw !== underwater) {
      underwater = uw;
      round!.map.underwaterView(scene, uw);
    }
    updateHud(now);
    renderer.render(scene, rig.camera);
  });
}
