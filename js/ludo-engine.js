/**
 * Ludo King 3D — Core Rules & Geometry Engine
 * Standard 15x15 Ludo board, 52-cell main track, 6-step home stretch,
 * safe star/start tiles, 3-consecutive-6 forfeit, capture & home bonus rolls.
 */

export const COLORS = ['red', 'green', 'yellow', 'blue'];

export const COLOR_LABELS = {
  red: 'Merah',
  green: 'Hijau',
  yellow: 'Kuning',
  blue: 'Biru',
};

export const COLOR_HEX = {
  red: '#ef4444',
  green: '#22c55e',
  yellow: '#eab308',
  blue: '#3b82f6',
};

// 52-cell clockwise main track coordinates [row, col] on 15x15 grid
export const MAIN_TRACK = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],       // 0-4   (Red start at 0)
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], // 5-10 (8 is Star)
  [0, 7], [0, 8],                               // 11-12
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],       // 13-17 (Green start at 13)
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14], // 18-23 (21 is Star)
  [7, 14], [8, 14],                             // 24-25
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],   // 26-30 (Yellow start at 26)
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], // 31-36 (34 is Star)
  [14, 7], [14, 6],                             // 37-38
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],   // 39-43 (Blue start at 39)
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0], // 44-49 (47 is Star)
  [7, 0], [6, 0],                               // 50-51
];

export const START_INDEX = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

// Safe global indices: 4 start tiles + 4 star tiles
export const SAFE_GLOBAL_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
export const STAR_GLOBAL_INDICES = new Set([8, 21, 34, 47]);

// Home stretch (steps 51..55) + final Home (step 56)
export const HOME_STRETCH = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6.35]],
  green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6.35, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 7.65]],
  blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [7.65, 7]],
};

// Base yard coordinates (in grid units) for each of the 4 tokens
export const BASE_SPOTS = {
  red: [[1.65, 1.65], [1.65, 3.35], [3.35, 1.65], [3.35, 3.35]],
  green: [[1.65, 10.65], [1.65, 12.35], [3.35, 10.65], [3.35, 12.35]],
  yellow: [[10.65, 10.65], [10.65, 12.35], [12.35, 10.65], [12.35, 12.35]],
  blue: [[10.65, 1.65], [10.65, 3.35], [12.35, 1.65], [12.35, 3.35]],
};

/**
 * Seat order by player count (2P sits opposite: Red vs Yellow)
 */
