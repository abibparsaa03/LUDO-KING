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
import {
  AVATAR_CATEGORIES,
  AVATAR_LIST,
  DEFAULT_AVATAR_ID,
  renderAvatarSvg,
} from './avatars.js';
import {
  THEME_LIST,
  applyTheme,
  loadSavedThemeId,
} from './themes.js';
import { socialService, ACHIEVEMENT_DEFS } from './social-service.js';
import {
  STICKER_CATEGORIES,
  BUILTIN_STICKERS,
  renderBuiltinStickerSvg,
  getRecentStickers,
  recordRecentSticker,
  getFavoriteStickers,
  toggleFavoriteSticker,
  compressImageFile,
  VoiceNoteRecorder,
} from './stickers.js';

const voiceRecorder = new VoiceNoteRecorder();

// ==================== APP STATE ====================
const appState = {
  activeTab: 'beranda',
  mode: 'local', // 'local' | 'bot' | 'online'
  roomCode: null,
  roomData: null,
  gameState: null,
  pendingRemoteState: null,
  isAnimating: false,
  matchRecorded: false,
  victoryShown: false,
  lastEmoteId: null,
  setupMode: 'local', // 'local' | 'bot'
  localPlayerCount: 2,
  localColors: ['red', 'yellow'],
  leaderboardPeriod: 'global',
  avatarCategory: 'all',
  selectedAvatarId: DEFAULT_AVATAR_ID,
  selectedThemeId: loadSavedThemeId(),
  friendsData: { status: 'idle', message: '', friends: [], incoming: [], outgoing: [] },
  presenceMap: new Map(),
  incomingInvites: [],
  conversations: [],
  conversationsInitialized: false,
  knownLastMsgAt: new Map(),
  chatNotifPeer: null,
  activeChatPeer: null,
  activeConversationId: null,
  pendingMedia: null, // { type: 'image'|'voice', mediaData, durationSec? }
  isRecordingVoice: false,
  stickerCategory: 'all',
  customStickers: [],
  pendingCustomStickerDataUrl: '',
  isMatchmaking: false,
  activeSpeakerUids: new Set(),
  previewPlayer: null,
  sessionBootstrapped: false,
  settings: {
    sound: true,
    music: true,
    musicVolume: 45,
    is3D: true,
    autoMove: true,
    fastAnim: false,
  },
};

const AUDIO_STORAGE_KEY = 'ludo_audio_settings';
const MODE_LABELS = {
  local: 'Pass & Play',
  bot: 'Lawan Komputer',
  online: 'Mabar Online',
};
let preMuteAudioState = { sound: true, music: true };

