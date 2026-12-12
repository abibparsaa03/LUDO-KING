import {
  COLORS,
  COLOR_LABELS,
  COLOR_HEX,
  MAIN_TRACK,
  STAR_GLOBAL_INDICES,
  SAFE_GLOBAL_INDICES,
  getGlobalIndex,
  getActiveColors,
  getTokenCoords,
  getMovableTokens,
  createInitialGameState,
  processDiceRoll,
  executeTokenMove,
  chooseBotToken,
} from './ludo-engine.js';
import { sound } from './sound.js';
import { fbService } from './firebase-service.js';
import { voiceChat } from './voice-chat.js';

// ==================== APP STATE ====================
const appState = {
  mode: 'local', // 'local' | 'bot' | 'online'
  roomCode: null,
  roomData: null,
  gameState: null,
  pendingRemoteState: null,
  isAnimating: false,
  lastEmoteId: null,
  setupMode: 'local', // 'local' | 'bot'
  localPlayerCount: 2,
  localColors: ['red', 'yellow'],
  settings: {
    sound: true,
    is3D: true,
    autoMove: true,
    fastAnim: false,
  },
};

// ==================== DOM HELPERS ====================
const $ = (id) => document.getElementById(id);

const MOSAIC_COLORS = ['#1b1238', '#e63946', '#3a86ff', '#2dc653', '#ffd23f'];

function buildPixelMosaic(container, itemClass = 'pixel-mosaic-tile') {
  if (!container) return;
  const targetSize = window.innerWidth <= 680 ? 28 : 38;
  const cols = Math.max(10, Math.min(32, Math.ceil(window.innerWidth / targetSize)));
  const rows = Math.max(10, Math.min(32, Math.ceil(window.innerHeight / targetSize)));
  const total = cols * rows;
  if (container.dataset.gridKey === `${cols}x${rows}`) return;

  container.dataset.gridKey = `${cols}x${rows}`;
  container.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  container.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
  container.innerHTML = '';

  const maxDiag = Math.max(1, cols + rows - 2);
  for (let i = 0; i < total; i++) {
    const tile = document.createElement('div');
    tile.className = itemClass;
    const col = i % cols;
    const row = Math.floor(i / cols);
    tile.style.background = MOSAIC_COLORS[(i * 7 + row * 3) % MOSAIC_COLORS.length];
    tile.style.transitionDelay = `${Math.round(((col + row) / maxDiag) * 140)}ms`;
    container.appendChild(tile);
  }
}

let pageTransitionTimer = null;
let pageTransitionClearTimer = null;
function showScreen(screenId) {
  const target = $(screenId);
  const current = document.querySelector('.screen.active');
  const isSwitch = current && current.id !== screenId;

  document.querySelectorAll('.screen').forEach((el) => {
    el.classList.remove('active', 'screen-entering');
  });
  target.classList.add('active');

  if (isSwitch) {
    const veil = $('page-transition');
    const wipeGrid = $('pixel-wipe-grid');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (veil && wipeGrid && !reduced) {
      buildPixelMosaic(wipeGrid, 'pixel-wipe-block');
      clearTimeout(pageTransitionTimer);
      clearTimeout(pageTransitionClearTimer);
      veil.classList.remove('is-clearing');
      veil.classList.add('is-active');
      void wipeGrid.offsetWidth;
      veil.classList.add('is-covering');

      pageTransitionTimer = setTimeout(() => {
        veil.classList.remove('is-covering');
        veil.classList.add('is-clearing');
      }, 190);

      pageTransitionClearTimer = setTimeout(() => {
        veil.classList.remove('is-active', 'is-clearing');
      }, 420);
    }
    void target.offsetWidth;
    target.classList.add('screen-entering');
  }

  if (screenId === 'screen-game') {
    sound.startBgm();
  } else {
    sound.stopBgm();
  }
}

let splashInitialized = false;
function initSplashScreen() {
  if (splashInitialized) return;
  splashInitialized = true;

  const splash = $('splash-screen');
  const mosaic = $('splash-mosaic');
  if (!splash) return;

  buildPixelMosaic(mosaic);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const dismiss = () => {
    if (splash.classList.contains('is-leaving')) return;
    if (mosaic && !reduced) {
      mosaic.classList.add('is-covering');
    }
    setTimeout(() => {
      splash.classList.add('is-leaving');
      if (mosaic) {
        mosaic.classList.remove('is-covering');
        mosaic.classList.add('is-clearing');
      }
      const lobby = $('screen-lobby');
      if (lobby && lobby.classList.contains('active')) {
        lobby.classList.remove('screen-entering');
        void lobby.offsetWidth;
        lobby.classList.add('screen-entering');
      }
    }, reduced ? 0 : 180);

    setTimeout(() => splash.classList.add('is-done'), reduced ? 0 : 620);
  };

  splash.addEventListener('click', dismiss, { once: true });
  setTimeout(dismiss, reduced ? 80 : 1650);
}

function openModal(modalId) {
  $(modalId).classList.remove('hidden');
}

function closeModal(modalId) {
  $(modalId).classList.add('hidden');
}

