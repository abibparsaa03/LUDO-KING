/**
 * Lightweight Synthesized Sound Effects using Web Audio API (0 KB external audio)
 */

class SoundManager {
  constructor() {
    this.enabled = true;
    this.ctx = null;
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

  // Wooden dice clatter
  roll() {
    const freqs = [240, 310, 210, 360, 275, 420];
    freqs.forEach((f, i) => {
      this._tone(f + Math.random() * 45, 0.055, 'triangle', 0.11, i * 0.055, f * 0.72);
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
