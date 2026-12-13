/**
 * Sound & Music Manager:
 * - Background music & button SFX from ./assets/*.mp3
 * - Synthesized Web Audio API effects for dice, steps, capture, and victory
 */

const AUDIO_ASSETS = {
  bgm: './assets/bgm-game.mp3',
  button: './assets/sfx-button.mp3',
  gameButton: './assets/sfx-game-btn.mp3',
};

class SoundManager {
  constructor() {
    this.enabled = true; // Efek suara (SFX)
    this.musicEnabled = true; // Musik latar (BGM)
    this.musicVolume = 0.45; // 0.0 - 1.0
    this.ctx = null;
    this.noiseBuffer = null;

    this.bgmAudio = null;
    this.bgmShouldPlay = false;

    this.rawSfxCache = new Map();
    this.decodedSfxCache = new Map();
    this.sfxLoadPromises = new Map();
  }

  _getCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  _getNoiseBuffer(ctx) {
    if (this.noiseBuffer) return this.noiseBuffer;
    const len = Math.floor(ctx.sampleRate * 0.08);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  _noiseClick(delay, filterFreq, q, duration, volume) {
    const ctx = this._getCtx();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this._getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, start);
    filter.Q.setValueAtTime(q, start);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(start);
    src.stop(start + duration);
  }