let toastTimer = null;
function showToast(msg) {
  const banner = $('turn-banner');
  const turnText = $('turn-text');
  if (!banner || !turnText || !msg) return;
  turnText.textContent = msg;
  banner.classList.add('has-event');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    banner.classList.remove('has-event');
    const gs = appState.gameState;
    if (gs && gs.activeColors) {
      const currentColor = gs.activeColors[gs.turnIndex];
      const currentPlayer = gs.players?.[currentColor];
      if (currentPlayer) {
        turnText.textContent = `Giliran ${currentPlayer.name} (${COLOR_LABELS[currentColor]})`;
      }
    }
  }, 2400);
}

let emoteFeedTimer = null;
function showEmoteFeed(text) {
  const feed = $('emote-feed');
  if (!feed) return;
  feed.textContent = text;
  feed.classList.remove('hidden');
  clearTimeout(emoteFeedTimer);
  emoteFeedTimer = setTimeout(() => feed.classList.add('hidden'), 3200);
}

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

// ==================== BOARD GRID BUILDER ====================
function buildLudoBoardGrid() {
  const container = $('board-cells');
  container.innerHTML = '';

  // Map main track [row, col] -> global index
  const trackMap = new Map();
  MAIN_TRACK.forEach(([r, c], idx) => trackMap.set(`${r},${c}`, idx));

  // Add the 4 Bases (6x6 each)
  ['red', 'green', 'blue', 'yellow'].forEach((color) => {
    const base = document.createElement('div');
    base.className = `base-zone base-${color}`;
    const inner = document.createElement('div');
    inner.className = 'base-inner';
    for (let i = 0; i < 4; i++) {
      const spot = document.createElement('div');
      spot.className = 'base-spot';
      inner.appendChild(spot);
    }
    base.appendChild(inner);
    container.appendChild(base);
  });

  // Add Center 3x3 Home
  const home = document.createElement('div');
  home.className = 'home-center';
  container.appendChild(home);

  // Fill remaining track & home-stretch cells
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const inTopLeft = r < 6 && c < 6;
      const inTopRight = r < 6 && c > 8;
      const inBottomLeft = r > 8 && c < 6;
      const inBottomRight = r > 8 && c > 8;
      const inCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;
      if (inTopLeft || inTopRight || inBottomLeft || inBottomRight || inCenter) {
        continue;
      }

      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.style.gridRow = r + 1;
      cell.style.gridColumn = c + 1;

      // Home stretches
      if (r === 7 && c >= 1 && c <= 5) cell.classList.add('path-red');
      else if (c === 7 && r >= 1 && r <= 5) cell.classList.add('path-green');
      else if (r === 7 && c >= 9 && c <= 13) cell.classList.add('path-yellow');
      else if (c === 7 && r >= 9 && r <= 13) cell.classList.add('path-blue');

      // Start tiles & Star tiles
      const gIdx = trackMap.get(`${r},${c}`);
      if (gIdx === 0) {
        cell.classList.add('start-red');
        cell.textContent = '★';
      } else if (gIdx === 13) {
        cell.classList.add('start-green');
        cell.textContent = '★';
      } else if (gIdx === 26) {
        cell.classList.add('start-yellow');
        cell.textContent = '★';
      } else if (gIdx === 39) {
        cell.classList.add('start-blue');
        cell.textContent = '★';
      } else if (STAR_GLOBAL_INDICES.has(gIdx)) {
        cell.classList.add('safe-star');
        cell.textContent = '☆';
      }

      container.appendChild(cell);
    }
  }
}

// ==================== RENDERING ====================
function renderGame() {
  const gs = appState.gameState;
  if (!gs) return;

  const currentColor = gs.activeColors[gs.turnIndex];
  const currentPlayer = gs.players[currentColor];

  // Top turn banner
  $('turn-dot').style.background = COLOR_HEX[currentColor];
  $('turn-text').textContent = `Giliran ${currentPlayer.name} (${COLOR_LABELS[currentColor]})`;

  // Room badge & Mic toggle (online only)
  const micBtn = $('btn-toggle-mic');
  if (appState.mode === 'online' && appState.roomCode) {
    $('game-room-badge').classList.remove('hidden');
    $('game-room-code').textContent = appState.roomCode;
    micBtn?.classList.remove('hidden');
  } else {
    $('game-room-badge').classList.add('hidden');
    micBtn?.classList.add('hidden');
  }

  // Player HUD cards
  COLORS.forEach((color) => {
    const hud = $(`hud-${color}`);
    const p = gs.players[color];
    if (!p) {
      hud.classList.add('inactive-seat');
      hud.classList.remove('active-turn');
      $(`name-${color}`).textContent = 'Kosong';
      $(`sub-${color}`).textContent = '-';
      $(`status-${color}`).textContent = 'Tidak aktif';
      $(`rank-${color}`).textContent = '';
      return;
    }

    hud.classList.remove('inactive-seat');
    hud.classList.toggle('active-turn', color === currentColor && gs.status === 'playing');
    $(`name-${color}`).textContent = p.name + (p.isBot ? ' (BOT)' : '');
    $(`sub-${color}`).textContent = `${p.finishedCount}/4 Selesai`;
    $(`rank-${color}`).textContent = p.rank ? `#${p.rank}` : '';

    if (p.rank) {
      $(`status-${color}`).textContent = `Selesai Juara ${p.rank}!`;
    } else if (color === currentColor) {
      $(`status-${color}`).textContent =
        gs.phase === 'ROLL' ? 'Lempar dadu...' : 'Pilih pion!';
    } else {
      $(`status-${color}`).textContent = 'Menunggu';
    }
  });

  // Dice state (pure clickable 3D icon with tap cue when ready)
  $('dice-cube').setAttribute('data-value', String(gs.diceValue || 1));
  const isHumanTurn = canLocalUserAct();
  const canRoll = isHumanTurn && gs.phase === 'ROLL' && !appState.isAnimating;
  const diceScene = $('dice-scene');
  if (diceScene) {
    diceScene.classList.toggle('can-roll', canRoll);
    diceScene.setAttribute('aria-disabled', String(!canRoll));
  }

  renderTokens();

  // Check Victory
  if (gs.status === 'finished') {
    showVictoryModal(gs);
  }
}

