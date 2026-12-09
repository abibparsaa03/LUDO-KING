/**
 * Lightweight Synthesized Sound Effects using Web Audio API (0 KB external audio)
 */

class SoundManager {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.noiseBuffer = null;
    this.bgmTimer = null;
    this.bgmStep = 0;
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

  // Gentle ambient marimba loop for gameplay
  startBgm() {
    if (!this.enabled || this.bgmTimer) return;
    const melody = [
      523.25, 659.25, 783.99, 659.25,
      880.0, 783.99, 659.25, 587.33,
      523.25, 659.25, 783.99, 987.77,
      880.0, 783.99, 659.25, 523.25,
    ];
    const bass = [261.63, null, null, null, 220.0, null, null, null, 174.61, null, null, null, 196.0, null, null, null];

    this.bgmTimer = setInterval(() => {
      if (!this.enabled) return;
      const idx = this.bgmStep % melody.length;
      const note = melody[idx];
      const bassNote = bass[idx];
      if (note) this._tone(note, 0.28, 'sine', 0.028, 0);
      if (bassNote) this._tone(bassNote, 0.48, 'triangle', 0.024, 0);
      this.bgmStep++;
    }, 360);
  }

  stopBgm() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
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

  // Punchy arcade capture drop
  capture() {
    this._tone(320, 0.13, 'sawtooth', 0.14, 0, 120);
    this._tone(180, 0.2, 'triangle', 0.15, 0.09, 85);
  }

  // Home goal fanfare
  home() {
    this._tone(523.25, 0.11, 'triangle', 0.15, 0);
    this._tone(659.25, 0.11, 'triangle', 0.15, 0.08);
    this._tone(783.99, 0.14, 'triangle', 0.16, 0.16);
    this._tone(1046.5, 0.26, 'sine', 0.16, 0.24);
  }

  // Victory arpeggio
  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((n, idx) => this._tone(n, 0.26, 'triangle', 0.16, idx * 0.1));
  }

  emote() {
    this._tone(720, 0.07, 'sine', 0.08, 0);
    this._tone(960, 0.09, 'sine', 0.08, 0.06);
  }
}

export const sound = new SoundManager();
