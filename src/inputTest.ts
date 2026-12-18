import './inputTest.css';
import { actionLabels, defaultKeyBindings, touchConfig, type Action } from './config/input';
import { KeyboardInput } from './input/keyboard';
import { TouchInput, type Gesture } from './input/touch';
import { TestScene } from './scene/testScene';

/**
 * 0단계: 키보드 + 터치 동시 입력 테스트 화면.
 * iPad 사파리에서 열어, 키를 누른 채로 화면을 터치했을 때 둘 다 잡히는지 확인한다.
 */

const app = document.getElementById('app')!;
app.innerHTML = `
  <div id="scene"></div>
  <div id="touch-layer"></div>
  <div id="status-bar" class="panel">키보드와 화면을 동시에 눌러 보세요</div>
  <div id="keys-panel" class="panel">
    <h3>키보드</h3>
    <div class="keys" id="keys"></div>
    <div class="stat" style="margin-top:8px">
      지금 눌린 키: <b id="held-count">0</b>개 · 최대 동시: <b id="max-held">0</b>개<br/>
      눌린 키 코드: <b id="held-codes">-</b><br/>
      Q/E 번갈아 간격: <b id="qe-interval">-</b>
    </div>
  </div>
  <div id="touch-panel" class="panel">
    <h3>터치</h3>
    <div class="stat">
      손가락 수: <b id="touch-count">0</b> · 최대: <b id="max-touch">0</b><br/>
      마지막 제스처: <b id="last-gesture">-</b><br/>
      키+터치 동시 입력 성공: <b id="combo-count">0</b>회<br/>
      화면 FPS: <b id="fps">-</b><br/>
      소리: <b id="audio-state">꺼짐</b>
    </div>
  </div>
  <div id="log-panel" class="panel"><h3>입력 기록 (최신이 위)</h3><div id="log"></div></div>
  <div id="start-overlay">
    <h1>입력 테스트 (0단계)</h1>
    <p>iPad에 키보드를 연결한 상태에서 테스트하세요.<br/>
    키(W A S D Q E Shift Space R)를 누른 채로 화면을 터치·드래그하면 둘 다 잡히는지 확인합니다.</p>
    <div class="tap">탭해서 시작</div>
  </div>
`;

const $ = (id: string) => document.getElementById(id)!;

// ---- 3D 장면 ----
const scene = new TestScene($('scene'));
scene.init().catch((err) => log(`물리 엔진 초기화 실패: ${err}`, 'k'));

// ---- 소리 (사파리는 터치 이후에만 재생 가능 → 시작 화면에서 잠금 해제) ----
let audio: AudioContext | null = null;
function unlockAudio() {
  if (!audio) audio = new AudioContext();
  void audio.resume().then(() => ($('audio-state').textContent = audio!.state === 'running' ? '켜짐' : audio!.state));
}
function beep(freq: number) {
  if (!audio || audio.state !== 'running') return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.15, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.08);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.09);
}

const overlay = $('start-overlay');
overlay.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  unlockAudio();
  overlay.remove();
  log('시작! 소리 잠금 해제 시도', 'g');
});

// ---- 기록 ----
const logEl = $('log');
const logLines: string[] = [];
function log(text: string, cls: 'k' | 't' | 'g') {
  const t = (performance.now() / 1000).toFixed(2).padStart(7);
  logLines.unshift(`<span class="${cls}">${t}s  ${text}</span>`);
  if (logLines.length > 40) logLines.pop();
  logEl.innerHTML = logLines.join('\n');
}

// ---- 키보드 ----
const keyboard = new KeyboardInput();
const keysEl = $('keys');
const actionEls = new Map<Action, HTMLElement>();
for (const action of new Set(Object.values(defaultKeyBindings))) {
  const el = document.createElement('span');
  el.className = 'key';
  el.textContent = actionLabels[action];
  keysEl.appendChild(el);
  actionEls.set(action, el);
}

let maxHeld = 0;
let lastPushKey: string | null = null;
let lastPushTime = 0;

keyboard.onEvent((e) => {
  log(`${e.down ? '▼' : '▲'} ${e.code}${e.action ? ` (${actionLabels[e.action]})` : ''}`, 'k');
  if (e.down && (e.action === 'pushLeft' || e.action === 'pushRight')) {
    beep(e.action === 'pushLeft' ? 330 : 440);
    if (lastPushKey && lastPushKey !== e.action) {
      $('qe-interval').textContent = `${Math.round(e.time - lastPushTime)} ms`;
    }
    lastPushKey = e.action;
    lastPushTime = e.time;
  }
  if (e.down) checkCombo('키');
  refresh();
});