function renderTokens() {
  const gs = appState.gameState;
  const layer = $('board-tokens');
  layer.innerHTML = '';

  const currentColor = gs.activeColors[gs.turnIndex];
  const isHumanTurn = canLocalUserAct();
  const movableSet =
    isHumanTurn && gs.phase === 'MOVE' && !appState.isAnimating
      ? new Set(getMovableTokens(gs.players[currentColor].tokens, gs.diceValue))
      : new Set();

  // Group tokens by coordinate key to apply clean stacking offsets
  const cellGroups = new Map();
  gs.activeColors.forEach((color) => {
    const p = gs.players[color];
    p.tokens.forEach((step, idx) => {
      const [r, c] = getTokenCoords(color, idx, step);
      const key = `${r.toFixed(2)},${c.toFixed(2)}`;
      if (!cellGroups.has(key)) cellGroups.set(key, []);
      cellGroups.get(key).push({ color, idx, step, r, c });
    });
  });

  cellGroups.forEach((group) => {
    const count = group.length;
    group.forEach((item, stackIdx) => {
      const tokenEl = document.createElement('div');
      tokenEl.className = `token color-${item.color}`;
      tokenEl.id = `token-${item.color}-${item.idx}`;

      const isMovable = item.color === currentColor && movableSet.has(item.idx);
      if (isMovable) {
        tokenEl.classList.add('movable');
        tokenEl.setAttribute('role', 'button');
        tokenEl.setAttribute('tabindex', '0');
        tokenEl.setAttribute('aria-label', `Jalankan pion ${COLOR_LABELS[item.color]} ${item.idx + 1}`);
        tokenEl.addEventListener('click', () => handleTokenClick(item.color, item.idx));
        tokenEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleTokenClick(item.color, item.idx);
          }
        });
      }

      // Compute percentage position on 15x15 grid
      let offsetX = 0;
      let offsetY = 0;
      let scale = 1;
      if (count > 1) {
        const angle = (stackIdx / count) * Math.PI * 2;
        offsetX = Math.cos(angle) * 1.1;
        offsetY = Math.sin(angle) * 1.1;
        scale = 0.82;
      }

      const leftPct = ((item.c + 0.5) / 15) * 100 + offsetX;
      const topPct = ((item.r + 0.5) / 15) * 100 + offsetY;
      tokenEl.style.left = `${leftPct}%`;
      tokenEl.style.top = `${topPct}%`;
      if (scale !== 1) {
        tokenEl.style.width = `calc(var(--board-size) / 15 * ${0.78 * scale})`;
        tokenEl.style.height = `calc(var(--board-size) / 15 * ${0.78 * scale})`;
      }

      const body = document.createElement('div');
      body.className = 'token-body';
      tokenEl.appendChild(body);
      layer.appendChild(tokenEl);
    });
  });
}

function canLocalUserAct() {
  const gs = appState.gameState;
  if (!gs || gs.status !== 'playing') return false;
  const currentColor = gs.activeColors[gs.turnIndex];
  const player = gs.players[currentColor];
  if (player.isBot) return false;
  if (appState.mode === 'online') {
    return player.uid === fbService.uid;
  }
  return true;
}

// ==================== GAME ACTIONS ====================
async function handleRollDice() {
  if (appState.isAnimating || !canLocalUserAct()) return;
  const gs = appState.gameState;
  if (gs.phase !== 'ROLL') return;

  await performDiceRoll();
}

async function performDiceRoll() {
  const gs = appState.gameState;
  appState.isAnimating = true;
  $('dice-scene')?.classList.remove('can-roll');

  const diceEl = $('dice-cube');
  diceEl.classList.add('rolling');
  sound.roll();

  await sleep(appState.settings.fastAnim ? 340 : 580);
  diceEl.classList.remove('rolling');

  const rolled = Math.floor(Math.random() * 6) + 1;
  const result = processDiceRoll(gs, rolled);
  diceEl.setAttribute('data-value', String(rolled));
  showToast(gs.lastEvent);

  appState.isAnimating = false;
  await syncOnlineStateIfNeeded();
  renderGame();

  // Auto-move if only 1 valid move & enabled for human player
  const currentColor = gs.activeColors[gs.turnIndex];
  const currentPlayer = gs.players[currentColor];

  if (result.outcome === 'CAN_MOVE') {
    if (currentPlayer.isBot) {
      await sleep(appState.settings.fastAnim ? 250 : 480);
      const chosen = chooseBotToken(gs, currentColor);
      if (chosen !== null) await performTokenMove(currentColor, chosen);
    } else if (
      appState.settings.autoMove &&
      result.movable.length === 1 &&
      canLocalUserAct()
    ) {
      await sleep(220);
      await performTokenMove(currentColor, result.movable[0]);
    }
  } else {
    // Turn passed to next player; check if next player is Bot
    maybeTriggerBotTurn();
  }
}