  _tone(freq, duration, type = 'sine', volume = 0.14, delay = 0, slideTo = null) {
    const ctx = this._getCtx();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
    }
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration);
  }

  async _ensureRawSfx(key, url) {
    if (this.rawSfxCache.has(key)) return this.rawSfxCache.get(key);
    if (this.sfxLoadPromises.has(key)) return this.sfxLoadPromises.get(key);

    const p = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => {
        if (buf) this.rawSfxCache.set(key, buf);
        return buf;
      })
      .catch(() => null)
      .finally(() => {
        this.sfxLoadPromises.delete(key);
      });

    this.sfxLoadPromises.set(key, p);
    return p;
  }

  async _getDecodedSfx(key, url) {
    if (this.decodedSfxCache.has(key)) return this.decodedSfxCache.get(key);
    const ctx = this._getCtx();
    if (!ctx) return null;
    const raw = await this._ensureRawSfx(key, url);
    if (!raw) return null;
    try {
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      this.decodedSfxCache.set(key, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  preloadSfx() {
    this._ensureRawSfx('button', AUDIO_ASSETS.button);
    this._ensureRawSfx('gameButton', AUDIO_ASSETS.gameButton);
  }

  _playSfxAsset(key, url, volume = 0.6) {
    if (!this.enabled) return;

    const decoded = this.decodedSfxCache.get(key);
    const ctx = this._getCtx();
    if (decoded && ctx) {
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      return;
    }

    // Play immediately via HTMLAudioElement while decoding in background for future clicks
    const audio = new Audio(url);
    audio.volume = volume;
    audio.play().catch(() => {});
    this._getDecodedSfx(key, url);
  }

  // General UI button sound
  button() {
    this._playSfxAsset('button', AUDIO_ASSETS.button, 0.55);
  }

  // Game mode / start game button sound
  gameButton() {
    this._playSfxAsset('gameButton', AUDIO_ASSETS.gameButton, 0.65);
  }

  // Background Music (MP3 loop)
  _ensureBgmAudio() {
    if (!this.bgmAudio) {
      const audio = new Audio(AUDIO_ASSETS.bgm);
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = this.musicVolume;
      this.bgmAudio = audio;
    }
    return this.bgmAudio;
  }

  setMusicEnabled(enabled) {
    this.musicEnabled = Boolean(enabled);
    if (!this.musicEnabled) {
      if (this.bgmAudio) {
        this.bgmAudio.pause();
      }
    } else if (this.bgmShouldPlay) {
      this.startBgm();
    }
  }

  setMusicVolume(volume01) {
    const clamped = Math.max(0, Math.min(1, Number(volume01) || 0));
    this.musicVolume = clamped;
    if (this.bgmAudio) {
      this.bgmAudio.volume = clamped;
    }
  }

  startBgm() {
    this.bgmShouldPlay = true;
    if (!this.musicEnabled) return;
    const audio = this._ensureBgmAudio();
    audio.volume = this.musicVolume;
    if (audio.paused) {
      audio.play().catch(() => {});
    }
  }

  resumeBgmIfNeeded() {
    if (this.bgmShouldPlay && this.musicEnabled && this.bgmAudio && this.bgmAudio.paused) {
      this.bgmAudio.volume = this.musicVolume;
      this.bgmAudio.play().catch(() => {});
    }
  }

  stopBgm() {
    this.bgmShouldPlay = false;
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.currentTime = 0;
    }
  }

  // Realistic dice rattle & board settle
  roll() {
    const hits = [
      { t: 0.0, f: 1650, v: 0.22, body: 185 },
      { t: 0.048, f: 2150, v: 0.18, body: 220 },
      { t: 0.098, f: 1450, v: 0.24, body: 170 },
      { t: 0.155, f: 2400, v: 0.19, body: 245 },
      { t: 0.215, f: 1750, v: 0.21, body: 195 },
      { t: 0.285, f: 2050, v: 0.16, body: 210 },
      { t: 0.365, f: 1550, v: 0.14, body: 175 },
      { t: 0.455, f: 1250, v: 0.2, body: 145 },
    ];
    hits.forEach((h) => {
      const jitter = (Math.random() - 0.5) * 180;
      this._noiseClick(h.t, h.f + jitter, 2.2, 0.042, h.v);
      this._tone(h.body + Math.random() * 25, 0.032, 'triangle', h.v * 0.28, h.t, h.body * 0.65);
    });
  }

  // Marimba-like hop that rises gently across steps
  step(stepOffset = 0) {
    const base = 440 + Math.min(stepOffset, 6) * 38;
    this._tone(base, 0.075, 'triangle', 0.12, 0, base * 1.08);
    this._tone(base * 2, 0.045, 'sine', 0.04, 0);
  }

  // Bright chime when pawn leaves base on a 6
  spawn() {
    this._tone(523.25, 0.11, 'triangle', 0.14, 0);
    this._tone(783.99, 0.16, 'triangle', 0.15, 0.08);
  }

  // Soft bell when landing on a safe star tile
  safe() {
    this._tone(880, 0.16, 'sine', 0.1, 0);
    this._tone(1318.5, 0.22, 'sine', 0.08, 0.05);
  }

  // Punchy arcade capture drop + disappointed descending notes (Rev 7)
  capture() {
    this._tone(320, 0.13, 'sawtooth', 0.13, 0, 120);
    this._tone(180, 0.2, 'triangle', 0.14, 0.09, 85);
  }

  capturedSad() {
    const notes = [
      { f: 392.0, d: 0.13, t: 0.0 },
      { f: 349.23, d: 0.13, t: 0.12 },
      { f: 311.13, d: 0.14, t: 0.24 },
      { f: 246.94, d: 0.28, t: 0.36 },
    ];
    notes.forEach((n) => this._tone(n.f, n.d, 'triangle', 0.12, n.t));
  }

  // Gentle real-time chat / invite notification ping (Rev 5)
  notify() {
    this._tone(659.25, 0.09, 'sine', 0.09, 0);
    this._tone(880.0, 0.13, 'sine', 0.09, 0.08);
  }

  // Home goal fanfare
  home() {
    this._tone(523.25, 0.11, 'triangle', 0.15, 0);
    this._tone(659.25, 0.11, 'triangle', 0.15, 0.08);
    this._tone(783.99, 0.14, 'triangle', 0.16, 0.16);
    this._tone(1046.5, 0.26, 'sine', 0.16, 0.24);
  }

  // Cheerful Victory arpeggio (Rev 7)
  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    notes.forEach((n, idx) => this._tone(n, 0.26, 'triangle', 0.15, idx * 0.095));
  }

  emote() {
    this._tone(720, 0.07, 'sine', 0.08, 0);
    this._tone(960, 0.09, 'sine', 0.08, 0.06);
  }
}

export const sound = new SoundManager();