// ---- 터치 ----
const touchLayer = $('touch-layer');
const touch = new TouchInput(touchLayer);
const dotEls = new Map<number, { dot: HTMLElement; cursor: HTMLElement }>();
let maxTouch = 0;
let comboCount = 0;

function checkCombo(source: string) {
  if (keyboard.held.size > 0 && touch.pointers.size > 0) {
    comboCount++;
    $('combo-count').textContent = String(comboCount);
    log(`★ 동시 입력: 키 [${[...keyboard.held].join('+')}] + 손가락 ${touch.pointers.size}개 (${source} 기준)`, 'g');
  }
}

const gestureNames: Record<Gesture['type'], string> = {
  press: '누름',
  tap: '탭 (쥐기)',
  doubleTap: '더블탭 (놓기)',
  longPressStart: '길게 누르기 시작',
  longPressEnd: '길게 누르기 끝',
  dragStart: '드래그 시작 (손 뻗기)',
  drag: '드래그',
  dragEnd: '드래그 끝',
  swipe: '스와이프 (던지기)',
  twoFingerDrag: '두 손가락 드래그 (카메라)',
};

function popAt(x: number, y: number, text: string) {
  const el = document.createElement('div');
  el.className = 'gesture-pop';
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.textContent = text;
  app.appendChild(el);
  setTimeout(() => el.remove(), 800);
}

touch.onGesture((g) => {
  if (g.type === 'twoFingerDrag') {
    scene.rotateCamera(g.dx, g.dy);
    $('last-gesture').textContent = gestureNames[g.type];
    return;
  }
  if (g.type === 'drag') return; // 너무 자주 와서 기록 생략
  let extra = '';
  if (g.type === 'swipe') extra = ` 속도 ${g.speed.toFixed(2)}px/ms`;
  if (g.type === 'longPressEnd') extra = ` ${Math.round(g.heldMs)}ms`;
  $('last-gesture').textContent = gestureNames[g.type] + extra;
  log(`${gestureNames[g.type]}${extra}`, 't');
  popAt(g.x, g.y, gestureNames[g.type].split(' ')[0]);
});

touchLayer.addEventListener('pointerdown', () => {
  maxTouch = Math.max(maxTouch, touch.pointers.size);
  checkCombo('터치');
});

// ---- 화면 갱신 ----
function refresh() {
  for (const [action, el] of actionEls) el.classList.toggle('down', keyboard.isDown(action));
  $('held-count').textContent = String(keyboard.held.size);
  maxHeld = Math.max(maxHeld, keyboard.held.size);
  $('max-held').textContent = String(maxHeld);
  $('held-codes').textContent = keyboard.held.size ? [...keyboard.held].join(' + ') : '-';
}

function frame() {
  // 손가락 표시 + 손 커서(손가락보다 위에)
  for (const [id, p] of touch.pointers) {
    let els = dotEls.get(id);
    if (!els) {
      const dot = document.createElement('div');
      dot.className = 'touch-dot';
      const cursor = document.createElement('div');
      cursor.className = 'hand-cursor';
      touchLayer.append(dot, cursor);
      els = { dot, cursor };
      dotEls.set(id, els);
    }
    els.dot.style.left = `${p.x}px`;
    els.dot.style.top = `${p.y}px`;
    els.cursor.style.left = `${p.x}px`;
    els.cursor.style.top = `${p.y - touchConfig.cursorOffsetY}px`;
  }
  for (const [id, els] of dotEls) {
    if (!touch.pointers.has(id)) {
      els.dot.remove();
      els.cursor.remove();
      dotEls.delete(id);
    }
  }

  $('touch-count').textContent = String(touch.pointers.size);
  $('max-touch').textContent = String(maxTouch);
  $('fps').textContent = String(scene.fps);
  const both = keyboard.held.size > 0 && touch.pointers.size > 0;
  const status = $('status-bar');
  status.classList.toggle('ok', both);
  status.textContent = both
    ? `✔ 동시 입력 중: 키 ${keyboard.held.size}개 + 손가락 ${touch.pointers.size}개`
    : '키보드와 화면을 동시에 눌러 보세요';
  requestAnimationFrame(frame);
}
refresh();
requestAnimationFrame(frame);