async function handleTokenClick(color, tokenIdx) {
  if (appState.isAnimating || !canLocalUserAct()) return;
  const gs = appState.gameState;
  if (gs.phase !== 'MOVE') return;
  if (gs.activeColors[gs.turnIndex] !== color) return;

  await performTokenMove(color, tokenIdx);
}

async function animateTokenSteps(color, tokenIdx, oldStep, newStep) {
  const stepDelay = appState.settings.fastAnim ? 75 : 155;
  const tokenEl = $(`token-${color}-${tokenIdx}`);
  if (tokenEl) {
    tokenEl.classList.remove('movable');
    tokenEl.style.zIndex = '35';
    tokenEl.style.width = '';
    tokenEl.style.height = '';
  }

  if (oldStep === -1) {
    sound.spawn();
    if (tokenEl) {
      const [r, c] = getTokenCoords(color, tokenIdx, 0);
      tokenEl.classList.add('hopping');
      tokenEl.style.left = `${((c + 0.5) / 15) * 100}%`;
      tokenEl.style.top = `${((r + 0.5) / 15) * 100}%`;
      await sleep(stepDelay + 40);
      tokenEl.classList.remove('hopping');
    } else {
      await sleep(stepDelay);
    }
    return;
  }

  for (let s = oldStep + 1; s <= newStep; s++) {
    if (tokenEl) {
      const [r, c] = getTokenCoords(color, tokenIdx, s);
      tokenEl.classList.add('hopping');
      tokenEl.style.left = `${((c + 0.5) / 15) * 100}%`;
      tokenEl.style.top = `${((r + 0.5) / 15) * 100}%`;
    }
    sound.step(s - oldStep - 1);
    await sleep(stepDelay * 0.65);
    if (tokenEl) tokenEl.classList.remove('hopping');
    await sleep(stepDelay * 0.35);
  }
}

async function performTokenMove(color, tokenIdx) {
  const gs = appState.gameState;
  appState.isAnimating = true;

  const oldStep = gs.players[color].tokens[tokenIdx];
  const outcome = executeTokenMove(gs, color, tokenIdx);
  if (!outcome) {
    appState.isAnimating = false;
    return;
  }

  await animateTokenSteps(color, tokenIdx, oldStep, outcome.newStep);

  if (outcome.captured.length > 0) {
    sound.capture();
  } else if (outcome.reachedHome) {
    sound.home();
  } else if (outcome.newStep >= 0 && outcome.newStep <= 50 && SAFE_GLOBAL_INDICES.has(getGlobalIndex(color, outcome.newStep))) {
    sound.safe();
  }
  if (outcome.gameFinished) sound.win();

  showToast(gs.lastEvent);
  appState.isAnimating = false;

  await syncOnlineStateIfNeeded();
  renderGame();

  if (gs.status === 'playing') {
    maybeTriggerBotTurn();
  }
}

async function maybeTriggerBotTurn() {
  const gs = appState.gameState;
  if (!gs || gs.status !== 'playing' || appState.mode !== 'bot') return;
  const currentColor = gs.activeColors[gs.turnIndex];
  const player = gs.players[currentColor];
  if (player.isBot && gs.phase === 'ROLL' && !appState.isAnimating) {
    await sleep(appState.settings.fastAnim ? 300 : 600);
    await performDiceRoll();
  }
}

async function syncOnlineStateIfNeeded() {
  if (appState.mode === 'online' && appState.roomCode) {
    try {
      await fbService.updateGameState(appState.roomCode, appState.gameState);
    } catch (err) {
      showToast('Gagal sinkronisasi Firebase: ' + err.message);
    }
  }
}

function showVictoryModal(gs) {
  const list = $('podium-list');
  list.innerHTML = '';
  const medals = ['🥇 Juara 1', '🥈 Juara 2', '🥉 Juara 3', '🎖️ Juara 4'];
  gs.winners.forEach((color, i) => {
    const p = gs.players[color];
    const row = document.createElement('div');
    row.className = 'podium-row';
    row.innerHTML = `<span>${medals[i] || `#${i + 1}`}</span><span style="color:${COLOR_HEX[color]}">${p.name}</span>`;
    list.appendChild(row);
  });
  openModal('modal-victory');
}

// ==================== LOCAL & BOT SETUP ====================
function openLocalSetup(mode) {
  appState.setupMode = mode;
  const iconSvg =
    mode === 'bot'
      ? '<span class="modal-title-icon bot" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3" stroke="#ffd447"/><circle cx="12" cy="2.5" r="1" fill="#ffd447" stroke="none"/><rect x="4" y="6" width="16" height="13" rx="4" fill="#7dd3fc" fill-opacity="0.16" stroke="#7dd3fc"/><circle cx="9.5" cy="12" r="1.3" fill="#ffd447" stroke="none"/><circle cx="14.5" cy="12" r="1.3" fill="#ffd447" stroke="none"/><path d="M9 15.5h6" stroke="#7dd3fc"/></svg></span>'
      : '<span class="modal-title-icon people" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8.5" r="3.2" fill="#7dd3fc" fill-opacity="0.22" stroke="#7dd3fc"/><path d="M3 19.5a6 6 0 0 1 12 0" stroke="#7dd3fc"/><circle cx="16.5" cy="9.5" r="2.5" fill="#ffd447" fill-opacity="0.24" stroke="#ffd447"/><path d="M16 14.5a4.8 4.8 0 0 1 5 5" stroke="#ffd447"/></svg></span>';
  const titleText = mode === 'bot' ? 'Pengaturan Lawan Bot' : 'Pengaturan Pass &amp; Play';
  $('setup-modal-title').innerHTML = `${iconSvg}<span>${titleText}</span>`;
  appState.localColors = getActiveColors(appState.localPlayerCount);
  renderLocalNameInputs();
  openModal('modal-setup');
}

