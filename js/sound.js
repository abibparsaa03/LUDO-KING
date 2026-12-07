/**
 * Synthesized Sound Effects using Web Audio API (no external audio files needed)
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

  _tone(freq, duration, type = 'sine', volume = 0.14, delay = 0) {
    const ctx = this._getCtx();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration);
  }

  roll() {
    for (let i = 0; i < 5; i++) {
      this._tone(180 + Math.random() * 220, 0.05, 'triangle', 0.1, i * 0.06);
    }
  }

  step() {
    this._tone(520, 0.06, 'sine', 0.1);
  }

  capture() {
    this._tone(240, 0.12, 'sawtooth', 0.16, 0);
    this._tone(140, 0.22, 'sawtooth', 0.16, 0.09);
  }

  home() {
    this._tone(523.25, 0.1, 'triangle', 0.16, 0);
    this._tone(659.25, 0.1, 'triangle', 0.16, 0.09);
    this._tone(783.99, 0.22, 'triangle', 0.18, 0.18);
  }

  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => this._tone(n, 0.24, 'triangle', 0.18, idx * 0.12));
  }

  emote() {
    this._tone(700, 0.07, 'sine', 0.08, 0);
    this._tone(920, 0.09, 'sine', 0.08, 0.06);
  }
}

export const sound = new SoundManager();