export function getActiveColors(playerCount) {
  if (playerCount === 2) return ['red', 'yellow'];
  if (playerCount === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

/**
 * Convert a token's relative step (-1..56) to global main-track index (0..51), or null if in base/home stretch.
 */
export function getGlobalIndex(color, step) {
  if (step < 0 || step > 50) return null;
  return (START_INDEX[color] + step) % 52;
}

/**
 * Get [row, col] board coordinates for a token.
 */
export function getTokenCoords(color, tokenIdx, step) {
  if (step === -1) {
    return BASE_SPOTS[color][tokenIdx];
  }
  if (step >= 0 && step <= 50) {
    return MAIN_TRACK[getGlobalIndex(color, step)];
  }
  const stretchIdx = Math.min(step - 51, 5);
  return HOME_STRETCH[color][stretchIdx];
}

/**
 * Check if a token can legally move with the given dice value.
 */
export function canTokenMove(step, diceValue) {
  if (step === 56) return false; // Already in Home
  if (step === -1) return diceValue === 6; // Need 6 to exit base
  return step + diceValue <= 56; // Exact roll required to reach 56
}

/**
 * Get array of movable token indices (0..3) for a player.
 */
export function getMovableTokens(tokens, diceValue) {
  const movable = [];
  for (let i = 0; i < tokens.length; i++) {
    if (canTokenMove(tokens[i], diceValue)) {
      movable.push(i);
    }
  }
  return movable;
}

/**
 * Create initial game state.
 * playersConfig: [{ color, name, isBot, uid }]
 */
export function createInitialGameState(playersConfig) {
  const players = {};
  const activeColors = playersConfig.map((p) => p.color);

  for (const p of playersConfig) {
    players[p.color] = {
      color: p.color,
      name: p.name,
      avatarId: p.avatarId || null,
      isBot: Boolean(p.isBot),
      uid: p.uid || null,
      tokens: [-1, -1, -1, -1],
      finishedCount: 0,
      rank: null,
    };
  }

  return {
    status: 'playing', // 'playing' | 'finished'
    activeColors,
    players,
    turnIndex: 0,
    phase: 'ROLL', // 'ROLL' | 'MOVE' | 'ANIMATING' | 'FINISHED'
    diceValue: 1,
    consecutiveSixes: 0,
    winners: [],
    lastEvent: 'Permainan dimulai! Lempar dadu.',
  };
}

/**
 * Apply a dice roll to the state (pure-ish helper returning outcome metadata).
 */
export function processDiceRoll(state, diceValue) {
  const currentColor = state.activeColors[state.turnIndex];
  const player = state.players[currentColor];
  state.diceValue = diceValue;

  if (diceValue === 6) {
    state.consecutiveSixes += 1;
    if (state.consecutiveSixes >= 3) {
      state.consecutiveSixes = 0;
      state.lastEvent = `${player.name} dapat 6 tiga kali berturut-turut! Giliran hangus.`;
      advanceTurn(state);
      return { outcome: 'FORFEIT_THREE_SIXES', movable: [] };
    }
  } else {
    state.consecutiveSixes = 0;
  }

  const movable = getMovableTokens(player.tokens, diceValue);
  if (movable.length === 0) {
    state.lastEvent = `${player.name} melempar ${diceValue}, tidak ada pion yang bisa jalan.`;
    advanceTurn(state);
    return { outcome: 'NO_MOVES', movable: [] };
  }

  state.phase = 'MOVE';
  state.lastEvent = `${player.name} melempar ${diceValue}. Pilih pion!`;
  return { outcome: 'CAN_MOVE', movable };
}

/**
 * Execute a token move and resolve captures, home reach, bonus roll, and win condition.
 */
export function executeTokenMove(state, color, tokenIdx) {
  const player = state.players[color];
  const oldStep = player.tokens[tokenIdx];
  const dice = state.diceValue;

  if (!canTokenMove(oldStep, dice)) {
    return null;
  }

  const newStep = oldStep === -1 ? 0 : oldStep + dice;
  player.tokens[tokenIdx] = newStep;

  let captured = [];
  let reachedHome = false;

  if (newStep === 56) {
    reachedHome = true;
    player.finishedCount = player.tokens.filter((s) => s === 56).length;
    if (player.finishedCount === 4 && !player.rank) {
      state.winners.push(color);
      player.rank = state.winners.length;
    }
  } else if (newStep >= 0 && newStep <= 50) {
    const globalIdx = getGlobalIndex(color, newStep);
    if (!SAFE_GLOBAL_INDICES.has(globalIdx)) {
      // Check opponent tokens on the same global cell
      for (const otherColor of state.activeColors) {
        if (otherColor === color) continue;
        const otherPlayer = state.players[otherColor];
        otherPlayer.tokens.forEach((otherStep, otherIdx) => {
          if (otherStep >= 0 && otherStep <= 50) {
            if (getGlobalIndex(otherColor, otherStep) === globalIdx) {
              otherPlayer.tokens[otherIdx] = -1;
              captured.push({ color: otherColor, tokenIdx: otherIdx, name: otherPlayer.name });
            }
          }
        });
      }
    }
  }

  // Check if game finished (only 1 or 0 players left unfinished)
  const unfinished = state.activeColors.filter((c) => state.players[c].finishedCount < 4);
  if (unfinished.length <= 1) {
    if (unfinished.length === 1) {
      const lastColor = unfinished[0];
      state.winners.push(lastColor);
      state.players[lastColor].rank = state.winners.length;
    }
    state.status = 'finished';
    state.phase = 'FINISHED';
    state.lastEvent = `Permainan selesai! Juara 1: ${state.players[state.winners[0]].name}`;
    return { oldStep, newStep, captured, reachedHome, bonusTurn: false, gameFinished: true };
  }

  // Bonus roll if rolled 6, captured opponent, or reached Home (and player still has unfinished tokens)
  const playerStillPlaying = player.finishedCount < 4;
  const bonusTurn = playerStillPlaying && (dice === 6 || captured.length > 0 || reachedHome);

  if (bonusTurn) {
    state.phase = 'ROLL';
    if (captured.length > 0) {
      state.lastEvent = `${player.name} memakan pion ${captured[0].name}! Bonus lemparan!`;
    } else if (reachedHome) {
      state.lastEvent = `${player.name} masuk Home! Bonus lemparan!`;
    } else {
      state.lastEvent = `${player.name} dapat angka 6! Lempar lagi!`;
    }
  } else {
    state.consecutiveSixes = 0;
    advanceTurn(state);
  }

  return { oldStep, newStep, captured, reachedHome, bonusTurn, gameFinished: false };
}

/**
 * Advance turn to the next active player who hasn't finished all 4 tokens.
 */
export function advanceTurn(state) {
  const total = state.activeColors.length;
  for (let offset = 1; offset <= total; offset++) {
    const nextIdx = (state.turnIndex + offset) % total;
    const nextColor = state.activeColors[nextIdx];
    if (state.players[nextColor].finishedCount < 4) {
      state.turnIndex = nextIdx;
      state.phase = 'ROLL';
      state.consecutiveSixes = 0;
      return;
    }
  }
}

/**
 * Smart Bot AI: chooses best movable token index.
 */
export function chooseBotToken(state, color) {
  const player = state.players[color];
  const dice = state.diceValue;
  const movable = getMovableTokens(player.tokens, dice);
  if (movable.length === 0) return null;
  if (movable.length === 1) return movable[0];

  let bestIdx = movable[0];
  let bestScore = -Infinity;

  for (const idx of movable) {
    const step = player.tokens[idx];
    const nextStep = step === -1 ? 0 : step + dice;
    let score = 0;

    // Highest priority: reach Home
    if (nextStep === 56) score += 1000;

    // Second priority: capture opponent
    if (nextStep >= 0 && nextStep <= 50) {
      const gIdx = getGlobalIndex(color, nextStep);
      if (!SAFE_GLOBAL_INDICES.has(gIdx)) {
        for (const otherColor of state.activeColors) {
          if (otherColor === color) continue;
          for (const oStep of state.players[otherColor].tokens) {
            if (oStep >= 0 && oStep <= 50 && getGlobalIndex(otherColor, oStep) === gIdx) {
              score += 500;
            }
          }
        }
      } else {
        score += 80; // Safe tile is good
      }
    }

    // Exit base on 6
    if (step === -1 && dice === 6) score += 220;

    // Enter home stretch (safe from capture)
    if (step <= 50 && nextStep >= 51) score += 180;

    // Prefer advancing furthest token slightly
    score += nextStep * 1.5;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  return bestIdx;
}