function renderLocalNameInputs(preserveNames = false) {
  const container = $('local-names-container');
  const existingNames = preserveNames
    ? Array.from(container.querySelectorAll('input')).map((inp) => inp.value)
    : [];
  container.innerHTML = '';

  const count = appState.localPlayerCount;
  if (!appState.localColors || appState.localColors.length !== count) {
    appState.localColors = getActiveColors(count);
  }
  const colors = appState.localColors;
  const myNick = $('input-nickname').value.trim() || 'Pemain 1';

  colors.forEach((color, idx) => {
    const row = document.createElement('div');
    row.className = 'name-row';
    const isBot = appState.setupMode === 'bot' && idx > 0;
    const prevName = existingNames[idx];
    const defaultName =
      prevName !== undefined
        ? isBot && prevName.startsWith('Bot ')
          ? `Bot ${COLOR_LABELS[color]}`
          : prevName
        : idx === 0
        ? myNick
        : isBot
        ? `Bot ${COLOR_LABELS[color]}`
        : `Pemain ${idx + 1}`;

    const swatchesHtml = COLORS.map((c) => {
      const active = c === color ? 'active' : '';
      return `<button type="button" class="color-swatch ${active}" data-row="${idx}" data-color="${c}" style="--swatch:${COLOR_HEX[c]}" title="Pilih warna ${COLOR_LABELS[c]}" aria-label="Pilih warna ${COLOR_LABELS[c]}"></button>`;
    }).join('');

    row.innerHTML = `
      <span class="name-color-pill">
        <span class="slot-dot" style="background:${COLOR_HEX[color]}"></span>
        <span>${COLOR_LABELS[color]}</span>
      </span>
      <input type="text" data-color="${color}" value="${defaultName}" ${isBot ? 'disabled' : ''} maxlength="16" />
      <div class="swatch-group" role="group" aria-label="Pilih warna pion">${swatchesHtml}</div>
      ${isBot ? '<span class="bot-pill">AI</span>' : ''}
    `;
    container.appendChild(row);
  });

  container.querySelectorAll('.color-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rowIdx = Number(btn.dataset.row);
      const picked = btn.dataset.color;
      const current = appState.localColors[rowIdx];
      if (picked === current) return;

      const otherIdx = appState.localColors.indexOf(picked);
      if (otherIdx !== -1) {
        appState.localColors[otherIdx] = current;
      }
      appState.localColors[rowIdx] = picked;
      renderLocalNameInputs(true);
    });
  });
}

function startLocalOrBotGame() {
  const colors = appState.localColors || getActiveColors(appState.localPlayerCount);
  const inputs = $('local-names-container').querySelectorAll('input');
  const playersConfig = colors.map((color, idx) => ({
    color,
    name: inputs[idx].value.trim() || COLOR_LABELS[color],
    isBot: appState.setupMode === 'bot' && idx > 0,
    uid: null,
  }));

  appState.mode = appState.setupMode;
  appState.roomCode = null;
  appState.gameState = createInitialGameState(playersConfig);

  closeModal('modal-setup');
  showScreen('screen-game');
  renderGame();
  showToast('Permainan dimulai!');
}