function loadAudioSettings() {
  try {
    const raw = localStorage.getItem(AUDIO_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (typeof saved.sound === 'boolean') appState.settings.sound = saved.sound;
    if (typeof saved.music === 'boolean') appState.settings.music = saved.music;
    if (Number.isFinite(saved.musicVolume)) {
      appState.settings.musicVolume = Math.max(0, Math.min(100, Math.round(saved.musicVolume)));
    }
  } catch {
    // Ignore malformed localStorage data
  }
}

function saveAudioSettings() {
  try {
    localStorage.setItem(
      AUDIO_STORAGE_KEY,
      JSON.stringify({
        sound: appState.settings.sound,
        music: appState.settings.music,
        musicVolume: appState.settings.musicVolume,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

// ==================== DOM HELPERS ====================
const $ = (id) => document.getElementById(id);

const MOSAIC_COLORS = ['#1b1238', '#e63946', '#3a86ff', '#2dc653', '#ffd23f'];

function buildPixelMosaic(container, itemClass = 'pixel-mosaic-tile') {
  if (!container) return;
  const isMobile = window.innerWidth <= 680;
  const targetSize = isMobile ? 36 : 42;
  const maxCols = isMobile ? 12 : 24;
  const maxRows = isMobile ? 12 : 20;
  const cols = Math.max(8, Math.min(maxCols, Math.ceil(window.innerWidth / targetSize)));
  const rows = Math.max(8, Math.min(maxRows, Math.ceil(window.innerHeight / targetSize)));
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

let appToastTimer = null;
function showAppToast(msg, variant = 'info') {
  const el = $('app-toast');
  if (!el || !msg) return;
  el.textContent = msg;
  el.classList.remove('hidden', 'is-error', 'is-success');
  if (variant === 'error') el.classList.add('is-error');
  if (variant === 'success') el.classList.add('is-success');
  clearTimeout(appToastTimer);
  appToastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function showRoomError(msg) {
  const el = $('room-inline-error');
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = msg;
  el.classList.remove('hidden');
}

function formatRelativeTime(ms) {
  if (!ms) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (diffMin < 1) return 'Baru saja';
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} hari lalu`;
}

let pageTransitionTimer = null;
let pageTransitionClearTimer = null;
// Rev 4: Consistent ~600ms Pixel Wave page transition (respects prefers-reduced-motion)
function playPixelWaveTransition(onMidpoint) {
  const veil = $('page-transition');
  const wipeGrid = $('pixel-wipe-grid');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!veil || !wipeGrid || reduced) {
    onMidpoint?.();
    return;
  }

  buildPixelMosaic(wipeGrid, 'pixel-wipe-block');
  clearTimeout(pageTransitionTimer);
  clearTimeout(pageTransitionClearTimer);
  veil.classList.remove('is-clearing');
  veil.classList.add('is-active');
  void wipeGrid.offsetWidth;
  veil.classList.add('is-covering');

  pageTransitionTimer = setTimeout(() => {
    onMidpoint?.();
    veil.classList.remove('is-covering');
    veil.classList.add('is-clearing');
  }, 280);

  pageTransitionClearTimer = setTimeout(() => {
    veil.classList.remove('is-active', 'is-clearing');
  }, 600);
}

function showScreen(screenId, withTransition = true) {
  const target = $(screenId);
  if (!target) return;
  const current = document.querySelector('.screen.active');
  const isSwitch = Boolean(current && current.id !== screenId);

  const applySwap = () => {
    document.querySelectorAll('.screen').forEach((el) => {
      el.classList.remove('active', 'screen-entering');
    });
    target.classList.add('active');

    if (screenId === 'screen-game') {
      document.body.classList.add('in-play-screen');
      sound.startBgm();
    } else if (screenId === 'screen-room' || screenId === 'screen-auth') {
      document.body.classList.add('in-play-screen');
      sound.stopBgm();
    } else {
      document.body.classList.remove('in-play-screen');
      sound.stopBgm();
    }
  };

  if (isSwitch && withTransition) {
    playPixelWaveTransition(applySwap);
  } else {
    applySwap();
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
  setTimeout(dismiss, reduced ? 80 : 1450);
}

function openModal(modalId) {
  $(modalId)?.classList.remove('hidden');
}

function closeModal(modalId) {
  $(modalId)?.classList.add('hidden');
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

// ==================== 4-TAB NAVIGATION ====================
function switchTab(tabId) {
  const valid = ['beranda', 'peringkat', 'teman', 'profil'];
  const next = valid.includes(tabId) ? tabId : 'beranda';
  if (appState.activeTab === next && $(`tab-${next}`)?.classList.contains('active')) {
    return;
  }

  const applyTab = () => {
    appState.activeTab = next;
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${next}`);
    });

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === next;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (next === 'peringkat') {
      refreshLeaderboard();
    } else if (next === 'teman') {
      refreshFriends();
    } else if (next === 'profil') {
      renderProfileView();
    }

    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  playPixelWaveTransition(applyTab);
}

// ==================== PROFILE, AVATAR & THEME RENDERING ====================
function syncProfileUI() {
  const p = socialService.profile;
  const stats = p.stats || {};
  const avatarId = p.avatar?.avatarId || DEFAULT_AVATAR_ID;
  const played = stats.matchesPlayed || 0;
  const wins = stats.wins || 0;
  const losses = stats.losses || 0;
  const xp = stats.xp || 0;
  const level = stats.level || 1;
  const winRate = played > 0 ? Math.round((wins / played) * 100) : 0;

  // Beranda summary
  const homeAvatar = $('home-avatar-box');
  if (homeAvatar) homeAvatar.innerHTML = renderAvatarSvg(avatarId, 42);
  if ($('home-player-name')) $('home-player-name').textContent = p.username || 'Pemain 1';
  if ($('home-player-id')) $('home-player-id').textContent = p.playerId || 'LK-0000';
  if ($('home-player-level')) $('home-player-level').textContent = String(level);
  if ($('home-wins-count')) $('home-wins-count').textContent = String(wins);
  if ($('home-xp-count')) $('home-xp-count').textContent = String(xp);
  if ($('friends-my-id')) $('friends-my-id').textContent = p.playerId || 'LK-0000';

  // My rank card summary
  if ($('rank-my-avatar')) $('rank-my-avatar').innerHTML = renderAvatarSvg(avatarId, 42);
  if ($('rank-my-name')) $('rank-my-name').textContent = p.username || 'Pemain 1';
  if ($('rank-my-sub')) $('rank-my-sub').textContent = `${wins} Menang | ${xp} XP`;
  if ($('rank-my-wr')) $('rank-my-wr').textContent = `${winRate}% WR`;

  // Profile header & stats
  if ($('profile-avatar-preview')) $('profile-avatar-preview').innerHTML = renderAvatarSvg(appState.selectedAvatarId || avatarId, 72);
  if ($('profile-display-name')) $('profile-display-name').textContent = p.username || 'Pemain 1';
  if ($('profile-player-id')) $('profile-player-id').textContent = p.playerId || 'LK-0000';
  const profInput = $('input-profile-username');
  if (profInput && document.activeElement !== profInput) {
    profInput.value = p.username || 'Pemain 1';
  }

  if ($('stat-level')) $('stat-level').textContent = String(level);
  if ($('stat-xp-next')) $('stat-xp-next').textContent = `${xp % 100} / 100 XP`;
  if ($('stat-wins')) $('stat-wins').textContent = String(wins);
  if ($('stat-played')) $('stat-played').textContent = `${played} main`;
  if ($('stat-losses')) $('stat-losses').textContent = String(losses);
  if ($('stat-winrate')) $('stat-winrate').textContent = `${winRate}%`;

  renderHomeLastMatch();
  renderAchievements();
  renderProfileHistory();
}

function renderProfileView() {
  appState.selectedAvatarId = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
  appState.selectedThemeId = socialService.profile.preferences?.themeId || loadSavedThemeId();
  syncProfileUI();
  renderAvatarPicker();
  renderThemePicker();
}

function renderAvatarPicker() {
  const catGroup = $('avatar-category-group');
  const grid = $('avatar-picker-grid');
  if (!catGroup || !grid) return;

  catGroup.innerHTML = '';
  AVATAR_CATEGORIES.forEach((cat) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${appState.avatarCategory === cat.id ? ' active' : ''}`;
    btn.textContent = cat.label;
    btn.addEventListener('click', () => {
      appState.avatarCategory = cat.id;
      renderAvatarPicker();
    });
    catGroup.appendChild(btn);
  });

  grid.innerHTML = '';
  const filtered =
    appState.avatarCategory === 'all'
      ? AVATAR_LIST
      : AVATAR_LIST.filter((a) => a.category === appState.avatarCategory);

  filtered.forEach((av) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `avatar-option${appState.selectedAvatarId === av.id ? ' selected' : ''}`;
    btn.setAttribute('aria-pressed', String(appState.selectedAvatarId === av.id));

    const box = document.createElement('span');
    box.className = 'avatar-box avatar-md';
    box.innerHTML = renderAvatarSvg(av.id, 42);

    const nameSpan = document.createElement('span');
    nameSpan.textContent = av.name;

    btn.appendChild(box);
    btn.appendChild(nameSpan);
    btn.addEventListener('click', () => {
      appState.selectedAvatarId = av.id;
      if ($('profile-avatar-preview')) {
        $('profile-avatar-preview').innerHTML = renderAvatarSvg(av.id, 72);
      }
      renderAvatarPicker();
    });
    grid.appendChild(btn);
  });
}

function renderThemePicker() {
  const grid = $('theme-picker-grid');
  if (!grid) return;
  grid.innerHTML = '';

  THEME_LIST.forEach((theme) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `theme-option${appState.selectedThemeId === theme.id ? ' selected' : ''}`;
    btn.setAttribute('aria-pressed', String(appState.selectedThemeId === theme.id));

    const swatches = document.createElement('div');
    swatches.className = 'theme-swatches';
    theme.swatches.forEach((hex) => {
      const i = document.createElement('i');
      i.style.background = hex;
      swatches.appendChild(i);
    });

    const title = document.createElement('strong');
    title.textContent = theme.name;

    const note = document.createElement('small');
    note.textContent = theme.note;

    btn.appendChild(swatches);
    btn.appendChild(title);
    btn.appendChild(note);

    btn.addEventListener('click', () => {
      appState.selectedThemeId = theme.id;
      // Live preview immediately
      applyTheme(theme.id, false);
      renderThemePicker();
    });
    grid.appendChild(btn);
  });
}

function renderAchievements() {
  const list = $('achievements-list');
  const countChip = $('achievement-count');
  if (!list) return;
  const owned = new Set(socialService.profile.achievements || []);
  if (countChip) countChip.textContent = `${owned.size}/${ACHIEVEMENT_DEFS.length}`;

  list.innerHTML = '';
  ACHIEVEMENT_DEFS.forEach((def) => {
    const unlocked = owned.has(def.id);
    const card = document.createElement('div');
    card.className = `ach-item${unlocked ? ' unlocked' : ''}`;

    const head = document.createElement('div');
    head.className = 'ach-head';
    const title = document.createElement('strong');
    title.textContent = def.title;
    const status = document.createElement('span');
    status.className = 'ach-status';
    status.textContent = unlocked ? 'TERBUKA' : 'TERKUNCI';
    head.appendChild(title);
    head.appendChild(status);

    const desc = document.createElement('p');
    desc.textContent = def.desc;

    card.appendChild(head);
    card.appendChild(desc);
    list.appendChild(card);
  });
}

function buildHistoryRow(item) {
  const row = document.createElement('div');
  row.className = 'list-row';

  const left = document.createElement('div');
  left.className = 'list-row-meta';
  const title = document.createElement('strong');
  const modeName = MODE_LABELS[item.mode] || item.mode;
  title.textContent = `${modeName} (${item.playersCount || 2} Pemain)`;
  const sub = document.createElement('small');
  sub.textContent = `Peringkat #${item.rank} | +${item.xpEarned || 0} XP | ${formatRelativeTime(item.playedAtMs)}`;
  left.appendChild(title);
  left.appendChild(sub);

  const badge = document.createElement('span');
  badge.className = `slot-badge${item.rank === 1 ? ' ready' : ''}`;
  badge.textContent = item.rank === 1 ? 'Menang' : `Juara ${item.rank}`;

  row.appendChild(left);
  row.appendChild(badge);
  return row;
}

function renderHomeLastMatch() {
  const container = $('home-last-match');
  if (!container) return;
  container.innerHTML = '';
  const latest = socialService.history.slice(0, 2);
  if (latest.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent = 'Belum ada pertandingan selesai. Mulai main untuk mencatat riwayat dan XP.';
    container.appendChild(p);
    return;
  }
  latest.forEach((item) => container.appendChild(buildHistoryRow(item)));
}

function renderProfileHistory() {
  const container = $('profile-history-list');
  if (!container) return;
  container.innerHTML = '';
  if (socialService.history.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent = 'Belum ada pertandingan yang tercatat.';
    container.appendChild(p);
    return;
  }
  socialService.history.slice(0, 8).forEach((item) => container.appendChild(buildHistoryRow(item)));
}

// ==================== LEADERBOARD ====================
async function refreshLeaderboard() {
  const listEl = $('leaderboard-list');
  const noticeEl = $('leaderboard-notice');
  const titleEl = $('leaderboard-list-title');
  if (!listEl) return;

  const periodLabels = {
    global: 'Klasemen Global',
    weekly: 'Klasemen Mingguan',
    monthly: 'Klasemen Bulanan',
  };
  if (titleEl) titleEl.textContent = periodLabels[appState.leaderboardPeriod] || 'Klasemen Global';

  listEl.innerHTML = '';
  const loading = document.createElement('p');
  loading.className = 'empty-hint';
  loading.textContent = 'Memuat data peringkat...';
  listEl.appendChild(loading);

  const res = await socialService.fetchLeaderboard(appState.leaderboardPeriod);
  if (noticeEl) {
    if (res.status !== 'ready' && res.message) {
      noticeEl.textContent = res.message;
      noticeEl.classList.remove('hidden');
    } else {
      noticeEl.classList.add('hidden');
    }
  }

  listEl.innerHTML = '';
  if (res.rows.length === 0) {
    if ($('my-rank-pos')) $('my-rank-pos').textContent = '-';
    const empty = document.createElement('p');
    empty.className = 'empty-hint';
    empty.textContent =
      res.status === 'ready'
        ? 'Belum ada pemain yang masuk peringkat pada periode ini. Selesaikan 1 pertandingan untuk tampil di klasemen.'
        : 'Papan peringkat online menunggu aktivasi Cloud Firestore di Firebase Console.';
    listEl.appendChild(empty);
    return;
  }

  let myRankIdx = -1;
  res.rows.forEach((row, idx) => {
    if (row.uid === fbService.uid) myRankIdx = idx + 1;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lb-row${row.uid === fbService.uid ? ' is-me' : ''}`;

    const left = document.createElement('div');
    left.className = 'list-row-left';

    const rankNum = document.createElement('span');
    rankNum.className = 'lb-rank-num';
    rankNum.textContent = `#${idx + 1}`;

    const avBox = document.createElement('span');
    avBox.className = 'avatar-box avatar-sm';
    avBox.innerHTML = renderAvatarSvg(row.avatarId, 32);

    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const name = document.createElement('strong');
    name.textContent = row.username + (row.uid === fbService.uid ? ' (Kamu)' : '');
    const sub = document.createElement('small');
    sub.textContent = `Lv.${row.level} | ${row.wins} Menang | ${row.winRate}% WR`;
    meta.appendChild(name);
    meta.appendChild(sub);

    left.appendChild(rankNum);
    left.appendChild(avBox);
    left.appendChild(meta);

    const right = document.createElement('div');
    right.className = 'lb-right';
    const xpEl = document.createElement('strong');
    xpEl.textContent = `${row.xp} XP`;
    const idEl = document.createElement('small');
    idEl.textContent = row.playerId;
    right.appendChild(xpEl);
    right.appendChild(idEl);

    btn.appendChild(left);
    btn.appendChild(right);
    btn.addEventListener('click', () => openPlayerPreviewModal(row));
    listEl.appendChild(btn);
  });

  if ($('my-rank-pos')) {
    $('my-rank-pos').textContent = myRankIdx > 0 ? `#${myRankIdx}` : '-';
  }
}

function openPlayerPreviewModal(player) {
  appState.previewPlayer = player;
  if ($('preview-player-title')) $('preview-player-title').textContent = player.username || 'Pemain';
  const body = $('preview-player-body');
  if (body) {
    body.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'preview-profile-box';

    const head = document.createElement('div');
    head.className = 'preview-profile-head';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-md';
    av.innerHTML = renderAvatarSvg(player.avatarId, 42);
    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = player.username;
    const small = document.createElement('small');
    small.textContent = `${player.playerId} | Level ${player.level || 1}`;
    meta.appendChild(strong);
    meta.appendChild(small);
    head.appendChild(av);
    head.appendChild(meta);

    const statsGrid = document.createElement('div');
    statsGrid.className = 'preview-profile-stats';
    [
      { label: 'Menang', val: String(player.wins || 0) },
      { label: 'XP', val: String(player.xp || 0) },
      { label: 'Win Rate', val: `${player.winRate || 0}%` },
    ].forEach((s) => {
      const card = document.createElement('div');
      card.className = 'preview-stat-mini';
      const v = document.createElement('strong');
      v.textContent = s.val;
      const l = document.createElement('small');
      l.textContent = s.label;
      card.appendChild(v);
      card.appendChild(l);
      statsGrid.appendChild(card);
    });

    box.appendChild(head);
    box.appendChild(statsGrid);
    body.appendChild(box);
  }

  const addBtn = $('btn-preview-add-friend');
  if (addBtn) {
    const alreadyFriend = appState.friendsData.friends.some((f) => f.uid === player.uid);
    const isMe = player.uid === fbService.uid;
    addBtn.classList.toggle('hidden', isMe || alreadyFriend || socialService.firestoreStatus !== 'ready');
  }
  openModal('modal-player-preview');
}

// ==================== FRIENDS, PRESENCE & INVITES ====================
function updateFriendBadges() {
  const myUid = fbService.uid;
  const unreadChats = (appState.conversations || []).reduce(
    (sum, c) => sum + (Number(c.unreadBy?.[myUid]) || 0),
    0
  );
  const totalNotif =
    (appState.friendsData.incoming?.length || 0) +
    (appState.incomingInvites?.length || 0) +
    unreadChats;

  ['badge-teman-desktop', 'badge-teman-mobile'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.textContent = String(totalNotif);
    el.classList.toggle('hidden', totalNotif === 0);
  });

  const chatBadge = $('chat-unread-count');
  if (chatBadge) {
    chatBadge.textContent = String(unreadChats);
    chatBadge.classList.toggle('hidden', unreadChats === 0);
  }
}

function renderIncomingInvites() {
  const invites = appState.incomingInvites || [];
  updateFriendBadges();

  const homeBanner = $('home-invites-banner');
  const homeList = $('home-invites-list');
  const homeCount = $('home-invites-count');
  const tabCard = $('friends-invites-card');
  const tabList = $('friends-invites-list');

  if (homeCount) homeCount.textContent = String(invites.length);
  if (homeBanner) homeBanner.classList.toggle('hidden', invites.length === 0);
  if (tabCard) tabCard.classList.toggle('hidden', invites.length === 0);

  const fillList = (container) => {
    if (!container) return;
    container.innerHTML = '';
    invites.forEach((inv) => {
      const row = document.createElement('div');
      row.className = 'list-row';

      const left = document.createElement('div');
      left.className = 'list-row-left';
      const av = document.createElement('span');
      av.className = 'avatar-box avatar-sm';
      av.innerHTML = renderAvatarSvg(inv.fromAvatarId, 32);
      const meta = document.createElement('div');
      meta.className = 'list-row-meta';
      const title = document.createElement('strong');
      title.textContent = `${inv.fromName || 'Teman'} mengajak mabar`;
      const sub = document.createElement('small');
      const minsLeft = inv.expiresAt ? Math.max(1, Math.ceil((inv.expiresAt - Date.now()) / 60000)) : null;
      sub.textContent = minsLeft
        ? `Kode Room: ${inv.roomCode} | Berlaku ~${minsLeft} mnt`
        : `Kode Room: ${inv.roomCode}`;
      meta.appendChild(title);
      meta.appendChild(sub);
      left.appendChild(av);
      left.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'list-row-actions';
      const btnJoin = document.createElement('button');
      btnJoin.type = 'button';
      btnJoin.className = 'button button-gold btn-xs';
      btnJoin.textContent = 'Gabung';
      btnJoin.addEventListener('click', async () => {
        try {
          await fbService.dismissRoomInvite(inv.id);
          const nick = socialService.profile.username || 'Pemain';
          const avatarId = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
          await fbService.joinRoom(inv.roomCode, nick, avatarId);
          enterOnlineRoom(inv.roomCode);
        } catch (err) {
          showAppToast(err.message || 'Gagal bergabung ke room undangan.', 'error');
        }
      });

      const btnDismiss = document.createElement('button');
      btnDismiss.type = 'button';
      btnDismiss.className = 'button button-dark btn-xs';
      btnDismiss.textContent = 'Tolak';
      btnDismiss.addEventListener('click', () => {
        fbService.dismissRoomInvite(inv.id).catch(() => {});
      });

      actions.appendChild(btnJoin);
      actions.appendChild(btnDismiss);
      row.appendChild(left);
      row.appendChild(actions);
      container.appendChild(row);
    });
  };

  fillList(homeList);
  fillList(tabList);
}

async function refreshFriends() {
  const listEl = $('friends-list');
  const noticeEl = $('friends-notice');
  if (listEl) {
    listEl.innerHTML = '';
    const loading = document.createElement('p');
    loading.className = 'empty-hint';
    loading.textContent = 'Memuat daftar teman...';
    listEl.appendChild(loading);
  }

  const data = await socialService.loadFriendsData();
  appState.friendsData = data;

  if (noticeEl) {
    if (data.status !== 'ready' && data.message) {
      noticeEl.textContent = data.message;
      noticeEl.classList.remove('hidden');
    } else {
      noticeEl.classList.add('hidden');
    }
  }

  // Subscribe live presence in RTDB for each friend
  fbService.clearPresenceSubscriptions();
  data.friends.forEach((f) => {
    fbService.subscribePresence(f.uid, (p) => {
      appState.presenceMap.set(f.uid, p);
      renderFriendsListUI();
      renderHomeOnlineFriends();
    });
  });

  renderFriendRequestsUI();
  renderFriendsListUI();
  renderHomeOnlineFriends();
  updateFriendBadges();
}

function renderFriendRequestsUI() {
  const card = $('friend-requests-card');
  const list = $('friend-requests-list');
  if (!card || !list) return;

  const incoming = appState.friendsData.incoming || [];
  const outgoing = appState.friendsData.outgoing || [];
  const total = incoming.length + outgoing.length;
  card.classList.toggle('hidden', total === 0);
  list.innerHTML = '';

  incoming.forEach((req) => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const left = document.createElement('div');
    left.className = 'list-row-left';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-sm';
    av.innerHTML = renderAvatarSvg(req.fromAvatarId, 32);
    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = req.fromName || 'Pemain';
    const small = document.createElement('small');
    small.textContent = 'Permintaan teman masuk';
    meta.appendChild(strong);
    meta.appendChild(small);
    left.appendChild(av);
    left.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'list-row-actions';
    const btnAcc = document.createElement('button');
    btnAcc.type = 'button';
    btnAcc.className = 'button button-gold btn-xs';
    btnAcc.textContent = 'Terima';
    btnAcc.addEventListener('click', async () => {
      try {
        await socialService.acceptFriendRequest(req);
        showAppToast(`${req.fromName || 'Pemain'} kini menjadi temanmu.`, 'success');
        refreshFriends();
      } catch (err) {
        showAppToast(err.message || 'Gagal menerima permintaan.', 'error');
      }
    });

    const btnDec = document.createElement('button');
    btnDec.type = 'button';
    btnDec.className = 'button button-dark btn-xs';
    btnDec.textContent = 'Tolak';
    btnDec.addEventListener('click', async () => {
      await socialService.declineOrCancelRequest(req.id).catch(() => {});
      refreshFriends();
    });

    actions.appendChild(btnAcc);
    actions.appendChild(btnDec);
    row.appendChild(left);
    row.appendChild(actions);
    list.appendChild(row);
  });

  outgoing.forEach((req) => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const left = document.createElement('div');
    left.className = 'list-row-left';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-sm';
    av.innerHTML = renderAvatarSvg(req.toAvatarId, 32);
    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = req.toName || 'Pemain';
    const small = document.createElement('small');
    small.textContent = 'Menunggu konfirmasi';
    meta.appendChild(strong);
    meta.appendChild(small);
    left.appendChild(av);
    left.appendChild(meta);

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'button button-dark btn-xs';
    btnCancel.textContent = 'Batalkan';
    btnCancel.addEventListener('click', async () => {
      await socialService.declineOrCancelRequest(req.id).catch(() => {});
      refreshFriends();
    });

    row.appendChild(left);
    row.appendChild(btnCancel);
    list.appendChild(row);
  });
}

function getPresenceInfo(uid) {
  const p = appState.presenceMap.get(uid);
  if (!p || p.state === 'offline') return { cls: 'offline', text: 'Offline' };
  if (p.state === 'in_room' && p.roomCode) return { cls: 'in_room', text: `Di Room ${p.roomCode}` };
  return { cls: 'online', text: 'Online' };
}

function renderFriendsListUI() {
  const listEl = $('friends-list');
  const countEl = $('friends-total-count');
  if (!listEl) return;

  const friends = appState.friendsData.friends || [];
  if (countEl) countEl.textContent = String(friends.length);
  listEl.innerHTML = '';

  if (friends.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-hint';
    empty.textContent =
      appState.friendsData.status === 'ready'
        ? 'Belum ada teman. Gunakan kolom pencarian di atas dengan username atau Player ID.'
        : 'Daftar teman akan tersedia setelah Cloud Firestore diaktifkan di Firebase Console.';
    listEl.appendChild(empty);
    return;
  }

  friends.forEach((friend) => {
    const presence = getPresenceInfo(friend.uid);
    const row = document.createElement('div');
    row.className = 'friend-card-row';

    const left = document.createElement('div');
    left.className = 'list-row-left';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-sm';
    av.innerHTML = renderAvatarSvg(friend.avatarId, 32);

    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = friend.username || 'Teman';
    const small = document.createElement('small');
    const dot = document.createElement('span');
    dot.className = `presence-dot ${presence.cls}`;
    small.appendChild(dot);
    small.appendChild(document.createTextNode(`${presence.text} | ${friend.playerId || ''}`));
    meta.appendChild(strong);
    meta.appendChild(small);
    left.appendChild(av);
    left.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'list-row-actions';
    const btnChat = document.createElement('button');
    btnChat.type = 'button';
    btnChat.className = 'button button-dark btn-xs';
    btnChat.textContent = 'Chat';
    btnChat.addEventListener('click', () => openPrivateChat(friend));

    const btnInvite = document.createElement('button');
    btnInvite.type = 'button';
    btnInvite.className = 'button button-gold btn-xs';
    btnInvite.textContent = 'Undang';
    btnInvite.addEventListener('click', () => inviteFriendToRoom(friend));

    const btnRemove = document.createElement('button');
    btnRemove.type = 'button';
    btnRemove.className = 'button button-dark btn-xs';
    btnRemove.textContent = 'Hapus';
    btnRemove.addEventListener('click', async () => {
      await socialService.removeFriend(friend.uid).catch(() => {});
      showAppToast(`${friend.username || 'Teman'} dihapus dari daftar teman.`);
      refreshFriends();
    });

    actions.appendChild(btnChat);
    actions.appendChild(btnInvite);
    actions.appendChild(btnRemove);
    row.appendChild(left);
    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

// ==================== REAL-TIME CHAT NOTIFICATION (REV 5) ====================
let chatNotifTimer = null;
function showChatNotification(peer, previewText) {
  const banner = $('chat-notif-banner');
  if (!banner || !peer) return;
  appState.chatNotifPeer = peer;
  if ($('chat-notif-avatar')) $('chat-notif-avatar').innerHTML = renderAvatarSvg(peer.avatarId, 32);
  if ($('chat-notif-sender')) $('chat-notif-sender').textContent = peer.username || 'Teman';
  if ($('chat-notif-text')) $('chat-notif-text').textContent = previewText || 'Pesan baru masuk';
  banner.classList.remove('hidden');
  sound.notify();
  clearTimeout(chatNotifTimer);
  chatNotifTimer = setTimeout(() => {
    banner.classList.add('hidden');
  }, 5500);
}

function handleConversationsSnapshot(conversations) {
  const myUid = fbService.uid;
  appState.conversations = conversations || [];

  if (!appState.conversationsInitialized) {
    appState.conversations.forEach((c) => {
      appState.knownLastMsgAt.set(c.id, Number(c.lastMessageAtMs) || 0);
    });
    appState.conversationsInitialized = true;
  } else {
    appState.conversations.forEach((c) => {
      const prevAt = appState.knownLastMsgAt.get(c.id) || 0;
      const nextAt = Number(c.lastMessageAtMs) || 0;
      if (nextAt > prevAt) {
        appState.knownLastMsgAt.set(c.id, nextAt);
        const isChatOpen =
          appState.activeConversationId === c.id &&
          !$('modal-private-chat')?.classList.contains('hidden');
        if (c.lastSenderId && c.lastSenderId !== myUid && !isChatOpen) {
          const peerUid = (c.participants || []).find((u) => u !== myUid);
          const peerInfo = c.participantInfo?.[peerUid] || {};
          const friendFallback = (appState.friendsData.friends || []).find((f) => f.uid === peerUid);
          if (peerUid) {
            showChatNotification(
              {
                uid: peerUid,
                username: peerInfo.username || friendFallback?.username || 'Teman',
                avatarId: peerInfo.avatarId || friendFallback?.avatarId || DEFAULT_AVATAR_ID,
              },
              c.lastMessage || 'Pesan baru'
            );
          }
        }
      }
    });
  }

  renderConversationsList();
}

// ==================== PRIVATE CHAT 1-ON-1 & MULTIMEDIA (REV 2 & 10) ====================
function renderConversationsList() {
  const container = $('conversations-list');
  if (!container) return;
  container.innerHTML = '';

  const myUid = fbService.uid;
  const list = appState.conversations || [];
  updateFriendBadges();

  if (list.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent = 'Belum ada percakapan. Klik tombol Chat pada daftar teman untuk mulai mengobrol.';
    container.appendChild(p);
    return;
  }

  list.forEach((conv) => {
    const peerUid = (conv.participants || []).find((u) => u !== myUid);
    if (!peerUid) return;
    const peerInfo = conv.participantInfo?.[peerUid] || {};
    const friendFallback = (appState.friendsData.friends || []).find((f) => f.uid === peerUid);
    const peer = {
      uid: peerUid,
      username: peerInfo.username || friendFallback?.username || 'Teman',
      avatarId: peerInfo.avatarId || friendFallback?.avatarId || DEFAULT_AVATAR_ID,
    };
    const unread = Number(conv.unreadBy?.[myUid]) || 0;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-row';

    const left = document.createElement('div');
    left.className = 'list-row-left';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-sm';
    av.innerHTML = renderAvatarSvg(peer.avatarId, 32);

    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = peer.username;
    const small = document.createElement('small');
    const preview = conv.lastMessage
      ? (conv.lastSenderId === myUid ? `Kamu: ${conv.lastMessage}` : conv.lastMessage)
      : 'Belum ada pesan';
    small.textContent = `${preview} | ${formatRelativeTime(conv.lastMessageAtMs)}`;
    meta.appendChild(strong);
    meta.appendChild(small);

    left.appendChild(av);
    left.appendChild(meta);

    const right = document.createElement('div');
    right.className = 'list-row-actions';
    if (unread > 0) {
      const pill = document.createElement('span');
      pill.className = 'unread-pill';
      pill.textContent = String(unread);
      right.appendChild(pill);
    }

    btn.appendChild(left);
    btn.appendChild(right);
    btn.addEventListener('click', () => openPrivateChat(peer));
    container.appendChild(btn);
  });
}

async function openPrivateChat(peer) {
  if (!peer?.uid) return;
  if (socialService.firestoreStatus !== 'ready') {
    showAppToast('Private Chat memerlukan Cloud Firestore yang aktif.', 'error');
    return;
  }

  appState.activeChatPeer = peer;
  if ($('chat-modal-title')) $('chat-modal-title').textContent = peer.username || 'Teman';
  if ($('chat-peer-avatar')) $('chat-peer-avatar').innerHTML = renderAvatarSvg(peer.avatarId, 32);

  const msgBox = $('private-chat-messages');
  if (msgBox) {
    msgBox.innerHTML = '';
    const loading = document.createElement('p');
    loading.className = 'empty-hint';
    loading.textContent = 'Memuat percakapan...';
    msgBox.appendChild(loading);
  }
  openModal('modal-private-chat');

  try {
    const convId = await socialService.ensureConversation(peer);
    appState.activeConversationId = convId;
    socialService.subscribeMessages(convId, (messages) => {
      renderPrivateMessages(messages);
      if (!$('modal-private-chat')?.classList.contains('hidden')) {
        socialService.markConversationRead(convId);
      }
    });
    $('input-private-chat')?.focus();
  } catch (err) {
    if (msgBox) {
      msgBox.innerHTML = '';
      const errP = document.createElement('p');
      errP.className = 'empty-hint';
      errP.textContent = err.message || 'Gagal membuka percakapan.';
      msgBox.appendChild(errP);
    }
  }
}

function renderPrivateMessages(messages) {
  const msgBox = $('private-chat-messages');
  if (!msgBox) return;
  msgBox.innerHTML = '';

  if (!messages || messages.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-hint';
    empty.textContent = 'Belum ada pesan. Sapa temanmu untuk memulai obrolan!';
    msgBox.appendChild(empty);
    return;
  }

  const myUid = fbService.uid;
  const activeConv = (appState.conversations || []).find((c) => c.id === appState.activeConversationId);
  const peerUid = appState.activeChatPeer?.uid;
  const peerReadAt = Number(activeConv?.lastReadAtMs?.[peerUid]) || 0;

  messages.forEach((m) => {
    const isMine = m.senderId === myUid;
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble${isMine ? ' is-mine' : ''}`;
    const msgType = m.type || 'text';

    if (msgType === 'image' && m.mediaData) {
      const photoBtn = document.createElement('button');
      photoBtn.type = 'button';
      photoBtn.className = 'chat-photo-btn';
      photoBtn.setAttribute('aria-label', 'Lihat foto lebih besar');
      const img = document.createElement('img');
      img.className = 'chat-photo-thumb';
      img.src = m.mediaData;
      img.alt = 'Foto pesan';
      img.loading = 'lazy';
      photoBtn.appendChild(img);
      photoBtn.addEventListener('click', () => {
        if ($('lightbox-img')) $('lightbox-img').src = m.mediaData;
        openModal('modal-image-lightbox');
      });
      bubble.appendChild(photoBtn);
      if (m.text) {
        const cap = document.createElement('p');
        cap.className = 'chat-bubble-text';
        cap.style.marginTop = '6px';
        cap.textContent = m.text;
        bubble.appendChild(cap);
      }
    } else if (msgType === 'voice' && m.mediaData) {
      const wrap = document.createElement('div');
      wrap.className = 'chat-voice-player';
      const lbl = document.createElement('small');
      lbl.textContent = `Voice Note (0:${String(m.durationSec || 1).padStart(2, '0')})`;
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = m.mediaData;
      wrap.appendChild(lbl);
      wrap.appendChild(audio);
      bubble.appendChild(wrap);
    } else if (msgType === 'sticker') {
      const stkWrap = document.createElement('div');
      stkWrap.className = 'chat-sticker-msg';
      if (m.stickerId) {
        stkWrap.innerHTML = renderBuiltinStickerSvg(m.stickerId, 86);
      } else if (m.mediaData) {
        const img = document.createElement('img');
        img.src = m.mediaData;
        img.alt = 'Stiker kustom';
        img.loading = 'lazy';
        stkWrap.appendChild(img);
      }
      bubble.appendChild(stkWrap);
    } else {
      const textP = document.createElement('p');
      textP.className = 'chat-bubble-text';
      textP.textContent = m.text || '';
      bubble.appendChild(textP);
    }

    const meta = document.createElement('span');
    meta.className = 'chat-bubble-meta';
    const timeStr = formatRelativeTime(m.createdAtMs);
    const readTag = isMine ? (peerReadAt >= (m.createdAtMs || 0) ? ' | Dibaca' : ' | Terkirim') : '';
    meta.textContent = `${timeStr}${readTag}`;

    bubble.appendChild(meta);
    msgBox.appendChild(bubble);
  });

  msgBox.scrollTop = msgBox.scrollHeight;
}

function clearPendingChatMedia() {
  voiceRecorder.stopAndDiscard();
  appState.isRecordingVoice = false;
  appState.pendingMedia = null;
  $('btn-chat-voice')?.classList.remove('is-recording');
  const box = $('chat-media-preview');
  if (box) {
    box.innerHTML = '';
    box.classList.add('hidden');
  }
}

function renderPendingChatMedia() {
  const box = $('chat-media-preview');
  if (!box) return;
  box.innerHTML = '';

  if (appState.isRecordingVoice) {
    box.classList.remove('hidden');
    const lbl = document.createElement('strong');
    lbl.id = 'voice-rec-timer';
    lbl.textContent = 'Merekam 0:00 / 0:15';
    const actions = document.createElement('div');
    actions.className = 'chat-preview-actions';

    const btnStop = document.createElement('button');
    btnStop.type = 'button';
    btnStop.className = 'button button-gold btn-xs';
    btnStop.textContent = 'Stop';
    btnStop.addEventListener('click', stopVoiceRecordingForPreview);

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'button button-dark btn-xs';
    btnCancel.textContent = 'Batal';
    btnCancel.addEventListener('click', clearPendingChatMedia);

    actions.appendChild(btnStop);
    actions.appendChild(btnCancel);
    box.appendChild(lbl);
    box.appendChild(actions);
    return;
  }

  const pending = appState.pendingMedia;
  if (!pending) {
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  if (pending.type === 'image') {
    const img = document.createElement('img');
    img.src = pending.mediaData;
    img.alt = 'Pratinjau foto';
    box.appendChild(img);
  } else if (pending.type === 'voice') {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = pending.mediaData;
    box.appendChild(audio);
  }

  const actions = document.createElement('div');
  actions.className = 'chat-preview-actions';
  const btnSend = document.createElement('button');
  btnSend.type = 'button';
  btnSend.className = 'button button-gold btn-xs';
  btnSend.textContent = 'Kirim';
  btnSend.addEventListener('click', async () => {
    if (!appState.activeChatPeer || !appState.pendingMedia) return;
    btnSend.disabled = true;
    btnSend.textContent = 'Mengirim...';
    try {
      const caption = $('input-private-chat')?.value.trim() || '';
      await socialService.sendPrivateMessage(appState.activeChatPeer, {
        ...appState.pendingMedia,
        text: pending.type === 'image' ? caption : '',
      });
      if (pending.type === 'image' && $('input-private-chat')) $('input-private-chat').value = '';
      clearPendingChatMedia();
    } catch (err) {
      btnSend.disabled = false;
      btnSend.textContent = 'Coba Lagi';
      showAppToast(err.message || 'Gagal mengirim media.', 'error');
    }
  });

  const btnCancel = document.createElement('button');
  btnCancel.type = 'button';
  btnCancel.className = 'button button-dark btn-xs';
  btnCancel.textContent = 'Batal';
  btnCancel.addEventListener('click', clearPendingChatMedia);

  actions.appendChild(btnSend);
  actions.appendChild(btnCancel);
  box.appendChild(actions);
}

async function stopVoiceRecordingForPreview() {
  try {
    const res = await voiceRecorder.stop();
    appState.isRecordingVoice = false;
    $('btn-chat-voice')?.classList.remove('is-recording');
    appState.pendingMedia = {
      type: 'voice',
      mediaData: res.dataUrl,
      durationSec: res.durationSec,
    };
    renderPendingChatMedia();
  } catch (err) {
    clearPendingChatMedia();
    showAppToast(err.message || 'Rekaman gagal diproses.', 'error');
  }
}

function renderStickerDrawer() {
  const catGroup = $('sticker-category-group');
  const grid = $('sticker-picker-grid');
  if (!catGroup || !grid) return;

  catGroup.innerHTML = '';
  STICKER_CATEGORIES.forEach((cat) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${appState.stickerCategory === cat.id ? ' active' : ''}`;
    btn.textContent = cat.label;
    btn.addEventListener('click', () => {
      appState.stickerCategory = cat.id;
      renderStickerDrawer();
    });
    catGroup.appendChild(btn);
  });

  grid.innerHTML = '';
  const favSet = new Set(getFavoriteStickers());
  const recentIds = getRecentStickers();

  if (appState.stickerCategory === 'custom') {
    if (appState.customStickers.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty-hint';
      p.style.gridColumn = '1 / -1';
      p.textContent = 'Belum ada stiker kustom. Tekan "+ Buat" untuk membuat stiker dari foto.';
      grid.appendChild(p);
      return;
    }
    appState.customStickers.forEach((stk) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sticker-tile';
      const img = document.createElement('img');
      img.src = stk.dataUrl;
      img.alt = stk.label || 'Stiker kustom';
      btn.appendChild(img);
      btn.addEventListener('click', async () => {
        if (!appState.activeChatPeer) return;
        try {
          await socialService.sendPrivateMessage(appState.activeChatPeer, {
            type: 'sticker',
            mediaData: stk.dataUrl,
          });
          $('chat-sticker-drawer')?.classList.add('hidden');
          $('btn-chat-sticker')?.setAttribute('aria-expanded', 'false');
        } catch (err) {
          showAppToast(err.message || 'Gagal mengirim stiker.', 'error');
        }
      });
      grid.appendChild(btn);
    });
    return;
  }

  let items = BUILTIN_STICKERS;
  if (appState.stickerCategory === 'recent') {
    items = recentIds.map((id) => BUILTIN_STICKERS.find((s) => s.id === id)).filter(Boolean);
  } else if (appState.stickerCategory === 'fav') {
    items = BUILTIN_STICKERS.filter((s) => favSet.has(s.id));
  } else if (appState.stickerCategory !== 'all') {
    items = BUILTIN_STICKERS.filter((s) => s.category === appState.stickerCategory);
  }

  if (items.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.style.gridColumn = '1 / -1';
    p.textContent = 'Belum ada stiker pada kategori ini.';
    grid.appendChild(p);
    return;
  }

  items.forEach((stk) => {
    const tile = document.createElement('div');
    tile.className = 'sticker-tile';

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.style.cssText = 'background:transparent;border:0;padding:0;width:100%;display:grid;place-items:center;';
    sendBtn.setAttribute('aria-label', `Kirim stiker ${stk.name}`);
    sendBtn.innerHTML = renderBuiltinStickerSvg(stk.id, 54);
    sendBtn.addEventListener('click', async () => {
      if (!appState.activeChatPeer) return;
      try {
        recordRecentSticker(stk.id);
        await socialService.sendPrivateMessage(appState.activeChatPeer, {
          type: 'sticker',
          stickerId: stk.id,
        });
        $('chat-sticker-drawer')?.classList.add('hidden');
        $('btn-chat-sticker')?.setAttribute('aria-expanded', 'false');
      } catch (err) {
        showAppToast(err.message || 'Gagal mengirim stiker.', 'error');
      }
    });

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'sticker-fav-btn';
    favBtn.setAttribute('aria-label', favSet.has(stk.id) ? 'Hapus dari favorit' : 'Simpan ke favorit');
    favBtn.textContent = favSet.has(stk.id) ? '★' : '☆';
    favBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFavoriteSticker(stk.id);
      renderStickerDrawer();
    });

    tile.appendChild(sendBtn);
    tile.appendChild(favBtn);
    grid.appendChild(tile);
  });
}

function closePrivateChat() {
  clearPendingChatMedia();
  $('chat-sticker-drawer')?.classList.add('hidden');
  $('btn-chat-sticker')?.setAttribute('aria-expanded', 'false');
  socialService.unsubscribeMessages();
  appState.activeChatPeer = null;
  appState.activeConversationId = null;
  closeModal('modal-private-chat');
}

// ==================== QUICK MATCHMAKING ====================
function setMatchmakingUI(searching, text = 'Mencari lawan online...') {
  appState.isMatchmaking = searching;
  const banner = $('matchmaking-banner');
  const statusText = $('matchmaking-status-text');
  const btn = $('btn-quick-match');
  if (banner) banner.classList.toggle('hidden', !searching);
  if (statusText) statusText.textContent = text;
  if (btn) btn.disabled = searching;
}

async function handleStartMatchmaking() {
  showRoomError('');
  const nick = socialService.profile.username || 'Pemain';
  const avatarId = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
  setMatchmakingUI(true, 'Mencari lawan online...');
  try {
    const res = await fbService.startMatchmaking({
      playerName: nick,
      avatarId,
      onMatched: async (roomCode) => {
        setMatchmakingUI(false);
        try {
          await fbService.joinRoom(roomCode, nick, avatarId);
          showAppToast(`Lawan ditemukan! Masuk ke Room ${roomCode}.`, 'success');
          enterOnlineRoom(roomCode);
        } catch (err) {
          showRoomError(err.message || 'Gagal masuk ke room matchmaking.');
        }
      },
    });
    if (res.matched && res.roomCode) {
      setMatchmakingUI(false);
      showAppToast(`Lawan ditemukan! Room ${res.roomCode} dibuat.`, 'success');
      enterOnlineRoom(res.roomCode);
    }
  } catch (err) {
    setMatchmakingUI(false);
    showRoomError(`Matchmaking gagal: ${err.message}`);
    showAppToast(`Matchmaking gagal: ${err.message}`, 'error');
  }
}

async function handleCancelMatchmaking() {
  await fbService.cancelMatchmaking().catch(() => {});
  setMatchmakingUI(false);
}

function updateSpeakerHuds() {
  const gs = appState.gameState;
  COLORS.forEach((color) => {
    const hud = $(`hud-${color}`);
    if (!hud) return;
    const uid = gs?.players?.[color]?.uid;
    const speaking = Boolean(uid && appState.activeSpeakerUids.has(uid));
    hud.classList.toggle('is-speaking', speaking);
  });
}

function renderHomeOnlineFriends() {
  const container = $('home-online-friends');
  if (!container) return;
  container.innerHTML = '';

  const onlineFriends = (appState.friendsData.friends || []).filter((f) => {
    const info = getPresenceInfo(f.uid);
    return info.cls !== 'offline';
  });

  if (onlineFriends.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent =
      appState.friendsData.friends?.length > 0
        ? 'Belum ada teman yang sedang online saat ini.'
        : 'Belum ada teman online. Tambah teman di tab Teman untuk mulai mabar cepat.';
    container.appendChild(p);
    return;
  }

  onlineFriends.slice(0, 3).forEach((friend) => {
    const presence = getPresenceInfo(friend.uid);
    const row = document.createElement('div');
    row.className = 'list-row';
    const left = document.createElement('div');
    left.className = 'list-row-left';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-sm';
    av.innerHTML = renderAvatarSvg(friend.avatarId, 32);
    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = friend.username;
    const small = document.createElement('small');
    const dot = document.createElement('span');
    dot.className = `presence-dot ${presence.cls}`;
    small.appendChild(dot);
    small.appendChild(document.createTextNode(presence.text));
    meta.appendChild(strong);
    meta.appendChild(small);
    left.appendChild(av);
    left.appendChild(meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'button button-gold btn-xs';
    btn.textContent = 'Undang';
    btn.addEventListener('click', () => inviteFriendToRoom(friend));

    row.appendChild(left);
    row.appendChild(btn);
    container.appendChild(row);
  });
}

async function inviteFriendToRoom(friend) {
  try {
    let code = appState.roomCode;
    const nick = socialService.profile.username || 'Host';
    const avatarId = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
    if (!code) {
      code = await fbService.createRoom(nick, avatarId);
      enterOnlineRoom(code);
    }
    await fbService.sendRoomInvite(friend.uid, {
      fromName: nick,
      fromAvatarId: avatarId,
      roomCode: code,
    });
    showAppToast(`Undangan room ${code} terkirim ke ${friend.username}.`, 'success');
  } catch (err) {
    showAppToast(err.message || 'Gagal mengirim undangan room.', 'error');
  }
}

function openInviteFriendsModal() {
  const list = $('invite-friends-modal-list');
  const summary = $('invite-room-summary');
  if (summary) {
    summary.textContent = appState.roomCode
      ? `Undang teman masuk ke Room ${appState.roomCode} secara realtime.`
      : 'Pilih teman untuk langsung membuat room dan mengirim undangan.';
  }
  if (!list) return;
  list.innerHTML = '';

  const friends = appState.friendsData.friends || [];
  if (friends.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent =
      appState.friendsData.status === 'ready'
        ? 'Kamu belum memiliki teman. Tambahkan teman terlebih dahulu di tab Teman, atau bagikan Kode Room 6 karakter secara langsung.'
        : 'Daftar teman membutuhkan Cloud Firestore aktif. Kamu tetap bisa langsung membagikan Kode Room 6 karakter ke teman.';
    list.appendChild(p);
    openModal('modal-invite-friends');
    return;
  }

  friends.forEach((friend) => {
    const presence = getPresenceInfo(friend.uid);
    const row = document.createElement('div');
    row.className = 'friend-card-row';
    const left = document.createElement('div');
    left.className = 'list-row-left';
    const av = document.createElement('span');
    av.className = 'avatar-box avatar-sm';
    av.innerHTML = renderAvatarSvg(friend.avatarId, 32);
    const meta = document.createElement('div');
    meta.className = 'list-row-meta';
    const strong = document.createElement('strong');
    strong.textContent = friend.username;
    const small = document.createElement('small');
    const dot = document.createElement('span');
    dot.className = `presence-dot ${presence.cls}`;
    small.appendChild(dot);
    small.appendChild(document.createTextNode(presence.text));
    meta.appendChild(strong);
    meta.appendChild(small);
    left.appendChild(av);
    left.appendChild(meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'button button-gold btn-xs';
    btn.textContent = 'Undang';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      await inviteFriendToRoom(friend);
      btn.textContent = 'Terkirim';
      closeModal('modal-invite-friends');
    });

    row.appendChild(left);
    row.appendChild(btn);
    list.appendChild(row);
  });

  openModal('modal-invite-friends');
}

// ==================== BOARD GRID BUILDER ====================
function buildLudoBoardGrid() {
  const container = $('board-cells');
  container.innerHTML = '';

  const trackMap = new Map();
  MAIN_TRACK.forEach(([r, c], idx) => trackMap.set(`${r},${c}`, idx));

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

  const home = document.createElement('div');
  home.className = 'home-center';
  container.appendChild(home);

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

      if (r === 7 && c >= 1 && c <= 5) cell.classList.add('path-red');
      else if (c === 7 && r >= 1 && r <= 5) cell.classList.add('path-green');
      else if (r === 7 && c >= 9 && c <= 13) cell.classList.add('path-yellow');
      else if (c === 7 && r >= 9 && r <= 13) cell.classList.add('path-blue');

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

// ==================== RENDERING GAME ====================
const COLOR_DEFAULT_AVATAR = {
  red: 'gamer_red',
  green: 'frog_green',
  blue: 'knight_blue',
  yellow: 'crown_gold',
};

function renderGame() {
  const gs = appState.gameState;
  if (!gs) return;

  const currentColor = gs.activeColors[gs.turnIndex];
  const currentPlayer = gs.players[currentColor];

  $('turn-dot').style.background = COLOR_HEX[currentColor];
  $('turn-text').textContent = `Giliran ${currentPlayer.name} (${COLOR_LABELS[currentColor]})`;

  const micBtn = $('btn-toggle-mic');
  if (appState.mode === 'online' && appState.roomCode) {
    $('game-room-badge').classList.remove('hidden');
    $('game-room-code').textContent = appState.roomCode;
    micBtn?.classList.remove('hidden');
  } else {
    $('game-room-badge').classList.add('hidden');
    micBtn?.classList.add('hidden');
  }

  COLORS.forEach((color) => {
    const hud = $(`hud-${color}`);
    const p = gs.players[color];
    const avatarEl = $(`avatar-${color}`);
    if (!p) {
      hud.classList.add('inactive-seat');
      hud.classList.remove('active-turn');
      $(`name-${color}`).textContent = 'Kosong';
      $(`sub-${color}`).textContent = '-';
      $(`status-${color}`).textContent = 'Tidak aktif';
      $(`rank-${color}`).textContent = '';
      if (avatarEl) avatarEl.innerHTML = '';
      return;
    }

    hud.classList.remove('inactive-seat');
    hud.classList.toggle('active-turn', color === currentColor && gs.status === 'playing');
    $(`name-${color}`).textContent = p.name + (p.isBot ? ' (BOT)' : '');
    $(`sub-${color}`).textContent = `${p.finishedCount}/4 Selesai`;
    $(`rank-${color}`).textContent = p.rank ? `#${p.rank}` : '';

    if (avatarEl) {
      const avId = p.avatarId || (p.isBot ? 'bot_steel' : COLOR_DEFAULT_AVATAR[color] || DEFAULT_AVATAR_ID);
      if (avatarEl.dataset.avatarId !== avId) {
        avatarEl.dataset.avatarId = avId;
        avatarEl.innerHTML = renderAvatarSvg(avId, 34);
      }
    }

    if (p.rank) {
      $(`status-${color}`).textContent = `Selesai Juara ${p.rank}!`;
    } else if (color === currentColor) {
      $(`status-${color}`).textContent =
        gs.phase === 'ROLL' ? 'Lempar dadu...' : 'Pilih pion!';
    } else {
      $(`status-${color}`).textContent = 'Menunggu';
    }
  });

  $('dice-cube').setAttribute('data-value', String(gs.diceValue || 1));
  const isHumanTurn = canLocalUserAct();
  const canRoll = isHumanTurn && gs.phase === 'ROLL' && !appState.isAnimating;
  const diceScene = $('dice-scene');
  if (diceScene) {
    diceScene.classList.toggle('can-roll', canRoll);
    diceScene.setAttribute('aria-disabled', String(!canRoll));
  }

  renderTokens();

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
        tokenEl.dataset.sound = 'none';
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

function triggerDiceBounce() {
  const scene = $('dice-scene');
  if (!scene || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  scene.classList.remove('landing');
  void scene.offsetWidth;
  scene.classList.add('landing');
  setTimeout(() => scene.classList.remove('landing'), 380);
}

async function triggerCaptureFx(capturedEntries) {
  if (!capturedEntries || capturedEntries.length === 0) return;
  const fxLayer = $('board-fx-layer');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  sound.capture();
  sound.capturedSad();

  if (reduced) return;

  for (const item of capturedEntries) {
    const tokenEl = $(`token-${item.color}-${item.tokenIdx}`);
    const [impactR, impactC] = item.fromCoords || getTokenCoords(item.color, item.tokenIdx, item.prevStep ?? 0);
    if (fxLayer && Number.isFinite(impactR) && Number.isFinite(impactC)) {
      const burst = document.createElement('div');
      burst.className = 'capture-burst';
      burst.style.left = `${((impactC + 0.5) / 15) * 100}%`;
      burst.style.top = `${((impactR + 0.5) / 15) * 100}%`;
      fxLayer.appendChild(burst);
      setTimeout(() => burst.remove(), 480);
    }

    if (tokenEl) {
      const [baseR, baseC] = getTokenCoords(item.color, item.tokenIdx, -1);
      tokenEl.classList.add('captured-return');
      tokenEl.style.left = `${((baseC + 0.5) / 15) * 100}%`;
      tokenEl.style.top = `${((baseR + 0.5) / 15) * 100}%`;
    }
  }
  await sleep(420);
}

function spawnVictoryConfetti() {
  const host = $('victory-confetti');
  if (!host || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  host.innerHTML = '';
  const palette = ['#ffd23f', '#e63946', '#2dc653', '#3a86ff', '#ffffff'];
  for (let i = 0; i < 24; i++) {
    const p = document.createElement('span');
    p.className = 'confetti-piece';
    p.style.left = `${(i * 4.2 + (i % 3) * 1.5) % 96}%`;
    p.style.background = palette[i % palette.length];
    p.style.animationDelay = `${(i % 6) * 120}ms`;
    host.appendChild(p);
  }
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
  triggerDiceBounce();
  showToast(gs.lastEvent);

  appState.isAnimating = false;
  await syncOnlineStateIfNeeded();
  renderGame();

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
    const impactCoords = getTokenCoords(color, tokenIdx, outcome.newStep);
    await triggerCaptureFx(
      outcome.captured.map((c) => ({ ...c, fromCoords: impactCoords }))
    );
  } else if (outcome.reachedHome) {
    sound.home();
  } else if (outcome.newStep >= 0 && outcome.newStep <= 50 && SAFE_GLOBAL_INDICES.has(getGlobalIndex(color, outcome.newStep))) {
    sound.safe();
  }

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

function resolveLocalPlayerRank(gs) {
  if (!gs?.winners?.length) return null;
  if (appState.mode === 'online') {
    const myColor = gs.activeColors.find((c) => gs.players[c]?.uid === fbService.uid);
    if (!myColor) return null;
    const idx = gs.winners.indexOf(myColor);
    return idx >= 0 ? idx + 1 : gs.activeColors.length;
  }
  // In bot or local mode, seat 0 is the primary local player
  const primaryColor = gs.activeColors[0];
  const idx = gs.winners.indexOf(primaryColor);
  return idx >= 0 ? idx + 1 : gs.activeColors.length;
}

function showVictoryModal(gs) {
  const list = $('podium-list');
  list.innerHTML = '';

  gs.winners.forEach((color, i) => {
    const p = gs.players[color];
    const row = document.createElement('div');
    row.className = 'podium-row';

    const left = document.createElement('span');
    left.textContent = `#${i + 1} Juara ${i + 1}`;

    const right = document.createElement('span');
    right.style.color = COLOR_HEX[color];
    right.textContent = p?.name || COLOR_LABELS[color];

    row.appendChild(left);
    row.appendChild(right);
    list.appendChild(row);
  });

  const myRank = resolveLocalPlayerRank(gs);
  const titleEl = $('victory-modal-title');
  if (titleEl) {
    titleEl.textContent = myRank === 1 ? 'Selamat! Kamu Menang!' : 'Permainan Selesai!';
  }

  if (!appState.victoryShown) {
    appState.victoryShown = true;
    sound.win();
    spawnVictoryConfetti();
  }

  const xpNote = $('victory-xp-note');
  if (!appState.matchRecorded) {
    appState.matchRecorded = true;
    if (myRank) {
      socialService
        .recordMatchResult({
          mode: appState.mode,
          rank: myRank,
          playersCount: gs.activeColors.length,
        })
        .then((entry) => {
          syncProfileUI();
          if (xpNote && entry) {
            xpNote.textContent = `Peringkat #${entry.rank} | +${entry.xpEarned} XP ditambahkan ke Profil.`;
            xpNote.classList.remove('hidden');
          }
        })
        .catch(() => {});
    }
  }

  openModal('modal-victory');
}

// ==================== LOCAL & BOT SETUP ====================
function openLocalSetup(mode) {
  appState.setupMode = mode;
  const titleEl = $('setup-modal-title');
  if (titleEl) {
    titleEl.textContent = mode === 'bot' ? 'Pengaturan Lawan Komputer' : 'Pengaturan Pass & Play';
  }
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
  const myNick = socialService.profile.username || 'Pemain 1';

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

    const pill = document.createElement('span');
    pill.className = 'name-color-pill';
    const dot = document.createElement('span');
    dot.className = 'slot-dot';
    dot.style.background = COLOR_HEX[color];
    const lbl = document.createElement('span');
    lbl.textContent = COLOR_LABELS[color];
    pill.appendChild(dot);
    pill.appendChild(lbl);

    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.color = color;
    input.value = defaultName;
    input.maxLength = 16;
    if (isBot) input.disabled = true;

    const swatchGroup = document.createElement('div');
    swatchGroup.className = 'swatch-group';
    swatchGroup.setAttribute('role', 'group');
    swatchGroup.setAttribute('aria-label', 'Pilih warna pion');

    COLORS.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch${c === color ? ' active' : ''}`;
      btn.style.setProperty('--swatch', COLOR_HEX[c]);
      btn.title = `Pilih warna ${COLOR_LABELS[c]}`;
      btn.setAttribute('aria-label', `Pilih warna ${COLOR_LABELS[c]}`);
      btn.addEventListener('click', () => {
        const current = appState.localColors[idx];
        if (c === current) return;
        const otherIdx = appState.localColors.indexOf(c);
        if (otherIdx !== -1) appState.localColors[otherIdx] = current;
        appState.localColors[idx] = c;
        renderLocalNameInputs(true);
      });
      swatchGroup.appendChild(btn);
    });

    row.appendChild(pill);
    row.appendChild(input);
    row.appendChild(swatchGroup);

    if (isBot) {
      const botPill = document.createElement('span');
      botPill.className = 'bot-pill';
      botPill.textContent = 'AI';
      row.appendChild(botPill);
    }

    container.appendChild(row);
  });
}

function startLocalOrBotGame() {
  const colors = appState.localColors || getActiveColors(appState.localPlayerCount);
  const inputs = $('local-names-container').querySelectorAll('input');
  const myAvatar = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
  const playersConfig = colors.map((color, idx) => {
    const isBot = appState.setupMode === 'bot' && idx > 0;
    return {
      color,
      name: inputs[idx].value.trim() || COLOR_LABELS[color],
      avatarId: idx === 0 ? myAvatar : isBot ? 'bot_steel' : COLOR_DEFAULT_AVATAR[color],
      isBot,
      uid: null,
    };
  });

  appState.mode = appState.setupMode;
  appState.roomCode = null;
  appState.matchRecorded = false;
  appState.victoryShown = false;
  $('victory-xp-note')?.classList.add('hidden');
  appState.gameState = createInitialGameState(playersConfig);

  closeModal('modal-setup');
  showScreen('screen-game');
  renderGame();
  showToast('Permainan dimulai!');
}

// ==================== ONLINE MABAR (FIREBASE) ====================
async function handleCreateRoom(openInviteAfter = false) {
  showRoomError('');
  const btn = $('btn-create-room');
  const nick = socialService.profile.username || 'Host';
  const avatarId = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
  btn.disabled = true;
  btn.textContent = 'Membuat...';
  try {
    const code = await fbService.createRoom(nick, avatarId);
    enterOnlineRoom(code);
    if (openInviteAfter) {
      openInviteFriendsModal();
    }
  } catch (err) {
    console.error('Create room error:', err);
    showRoomError(`Gagal membuat room: ${err.message}`);
    showAppToast(`Gagal membuat room: ${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML =
      '<span class="plus" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span> Buat Room Baru';
  }
}

async function handleJoinRoom() {
  showRoomError('');
  const code = $('input-room-code').value.trim().toUpperCase();
  if (code.length < 4) {
    showRoomError('Masukkan kode room minimal 4 karakter.');
    return;
  }
  const btn = $('btn-join-room');
  const nick = socialService.profile.username || 'Pemain';
  const avatarId = socialService.profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
  btn.disabled = true;
  btn.textContent = 'Gabung...';
  try {
    await fbService.joinRoom(code, nick, avatarId);
    enterOnlineRoom(code);
  } catch (err) {
    console.error('Join room error:', err);
    showRoomError(err.message || 'Gagal bergabung ke room.');
    showAppToast(err.message || 'Gagal bergabung ke room.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Gabung';
  }
}

function enterOnlineRoom(code) {
  appState.mode = 'online';
  appState.roomCode = code;
  appState.matchRecorded = false;
  appState.victoryShown = false;
  $('victory-xp-note')?.classList.add('hidden');
  $('display-room-code').textContent = code;
  showScreen('screen-room');

  fbService.subscribeRoom(code, (room) => {
    if (!room) {
      showAppToast('Room telah ditutup.', 'error');
      leaveToLobby();
      return;
    }
    appState.roomData = room;

    const myName = room.seats?.[fbService.uid]?.name || socialService.profile.username || 'Pemain';
    voiceChat.joinRoom(code, fbService.uid, myName);

    if (room.emote && room.emote.id !== appState.lastEmoteId) {
      appState.lastEmoteId = room.emote.id;
      showEmoteFeed(`${room.emote.sender}: ${room.emote.msg}`);
      sound.emote();
    }

    if (room.status === 'playing' && room.gameState) {
      const nextGs = room.gameState;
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

  let moved = null;
  const capturedList = [];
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
          capturedList.push({
            color,
            tokenIdx: idx,
            prevStep,
            fromCoords: getTokenCoords(color, idx, prevStep),
          });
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
    diceEl.setAttribute('data-value', String(nextGs.diceValue || 1));
    triggerDiceBounce();
    appState.isAnimating = false;
  }

  if (moved) {
    appState.isAnimating = true;
    await animateTokenSteps(moved.color, moved.idx, moved.fromStep, moved.toStep);
    if (capturedList.length > 0) {
      await triggerCaptureFx(capturedList);
    } else if (moved.toStep === 56) {
      sound.home();
    } else if (
      moved.toStep >= 0 &&
      moved.toStep <= 50 &&
      SAFE_GLOBAL_INDICES.has(getGlobalIndex(moved.color, moved.toStep))
    ) {
      sound.safe();
    }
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

      const left = document.createElement('div');
      left.className = 'slot-left';

      const avBox = document.createElement('span');
      avBox.className = 'avatar-box avatar-sm';
      avBox.innerHTML = renderAvatarSvg(seat.avatarId || COLOR_DEFAULT_AVATAR[color], 32);

      const dot = document.createElement('span');
      dot.className = 'slot-dot';
      dot.style.background = COLOR_HEX[color];

      const nameEl = document.createElement('strong');
      nameEl.textContent = `${seat.name || 'Pemain'}${hostTag}`;

      left.appendChild(avBox);
      left.appendChild(dot);
      left.appendChild(nameEl);

      const right = document.createElement('div');
      right.className = 'slot-right';

      if (isMe) {
        const swatchGroup = document.createElement('div');
        swatchGroup.className = 'swatch-group';
        swatchGroup.setAttribute('role', 'group');
        swatchGroup.setAttribute('aria-label', 'Pilih warna pion');

        COLORS.forEach((c) => {
          const usedByOther = seatsList.some((other) => other.uid !== fbService.uid && takenByUid.get(other.uid) === c);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `color-swatch${c === color ? ' active' : ''}`;
          btn.style.setProperty('--swatch', COLOR_HEX[c]);
          btn.disabled = usedByOther;
          btn.title = `Pilih warna ${COLOR_LABELS[c]}`;
          btn.setAttribute('aria-label', `Pilih warna ${COLOR_LABELS[c]}`);
          btn.addEventListener('click', () => {
            fbService.setSeatColor(appState.roomCode, c).catch((err) => {
              showAppToast('Gagal ganti warna: ' + err.message, 'error');
            });
          });
          swatchGroup.appendChild(btn);
        });
        right.appendChild(swatchGroup);
      }

      const badge = document.createElement('span');
      badge.className = `slot-badge${seat.ready ? ' ready' : ''}`;
      badge.textContent = seat.ready ? 'Siap' : 'Menunggu';
      right.appendChild(badge);

      div.appendChild(left);
      div.appendChild(right);
    } else {
      const left = document.createElement('div');
      left.className = 'slot-left';
      const dot = document.createElement('span');
      dot.className = 'slot-dot';
      dot.style.background = 'var(--line)';
      const emptyLabel = document.createElement('span');
      emptyLabel.style.color = 'var(--muted)';
      emptyLabel.textContent = 'Slot Kosong';
      left.appendChild(dot);
      left.appendChild(emptyLabel);

      const badge = document.createElement('span');
      badge.className = 'slot-badge';
      badge.textContent = 'Terbuka';

      div.appendChild(left);
      div.appendChild(badge);
    }

    slotsEl.appendChild(div);
  }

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
    await fbService.leaveRoom(appState.roomCode).catch(() => {});
  }
  appState.roomCode = null;
  appState.roomData = null;
  appState.gameState = null;
  appState.victoryShown = false;
  appState.matchRecorded = false;
  $('game-more-popover')?.classList.add('hidden');
  $('btn-game-more')?.setAttribute('aria-expanded', 'false');
  closeModal('modal-victory');
  closeModal('modal-invite-friends');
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

// ==================== SETTINGS ====================
function applySettings() {
  sound.enabled = appState.settings.sound;
  sound.setMusicEnabled(appState.settings.music);
  sound.setMusicVolume(appState.settings.musicVolume / 100);

  if (!appState.settings.music) {
    sound.stopBgm();
  } else if ($('screen-game').classList.contains('active')) {
    sound.startBgm();
  }

  const optSound = $('opt-sound');
  if (optSound) optSound.checked = appState.settings.sound;
  const optMusic = $('opt-music');
  if (optMusic) optMusic.checked = appState.settings.music;
  const optMusicVol = $('opt-music-volume');
  if (optMusicVol) optMusicVol.value = String(appState.settings.musicVolume);
  const volLabel = $('music-volume-label');
  if (volLabel) volLabel.textContent = `${appState.settings.musicVolume}%`;

  const anyAudioOn = appState.settings.sound || appState.settings.music;
  const soundBtn = $('btn-toggle-sound');
  if (soundBtn) {
    soundBtn.classList.toggle('is-muted', !anyAudioOn);
    soundBtn.title = anyAudioOn ? 'Suara & Musik: On' : 'Suara & Musik: Off';
    soundBtn.querySelector('.icon-sound-on')?.classList.toggle('hidden', !anyAudioOn);
    soundBtn.querySelector('.icon-sound-off')?.classList.toggle('hidden', anyAudioOn);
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

// ==================== SESSION BOOTSTRAP (REV 12) ====================
async function bootstrapSignedInApp() {
  if (appState.sessionBootstrapped) {
    showScreen('screen-lobby', false);
    return;
  }
  appState.sessionBootstrapped = true;

  try {
    const profile = await socialService.initProfile();
    appState.selectedAvatarId = profile.avatar?.avatarId || DEFAULT_AVATAR_ID;
    appState.selectedThemeId = profile.preferences?.themeId || loadSavedThemeId();
    applyTheme(appState.selectedThemeId, true);
    syncProfileUI();
    if ($('onlineStatus')) $('onlineStatus').textContent = 'Terhubung ke Firebase';

    fbService.subscribeInvites((invites) => {
      appState.incomingInvites = invites;
      renderIncomingInvites();
    });

    socialService.subscribeConversations((conversations) => {
      handleConversationsSnapshot(conversations);
    });

    socialService
      .loadCustomStickers()
      .then((list) => {
        appState.customStickers = list || [];
      })
      .catch(() => {});

    refreshFriends().catch(() => {});
  } catch {
    if ($('onlineStatus')) $('onlineStatus').textContent = 'Mode offline (coba lagi saat mabar)';
  }

  showScreen('screen-lobby', false);
}

// ==================== EVENT WIRING ====================
function init() {
  applyTheme(appState.selectedThemeId, false);
  initSplashScreen();
  buildLudoBoardGrid();
  loadAudioSettings();
  sound.preloadSfx();
  applySettings();
  syncProfileUI();

  // Rev 12: Periksa sesi anonymous yang tersimpan sebelum memutuskan Auth Screen vs Home
  fbService
    .checkExistingSession()
    .then(async (session) => {
      if (session.restored && session.uid) {
        await bootstrapSignedInApp();
      } else {
        showScreen('screen-auth', false);
      }
    })
    .catch(() => {
      showScreen('screen-auth', false);
    })
    .finally(() => {
      $('auth-checking')?.classList.add('hidden');
    });

  // Guest Login button (only creates anonymous UID on explicit user action)
  $('btn-login-guest')?.addEventListener('click', async () => {
    const btn = $('btn-login-guest');
    const errBox = $('auth-error-msg');
    if (errBox) {
      errBox.textContent = '';
      errBox.classList.add('hidden');
    }
    btn.disabled = true;
    btn.textContent = 'Menyiapkan sesi tamu...';
    try {
      await fbService.signInAsGuest();
      await bootstrapSignedInApp();
      showAppToast('Berhasil masuk sebagai Tamu.', 'success');
    } catch (err) {
      const msg =
        err?.code === 'auth/network-request-failed'
          ? 'Koneksi internet tidak tersedia. Periksa jaringan kamu lalu coba lagi.'
          : err?.code === 'auth/operation-not-allowed'
          ? 'Anonymous Auth belum diaktifkan di Firebase Console.'
          : err?.message || 'Gagal memulai sesi tamu. Coba lagi.';
      if (errBox) {
        errBox.textContent = msg;
        errBox.classList.remove('hidden');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Masuk sebagai Tamu';
    }
  });

  // Real-time chat notification banner click / close (Rev 5)
  $('btn-chat-notif-open')?.addEventListener('click', () => {
    $('chat-notif-banner')?.classList.add('hidden');
    if (appState.chatNotifPeer) {
      openPrivateChat(appState.chatNotifPeer);
    }
  });
  $('btn-chat-notif-close')?.addEventListener('click', () => {
    $('chat-notif-banner')?.classList.add('hidden');
  });

  // Tab switching (Desktop + Mobile bottom nav + quick jump links)
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
  });
  $('brand-home-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchTab('beranda');
  });
  $('btn-summary-profile')?.addEventListener('click', () => switchTab('profil'));

  // Profile username form
  $('form-edit-username')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = $('input-profile-username')?.value.trim().slice(0, 16) || '';
    if (val.length < 2) {
      showAppToast('Username minimal 2 karakter.', 'error');
      return;
    }
    const res = await socialService.updateProfileFields({ username: val });
    syncProfileUI();
    showAppToast(res.synced ? 'Username diperbarui.' : 'Username disimpan di perangkat ini.', 'success');
  });

  // Copy Player ID
  $('btn-copy-player-id')?.addEventListener('click', () => {
    const id = socialService.profile.playerId || 'LK-0000';
    navigator.clipboard?.writeText(id).catch(() => {});
    showAppToast(`Player ID ${id} disalin.`, 'success');
  });

  // Save Avatar
  $('btn-save-avatar')?.addEventListener('click', async () => {
    const res = await socialService.updateProfileFields({ avatarId: appState.selectedAvatarId });
    syncProfileUI();
    showAppToast(res.synced ? 'Avatar berhasil disimpan.' : 'Avatar disimpan di perangkat ini.', 'success');
  });

  // Save Theme
  $('btn-save-theme')?.addEventListener('click', async () => {
    applyTheme(appState.selectedThemeId, true);
    const res = await socialService.updateProfileFields({ themeId: appState.selectedThemeId });
    showAppToast(res.synced ? 'Tema berhasil diterapkan & disimpan.' : 'Tema diterapkan & disimpan lokal.', 'success');
  });

  // Leaderboard period buttons & refresh
  document.querySelectorAll('#leaderboard-period-group .pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#leaderboard-period-group .pill-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      appState.leaderboardPeriod = btn.dataset.period || 'global';
      refreshLeaderboard();
    });
  });
  $('btn-refresh-leaderboard')?.addEventListener('click', refreshLeaderboard);
  $('btn-refresh-friends')?.addEventListener('click', refreshFriends);

  // Player preview modal Add Friend
  $('btn-preview-add-friend')?.addEventListener('click', async () => {
    if (!appState.previewPlayer) return;
    try {
      await socialService.sendFriendRequest(appState.previewPlayer);
      showAppToast(`Permintaan teman dikirim ke ${appState.previewPlayer.username}.`, 'success');
      closeModal('modal-player-preview');
      refreshFriends();
    } catch (err) {
      showAppToast(err.message || 'Gagal mengirim permintaan teman.', 'error');
    }
  });

  // Friend Search
  $('form-search-players')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = $('input-friend-search')?.value.trim() || '';
    const out = $('friend-search-results');
    if (!out) return;
    if (query.length < 2) {
      showAppToast('Ketik minimal 2 karakter untuk mencari pemain.', 'error');
      return;
    }

    out.classList.remove('hidden');
    out.innerHTML = '';
    const loading = document.createElement('p');
    loading.className = 'empty-hint';
    loading.textContent = 'Mencari pemain...';
    out.appendChild(loading);

    const res = await socialService.searchPlayers(query);
    out.innerHTML = '';
    if (res.status !== 'ready') {
      const p = document.createElement('p');
      p.className = 'empty-hint';
      p.textContent = res.message || 'Pencarian pemain membutuhkan Cloud Firestore aktif.';
      out.appendChild(p);
      return;
    }

    if (res.rows.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty-hint';
      p.textContent = `Tidak ditemukan pemain dengan kata kunci "${query}".`;
      out.appendChild(p);
      return;
    }

    const existingFriendUids = new Set((appState.friendsData.friends || []).map((f) => f.uid));
    res.rows.forEach((user) => {
      const row = document.createElement('div');
      row.className = 'list-row';
      const left = document.createElement('div');
      left.className = 'list-row-left';
      const av = document.createElement('span');
      av.className = 'avatar-box avatar-sm';
      av.innerHTML = renderAvatarSvg(user.avatarId, 32);
      const meta = document.createElement('div');
      meta.className = 'list-row-meta';
      const strong = document.createElement('strong');
      strong.textContent = user.username;
      const small = document.createElement('small');
      small.textContent = `${user.playerId} | Lv.${user.level}`;
      meta.appendChild(strong);
      meta.appendChild(small);
      left.appendChild(av);
      left.appendChild(meta);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button button-gold btn-xs';
      if (existingFriendUids.has(user.uid)) {
        btn.textContent = 'Sudah Berteman';
        btn.disabled = true;
      } else {
        btn.textContent = 'Tambah';
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            await socialService.sendFriendRequest(user);
            btn.textContent = 'Terkirim';
            showAppToast(`Permintaan teman dikirim ke ${user.username}.`, 'success');
            refreshFriends();
          } catch (err) {
            btn.disabled = false;
            showAppToast(err.message || 'Gagal mengirim permintaan.', 'error');
          }
        });
      }

      row.appendChild(left);
      row.appendChild(btn);
      out.appendChild(row);
    });
  });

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

  // Lobby play mode buttons
  $('btn-play-local').addEventListener('click', () => {
    handleCancelMatchmaking();
    openLocalSetup('local');
  });
  $('btn-play-bot').addEventListener('click', () => {
    handleCancelMatchmaking();
    openLocalSetup('bot');
  });
  $('btn-play-friends')?.addEventListener('click', () => {
    handleCancelMatchmaking();
    handleCreateRoom(true);
  });
  $('btn-create-room').addEventListener('click', () => {
    handleCancelMatchmaking();
    handleCreateRoom(false);
  });
  $('btn-join-room').addEventListener('click', () => {
    handleCancelMatchmaking();
    handleJoinRoom();
  });
  $('btn-quick-match')?.addEventListener('click', handleStartMatchmaking);
  $('btn-cancel-matchmaking')?.addEventListener('click', handleCancelMatchmaking);
  $('input-room-code')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      handleCancelMatchmaking();
      handleJoinRoom();
    }
  });

  // Private Chat modal form, multimedia tools & close (Rev 10)
  $('btn-close-private-chat')?.addEventListener('click', closePrivateChat);
  $('btn-chat-photo')?.addEventListener('click', () => {
    $('chat-sticker-drawer')?.classList.add('hidden');
    $('btn-chat-sticker')?.setAttribute('aria-expanded', 'false');
    $('input-chat-photo')?.click();
  });
  $('input-chat-photo')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file, { maxDim: 720, maxBytes: 150000 });
      clearPendingChatMedia();
      appState.pendingMedia = { type: 'image', mediaData: dataUrl };
      renderPendingChatMedia();
    } catch (err) {
      showAppToast(err.message || 'Gagal memproses foto.', 'error');
    }
  });

  $('btn-chat-voice')?.addEventListener('click', async () => {
    $('chat-sticker-drawer')?.classList.add('hidden');
    $('btn-chat-sticker')?.setAttribute('aria-expanded', 'false');
    if (appState.isRecordingVoice) {
      await stopVoiceRecordingForPreview();
      return;
    }
    try {
      clearPendingChatMedia();
      appState.isRecordingVoice = true;
      $('btn-chat-voice')?.classList.add('is-recording');
      renderPendingChatMedia();
      await voiceRecorder.start({
        onTick: (sec) => {
          const t = $('voice-rec-timer');
          if (t) t.textContent = `Merekam 0:${String(sec).padStart(2, '0')} / 0:15`;
        },
        onAutoStop: () => stopVoiceRecordingForPreview(),
      });
    } catch (err) {
      clearPendingChatMedia();
      showAppToast(err.message || 'Izin mikrofon ditolak atau tidak tersedia.', 'error');
    }
  });

  $('btn-chat-sticker')?.addEventListener('click', () => {
    const drawer = $('chat-sticker-drawer');
    if (!drawer) return;
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    $('btn-chat-sticker')?.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) renderStickerDrawer();
  });

  $('btn-open-sticker-creator')?.addEventListener('click', () => {
    appState.pendingCustomStickerDataUrl = '';
    if ($('input-custom-sticker-file')) $('input-custom-sticker-file').value = '';
    $('custom-sticker-preview-wrap')?.classList.add('hidden');
    $('custom-sticker-error')?.classList.add('hidden');
    if ($('btn-save-custom-sticker')) $('btn-save-custom-sticker').disabled = true;
    openModal('modal-sticker-creator');
  });

  $('input-custom-sticker-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    const errEl = $('custom-sticker-error');
    if (errEl) errEl.classList.add('hidden');
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file, {
        maxDim: 128,
        maxBytes: 80000,
        squareCrop: true,
      });
      appState.pendingCustomStickerDataUrl = dataUrl;
      if ($('custom-sticker-preview-img')) $('custom-sticker-preview-img').src = dataUrl;
      $('custom-sticker-preview-wrap')?.classList.remove('hidden');
      if ($('btn-save-custom-sticker')) $('btn-save-custom-sticker').disabled = false;
    } catch (err) {
      appState.pendingCustomStickerDataUrl = '';
      if ($('btn-save-custom-sticker')) $('btn-save-custom-sticker').disabled = true;
      if (errEl) {
        errEl.textContent = err.message || 'Gagal memproses stiker.';
        errEl.classList.remove('hidden');
      }
    }
  });

  $('btn-save-custom-sticker')?.addEventListener('click', async () => {
    if (!appState.pendingCustomStickerDataUrl) return;
    const btn = $('btn-save-custom-sticker');
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const saved = await socialService.saveCustomSticker(appState.pendingCustomStickerDataUrl);
      appState.customStickers = [saved, ...appState.customStickers];
      closeModal('modal-sticker-creator');
      if (appState.activeChatPeer) {
        await socialService.sendPrivateMessage(appState.activeChatPeer, {
          type: 'sticker',
          mediaData: saved.dataUrl,
        });
      }
      $('chat-sticker-drawer')?.classList.add('hidden');
      $('btn-chat-sticker')?.setAttribute('aria-expanded', 'false');
      showAppToast('Stiker kustom tersimpan & terkirim.', 'success');
    } catch (err) {
      showAppToast(err.message || 'Gagal menyimpan stiker kustom.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Simpan & Kirim';
    }
  });

  $('form-private-chat')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('input-private-chat');
    const sendBtn = $('btn-send-private-chat');
    if (!input || !appState.activeChatPeer) return;
    const text = input.value.trim();
    if (!text) return;
    if (sendBtn) sendBtn.disabled = true;
    try {
      await socialService.sendPrivateMessage(appState.activeChatPeer, text);
      input.value = '';
      input.focus();
    } catch (err) {
      showAppToast(err.message || 'Gagal mengirim pesan.', 'error');
    } finally {
      if (sendBtn) sendBtn.disabled = false;
    }
  });

  // Gameplay Mobile Overflow Menu (Rev 9)
  const gameMoreBtn = $('btn-game-more');
  const gameMorePop = $('game-more-popover');
  if (gameMoreBtn && gameMorePop) {
    gameMoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = gameMorePop.classList.contains('hidden');
      gameMorePop.classList.toggle('hidden', !willOpen);
      gameMoreBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!gameMorePop.classList.contains('hidden') && !e.target.closest('.game-more-wrap')) {
        gameMorePop.classList.add('hidden');
        gameMoreBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }
  $('btn-more-rules')?.addEventListener('click', () => {
    gameMorePop?.classList.add('hidden');
    gameMoreBtn?.setAttribute('aria-expanded', 'false');
    openModal('modal-rules');
  });
  $('btn-more-settings')?.addEventListener('click', () => {
    gameMorePop?.classList.add('hidden');
    gameMoreBtn?.setAttribute('aria-expanded', 'false');
    openModal('modal-settings');
  });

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
  $('btn-invite-friend-room')?.addEventListener('click', openInviteFriendsModal);
  $('btn-copy-code').addEventListener('click', () => {
    navigator.clipboard?.writeText(appState.roomCode || '').catch(() => {});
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
      showAppToast(err.message || 'Gagal memulai permainan.', 'error');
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
      if (!$('modal-private-chat')?.classList.contains('hidden')) {
        closePrivateChat();
      }
      document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      $('emote-popover')?.classList.add('hidden');
      $('btn-emote-toggle')?.setAttribute('aria-expanded', 'false');
      $('game-more-popover')?.classList.add('hidden');
      $('btn-game-more')?.setAttribute('aria-expanded', 'false');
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
    const anyAudioOn = appState.settings.sound || appState.settings.music;
    if (anyAudioOn) {
      preMuteAudioState = {
        sound: appState.settings.sound,
        music: appState.settings.music,
      };
      appState.settings.sound = false;
      appState.settings.music = false;
    } else {
      appState.settings.sound = preMuteAudioState.sound || !preMuteAudioState.music;
      appState.settings.music = preMuteAudioState.music;
    }
    saveAudioSettings();
    applySettings();
    if (appState.settings.sound) sound.button();
  });

  // Global delegated click SFX
  document.addEventListener('click', (e) => {
    sound.resumeBgmIfNeeded();
    const btn = e.target.closest('button, [role="button"]');
    if (!btn || btn.disabled) return;
    if (btn.id === 'btn-toggle-sound' || btn.dataset.sound === 'none') return;
    if (btn.dataset.sound === 'game') {
      sound.gameButton();
    } else {
      sound.button();
    }
  });

  voiceChat.onStateChange = (isOn) => updateMicButton(isOn);
  voiceChat.onSpeakersChange = (uids) => {
    appState.activeSpeakerUids = uids;
    updateSpeakerHuds();
  };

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
      const nick = socialService.profile.username || 'Pemain';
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
  $('btn-rules-lobby')?.addEventListener('click', () => openModal('modal-rules'));
  $('btn-rules-game')?.addEventListener('click', () => openModal('modal-rules'));
  $('btn-settings-lobby')?.addEventListener('click', () => openModal('modal-settings'));
  $('btn-settings-game')?.addEventListener('click', () => openModal('modal-settings'));
  $('btn-profile-settings')?.addEventListener('click', () => openModal('modal-settings'));

  $('opt-music')?.addEventListener('change', (e) => {
    appState.settings.music = e.target.checked;
    saveAudioSettings();
    applySettings();
  });
  $('opt-music-volume')?.addEventListener('input', (e) => {
    appState.settings.musicVolume = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    sound.setMusicVolume(appState.settings.musicVolume / 100);
    const volLabel = $('music-volume-label');
    if (volLabel) volLabel.textContent = `${appState.settings.musicVolume}%`;
    saveAudioSettings();
  });
  $('opt-sound')?.addEventListener('change', (e) => {
    appState.settings.sound = e.target.checked;
    saveAudioSettings();
    applySettings();
  });
  $('opt-3d')?.addEventListener('change', (e) => {
    appState.settings.is3D = e.target.checked;
    applySettings();
  });
  $('opt-automove')?.addEventListener('change', (e) => {
    appState.settings.autoMove = e.target.checked;
  });
  $('opt-fast')?.addEventListener('change', (e) => {
    appState.settings.fastAnim = e.target.checked;
  });

  // Generic modal close buttons & backdrops
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', () => {
      const modal = bd.closest('.modal');
      if (modal?.id === 'modal-private-chat') {
        closePrivateChat();
      } else {
        modal?.classList.add('hidden');
      }
    });
  });
}

init();
