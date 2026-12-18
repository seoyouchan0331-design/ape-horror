import { changedMove, move, moveDefs, resetMove, saveMove, type MoveKey } from '../config/movement';

/**
 * 화면 안 튜닝 패널: 슬라이더로 이동 값을 바로 바꿔 보며 손맛을 맞춘다.
 * 바꾼 값은 브라우저에 자동 저장된다. "바뀐 값"을 복사해 Claude에게 보내면 기본값으로 반영해 준다.
 */
export function createTuningPanel(parent: HTMLElement) {
  const panel = document.createElement('div');
  panel.id = 'tuning';
  panel.hidden = true;
  parent.appendChild(panel);

  const inputs = new Map<MoveKey, { input: HTMLInputElement; value: HTMLElement }>();
  const changedEl = document.createElement('textarea');
  changedEl.readOnly = true;
  changedEl.rows = 4;

  const fmt = (k: MoveKey) => {
    const step = moveDefs[k].step;
    const decimals = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
    return move[k].toFixed(decimals);
  };

  const refreshChanged = () => {
    const c = changedMove();
    changedEl.value = Object.keys(c).length ? JSON.stringify(c, null, 1) : '(기본값에서 바뀐 값 없음)';
  };

  const header = document.createElement('div');
  header.className = 'tuning-header';
  header.innerHTML = '<b>⚙ 이동 튜닝</b>';
  const resetBtn = document.createElement('button');
  resetBtn.textContent = '기본값으로';
  resetBtn.onclick = () => {
    resetMove();
    for (const [k, { input, value }] of inputs) {
      input.value = String(move[k]);
      value.textContent = fmt(k);
    }
    refreshChanged();
  };
  header.appendChild(resetBtn);
  panel.appendChild(header);

  let currentGroup = '';
  for (const k of Object.keys(moveDefs) as MoveKey[]) {
    const def = moveDefs[k];
    if (def.group !== currentGroup) {
      currentGroup = def.group;
      const h = document.createElement('h4');
      h.textContent = def.group;
      panel.appendChild(h);
    }
    const row = document.createElement('label');
    row.className = 'tuning-row';
    const name = document.createElement('span');
    name.textContent = def.label;
    const value = document.createElement('b');
    value.textContent = fmt(k);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(def.min);
    input.max = String(def.max);
    input.step = String(def.step);
    input.value = String(move[k]);
    input.oninput = () => {
      move[k] = Number(input.value);
      value.textContent = fmt(k);
      saveMove();
      refreshChanged();
    };
    // 슬라이더에 키보드 포커스가 남아 있으면 화살표 키가 값을 바꾸므로 바로 풀어줌
    input.onchange = () => input.blur();
    row.append(name, value, input);
    panel.appendChild(row);
    inputs.set(k, { input, value });
  }

  const h = document.createElement('h4');
  h.textContent = '바뀐 값 (복사해서 Claude에게 보내면 기본값으로 반영)';
  panel.append(h, changedEl);
  refreshChanged();

  return {
    toggle() {
      panel.hidden = !panel.hidden;
    },
  };
}