// ==================== ONLINE MABAR (FIREBASE) ====================
async function handleCreateRoom() {
  const btn = $('btn-create-room');
  const nick = $('input-nickname').value.trim() || 'Host';
  btn.disabled = true;
  btn.textContent = 'Membuat...';
  try {
    const code = await fbService.createRoom(nick);
    enterOnlineRoom(code);
  } catch (err) {
    console.error('Create room error:', err);
    alert(`Gagal membuat room (${err.code || 'error'}): ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.innerHTML =
      '<span class="plus" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span> Buat Room Baru';
  }
}

async function handleJoinRoom() {
  const code = $('input-room-code').value.trim().toUpperCase();
  if (code.length < 4) {
    alert('Masukkan kode room yang valid.');
    return;
  }
  const btn = $('btn-join-room');
  const nick = $('input-nickname').value.trim() || 'Pemain';
  btn.disabled = true;
  btn.textContent = 'Gabung...';
  try {
    await fbService.joinRoom(code, nick);
    enterOnlineRoom(code);
  } catch (err) {
    console.error('Join room error:', err);
    alert(`Gagal gabung room (${err.code || 'error'}): ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Gabung';
  }
}

function enterOnlineRoom(code) {
  appState.mode = 'online';
  appState.roomCode = code;
  $('display-room-code').textContent = code;
  showScreen('screen-room');

  fbService.subscribeRoom(code, (room) => {
    if (!room) {
      alert('Room telah ditutup.');
      leaveToLobby();
      return;
    }
    appState.roomData = room;

    const myName = room.seats?.[fbService.uid]?.name || $('input-nickname').value.trim() || 'Pemain';
    voiceChat.joinRoom(code, fbService.uid, myName);

    // Handle quick emotes
    if (room.emote && room.emote.id !== appState.lastEmoteId) {
      appState.lastEmoteId = room.emote.id;
      showEmoteFeed(`${room.emote.sender}: ${room.emote.msg}`);
      sound.emote();
    }

    if (room.status === 'playing' && room.gameState) {
      const nextGs = room.gameState;
      // RTDB membuang array kosong, pastikan winners selalu array.
      nextGs.winners = nextGs.winners || [];
      if (!$('screen-game').classList.contains('active')) {
        appState.gameState = nextGs;
        showScreen('screen-game');
        renderGame();
      } else {
        applyRemoteGameState(nextGs);
      }
    } else {
      renderWaitingRoom(room);
    }
  });
}

async function applyRemoteGameState(nextGs) {
  if (appState.isAnimating) {
    appState.pendingRemoteState = nextGs;
    return;
  }

  const prevGs = appState.gameState;
  if (!prevGs) {
    appState.gameState = nextGs;
    renderGame();
    return;
  }

  // Detect forward pawn movement from another player
  let moved = null;
  let capturedAny = false;
  for (const color of nextGs.activeColors || []) {
    const prevTokens = prevGs.players?.[color]?.tokens || [];
    const nextTokens = nextGs.players?.[color]?.tokens || [];
    for (let idx = 0; idx < 4; idx++) {
      const prevStep = prevTokens[idx];
      const nextStep = nextTokens[idx];
      if (typeof prevStep === 'number' && typeof nextStep === 'number') {
        if (nextStep > prevStep) {
          moved = { color, idx, fromStep: prevStep, toStep: nextStep };
        } else if (nextStep === -1 && prevStep >= 0) {
          capturedAny = true;
        }
      }
    }
  }

  const diceChanged =
    nextGs.phase === 'MOVE' &&
    (prevGs.phase !== 'MOVE' || nextGs.lastEvent !== prevGs.lastEvent);

  if (diceChanged && !moved) {
    appState.isAnimating = true;
    const diceEl = $('dice-cube');
    diceEl.classList.add('rolling');
    sound.roll();
    await sleep(appState.settings.fastAnim ? 240 : 400);
    diceEl.classList.remove('rolling');
    appState.isAnimating = false;
  }

  if (moved) {
    appState.isAnimating = true;
    await animateTokenSteps(moved.color, moved.idx, moved.fromStep, moved.toStep);
    if (capturedAny) {
      sound.capture();
    } else if (moved.toStep === 57) {
      sound.home();
    } else if (
      moved.toStep >= 0 &&
      moved.toStep <= 50 &&
      SAFE_GLOBAL_INDICES.has(getGlobalIndex(moved.color, moved.toStep))
    ) {
      sound.safe();
    }
    if (nextGs.status === 'finished') sound.win();
    appState.isAnimating = false;
  }

  appState.gameState = nextGs;
  if (nextGs.lastEvent && nextGs.lastEvent !== prevGs.lastEvent) {
    showToast(nextGs.lastEvent);
  }
  renderGame();

  if (appState.pendingRemoteState) {
    const queued = appState.pendingRemoteState;
    appState.pendingRemoteState = null;
    applyRemoteGameState(queued);
  }
}

function renderWaitingRoom(room) {
  const isHost = room.hostUid === fbService.uid;
  $('room-host-controls').classList.toggle('hidden', !isHost);
  $('btn-start-online').classList.toggle('hidden', !isHost);

  document.querySelectorAll('#room-player-count-group .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.count) === (room.maxPlayers || 4));
  });

  const seatsList = Object.values(room.seats || {}).sort((a, b) => a.joinedAt - b.joinedAt);
  const fallbackColors = getActiveColors(Math.max(2, seatsList.length));
  const takenByUid = new Map();
  seatsList.forEach((s, idx) => {
    const c = COLORS.includes(s.color) ? s.color : fallbackColors[idx] || COLORS[idx];
    takenByUid.set(s.uid, c);
  });

  const slotsEl = $('room-slots');
  slotsEl.innerHTML = '';

  const maxP = room.maxPlayers || 4;
  for (let i = 0; i < maxP; i++) {
    const seat = seatsList[i];
    const color = seat ? takenByUid.get(seat.uid) : fallbackColors[i] || COLORS[i];
    const div = document.createElement('div');
    div.className = 'room-slot';
    if (seat) {
      const hostTag = seat.uid === room.hostUid ? ' (Host)' : '';
      const isMe = seat.uid === fbService.uid;
      const swatchHtml = isMe
        ? `<div class="swatch-group" role="group" aria-label="Pilih warna pion">${COLORS.map((c) => {
            const usedByOther = seatsList.some((other) => other.uid !== fbService.uid && takenByUid.get(other.uid) === c);
            const active = c === color ? 'active' : '';
            return `<button type="button" class="color-swatch ${active}" data-room-color="${c}" style="--swatch:${COLOR_HEX[c]}" ${usedByOther ? 'disabled' : ''} title="Pilih warna ${COLOR_LABELS[c]}" aria-label="Pilih warna ${COLOR_LABELS[c]}"></button>`;
          }).join('')}</div>`
        : '';

      div.innerHTML = `
        <div class="slot-left">
          <span class="slot-dot" style="background:${COLOR_HEX[color]}"></span>
          <strong>${seat.name}${hostTag}</strong>
        </div>
        <div class="slot-right">
          ${swatchHtml}
          <span class="slot-badge ${seat.ready ? 'ready' : ''}">${seat.ready ? 'Siap ✓' : 'Menunggu'}</span>
        </div>
      `;
    } else {
      div.innerHTML = `
        <div class="slot-left">
          <span class="slot-dot" style="background:#475569"></span>
          <span style="color:#94a3b8">Slot Kosong</span>
        </div>
        <span class="slot-badge">Terbuka</span>
      `;
    }
    slotsEl.appendChild(div);
  }

  slotsEl.querySelectorAll('[data-room-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      fbService.setSeatColor(appState.roomCode, btn.dataset.roomColor).catch((err) => {
        showToast('Gagal ganti warna: ' + err.message);
      });
    });
  });

  const mySeat = room.seats?.[fbService.uid];
  $('btn-toggle-ready').textContent = mySeat?.ready ? 'Batal Siap' : 'Siap Main';
  $('room-wait-hint').textContent =
    seatsList.length < 2
      ? 'Bagikan kode room ke teman. Minimal 2 pemain untuk mulai.'
      : isHost
      ? 'Semua siap? Klik Mulai Permainan!'
      : 'Menunggu Host memulai permainan...';
}

async function leaveToLobby() {
  voiceChat.leaveRoom();
  updateMicButton(false);
  if (appState.mode === 'online' && appState.roomCode) {
    await fbService.leaveRoom(appState.roomCode);
  }
  appState.roomCode = null;
  appState.roomData = null;
  appState.gameState = null;
  closeModal('modal-victory');
  showScreen('screen-lobby');
}

function updateMicButton(isOn) {
  const micBtn = $('btn-toggle-mic');
  if (!micBtn) return;
  micBtn.classList.toggle('is-mic-on', isOn);
  micBtn.title = isOn ? 'Mic: On (Klik untuk matikan)' : 'Mic: Off (Klik untuk bicara)';
  micBtn.querySelector('.icon-mic-on')?.classList.toggle('hidden', !isOn);
  micBtn.querySelector('.icon-mic-off')?.classList.toggle('hidden', isOn);
}

// ==================== SETTINGS & FIREBASE MODAL ====================
function applySettings() {
  sound.enabled = appState.settings.sound;
  if (!sound.enabled) {
    sound.stopBgm();
  } else if ($('screen-game').classList.contains('active')) {
    sound.startBgm();
  }
  const soundBtn = $('btn-toggle-sound');
  if (soundBtn) {
    soundBtn.classList.toggle('is-muted', !appState.settings.sound);
    soundBtn.title = appState.settings.sound ? 'Suara: On' : 'Suara: Off';
    soundBtn.querySelector('.icon-sound-on')?.classList.toggle('hidden', !appState.settings.sound);
    soundBtn.querySelector('.icon-sound-off')?.classList.toggle('hidden', appState.settings.sound);
  }
  const wrapper = $('board-3d-wrapper');
  wrapper.classList.toggle('tilt-3d', appState.settings.is3D);
  wrapper.classList.toggle('flat-2d', !appState.settings.is3D);
  const modeBtn = $('btn-toggle-3d');
  if (modeBtn) {
    modeBtn.classList.toggle('is-2d', !appState.settings.is3D);
    modeBtn.title = appState.settings.is3D ? 'Mode 3D (klik untuk 2D)' : 'Mode 2D (klik untuk 3D)';
  }
}

// ==================== EVENT WIRING ====================
function init() {
  initSplashScreen();
  buildLudoBoardGrid();
  applySettings();
  // Pre-warm Firebase SDK + anonymous auth in background so Create/Join Room is instant
  fbService.init().catch(() => {});

  const savedNick = localStorage.getItem('ludo_nickname');
  if (savedNick) $('input-nickname').value = savedNick;
  $('input-nickname').addEventListener('change', (e) => {
    localStorage.setItem('ludo_nickname', e.target.value.trim() || 'Pemain 1');
  });

  // Mobile menu toggle
  const mobileMenuBtn = $('btn-mobile-menu');
  const topActions = $('top-actions');
  if (mobileMenuBtn && topActions) {
    mobileMenuBtn.addEventListener('click', () => {
      const isOpen = topActions.classList.toggle('open');
      mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
    });
  }

  // Lightweight interactive 3D board preview (pointer tilt + click-to-roll preview die)
  const boardStage = $('board-stage');
  const previewTilt = $('preview-3d-tilt');
  if (boardStage && previewTilt && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    boardStage.addEventListener('pointermove', (e) => {
      const rect = boardStage.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      previewTilt.style.transform = `rotateY(${(nx * 10).toFixed(1)}deg) rotateX(${(-ny * 8).toFixed(1)}deg)`;
    });
    boardStage.addEventListener('pointerleave', () => {
      previewTilt.style.transform = '';
    });
  }

  const previewDieBtn = $('preview-die-btn');
  const previewCube = $('preview-dice-cube');
  if (previewDieBtn && previewCube) {
    previewDieBtn.addEventListener('click', () => {
      previewCube.classList.add('rolling');
      sound.roll();
      setTimeout(() => {
        previewCube.classList.remove('rolling');
        previewCube.setAttribute('data-value', String(Math.floor(Math.random() * 6) + 1));
      }, 420);
    });
  }

  // Lobby buttons
  $('btn-play-local').addEventListener('click', () => openLocalSetup('local'));
  $('btn-play-bot').addEventListener('click', () => openLocalSetup('bot'));
  $('btn-create-room').addEventListener('click', handleCreateRoom);
  $('btn-join-room').addEventListener('click', handleJoinRoom);

  // Local setup modal
  document.querySelectorAll('#local-count-group .pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#local-count-group .pill-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      appState.localPlayerCount = Number(btn.dataset.count);
      appState.localColors = getActiveColors(appState.localPlayerCount);
      renderLocalNameInputs();
    });
  });
  $('btn-start-local').addEventListener('click', startLocalOrBotGame);

  // Waiting room buttons
  $('btn-copy-code').addEventListener('click', () => {
    navigator.clipboard?.writeText(appState.roomCode || '');
    $('btn-copy-code').textContent = 'Tersalin!';
    setTimeout(() => ($('btn-copy-code').textContent = 'Salin Kode'), 1500);
  });
  $('btn-leave-room').addEventListener('click', leaveToLobby);
  $('btn-toggle-ready').addEventListener('click', async () => {
    const myReady = appState.roomData?.seats?.[fbService.uid]?.ready;
    await fbService.setReady(appState.roomCode, !myReady);
  });
  document.querySelectorAll('#room-player-count-group .pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      fbService.setMaxPlayers(appState.roomCode, Number(btn.dataset.count));
    });
  });
  $('btn-start-online').addEventListener('click', async () => {
    try {
      await fbService.startOnlineGame(appState.roomCode, appState.roomData);
    } catch (err) {
      alert(err.message);
    }
  });

  // Game Arena controls
  $('dice-scene').addEventListener('click', handleRollDice);
  $('dice-scene').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleRollDice();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      return;
    }
    if (e.code === 'Space' && $('screen-game').classList.contains('active')) {
      const activeTag = document.activeElement?.tagName;
      if (activeTag !== 'BUTTON' && activeTag !== 'INPUT') {
        e.preventDefault();
        handleRollDice();
      }
    }
  });
  $('btn-exit-game').addEventListener('click', leaveToLobby);
  $('btn-victory-lobby').addEventListener('click', leaveToLobby);

  $('btn-toggle-3d').addEventListener('click', () => {
    appState.settings.is3D = !appState.settings.is3D;
    $('opt-3d').checked = appState.settings.is3D;
    applySettings();
  });
  $('btn-toggle-sound').addEventListener('click', () => {
    appState.settings.sound = !appState.settings.sound;
    $('opt-sound').checked = appState.settings.sound;
    applySettings();
  });

  voiceChat.onStateChange = (isOn) => updateMicButton(isOn);

  const micBtn = $('btn-toggle-mic');
  if (micBtn) {
    micBtn.addEventListener('click', async () => {
      micBtn.disabled = true;
      try {
        const isOn = await voiceChat.toggleMic();
        updateMicButton(isOn);
        showToast(isOn ? 'Mic aktif!' : 'Mic dimatikan');
      } catch (err) {
        updateMicButton(false);
        showToast('Gagal aktifkan mic: ' + (err.message || 'Izin ditolak'));
      } finally {
        micBtn.disabled = false;
      }
    });
  }

  $('screen-game')?.addEventListener('pointerdown', () => {
    if (appState.mode === 'online') {
      voiceChat.unlockAudio();
    }
  });

  // Emotes Popover
  const emoteToggleBtn = $('btn-emote-toggle');
  const emotePopover = $('emote-popover');
  if (emoteToggleBtn && emotePopover) {
    emoteToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = emotePopover.classList.contains('hidden');
      emotePopover.classList.toggle('hidden', !willOpen);
      emoteToggleBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!emotePopover.classList.contains('hidden') && !e.target.closest('.emote-dock')) {
        emotePopover.classList.add('hidden');
        emoteToggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  document.querySelectorAll('.emote-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const msg = btn.dataset.msg;
      const nick = $('input-nickname').value.trim() || 'Pemain';
      if (emotePopover) {
        emotePopover.classList.add('hidden');
        emoteToggleBtn?.setAttribute('aria-expanded', 'false');
      }
      if (appState.mode === 'online' && appState.roomCode) {
        fbService.sendEmote(appState.roomCode, nick, msg);
      } else {
        showEmoteFeed(`${nick}: ${msg}`);
        sound.emote();
      }
    });
  });

  // Rules & Settings Modals
  $('btn-rules-lobby').addEventListener('click', () => openModal('modal-rules'));
  $('btn-rules-game').addEventListener('click', () => openModal('modal-rules'));
  $('btn-settings-lobby').addEventListener('click', () => openModal('modal-settings'));
  $('btn-settings-game').addEventListener('click', () => openModal('modal-settings'));

  $('opt-sound').addEventListener('change', (e) => {
    appState.settings.sound = e.target.checked;
    applySettings();
  });
  $('opt-3d').addEventListener('change', (e) => {
    appState.settings.is3D = e.target.checked;
    applySettings();
  });
  $('opt-automove').addEventListener('change', (e) => {
    appState.settings.autoMove = e.target.checked;
  });
  $('opt-fast').addEventListener('change', (e) => {
    appState.settings.fastAnim = e.target.checked;
  });

  // Generic modal close buttons & backdrops
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', () => bd.closest('.modal').classList.add('hidden'));
  });
}

init();
