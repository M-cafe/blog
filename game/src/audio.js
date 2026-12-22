/**
 * 《借风》实时合成音效（Web Audio，无外部音频文件）。
 * 默认静音；开启后：风声随相对风速变化、挂到电线时拨弦、落地/发芽提示音。
 * 浏览器不支持 Web Audio 时全部静默降级，不影响游戏。
 */

import { clamp } from './rng.js';

export class AudioEngine {
  constructor() {
    this.enabled = false;
    this.volume = 0.6;
    this.ctx = null;
    this.master = null;
    this.windSource = null;
    this.windFilter = null;
    this.windGain = null;
    this._lastWindAt = 0;
    this._lastPluckAt = 0;
  }

  get supported() {
    return typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext);
  }

  _ensure() {
    if (!this.supported) return false;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        this.ctx = new Ctor();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume * 0.85;
        this.master.connect(this.ctx.destination);

        // 风声：循环噪声 → 带通滤波 → 增益
        const src = this.ctx.createBufferSource();
        src.buffer = this._makeNoise(2.2);
        src.loop = true;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 520;
        filter.Q.value = 0.65;
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        src.connect(filter);
        filter.connect(gain);
        gain.connect(this.master);
        src.start();
        this.windSource = src;
        this.windFilter = filter;
        this.windGain = gain;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  _makeNoise(seconds) {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buffer = this.ctx.createBuffer(1, len, sr);
    const data = buffer.getChannelData(0);
    let seed = 0x51f15e;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = (seed / 4294967296) * 2 - 1;
      // 简单粉红化，风声更柔
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = clamp((b0 + b1 + b2 + white * 0.1848) * 0.16, -1, 1);
    }
    // 首尾淡入淡出，避免循环接缝
    const fade = Math.min(2048, Math.floor(len / 8));
    for (let i = 0; i < fade; i += 1) {
      const k = i / fade;
      data[i] *= k;
      data[len - 1 - i] *= k;
    }
    return buffer;
  }

  setEnabled(on) {
    this.enabled = Boolean(on) && this.supported;
    if (this.enabled) {
      this._ensure();
      if (this.master) this.master.gain.setTargetAtTime(this.volume * 0.85, this.ctx.currentTime, 0.05);
    } else if (this.ctx) {
      try {
        if (this.windGain) this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
        this.ctx.suspend().catch(() => {});
      } catch { /* ignore */ }
    }
    return this.enabled;
  }

  setVolume(value) {
    this.volume = clamp(Number(value) || 0, 0, 1);
    if (this.master && this.ctx) {
      try {
        this.master.gain.setTargetAtTime(this.volume * 0.85, this.ctx.currentTime, 0.04);
      } catch { /* ignore */ }
    }
  }

  /** 每帧调用：按相对风速/高度调整风声；静音或未开始时目标为 0。 */
  updateWind({ relSpeed = 0, active = false, phase = 0 } = {}) {
    if (!this.enabled || !this.ctx || !this.windGain || !this.windFilter) return;
    const now = this.ctx.currentTime;
    if (now - this._lastWindAt < 0.06) return;
    this._lastWindAt = now;
    try {
      const level = active ? clamp(0.035 + relSpeed * 0.055, 0, 0.28) : 0;
      this.windGain.gain.setTargetAtTime(level, now, 0.18);
      const freq = 300 + clamp(relSpeed, 0, 6) * 120 + (1 - clamp(phase, 0, 1)) * 160;
      this.windFilter.frequency.setTargetAtTime(freq, now, 0.2);
    } catch { /* ignore */ }
  }

  pause() {
    if (this.ctx && this.enabled) {
      try {
        if (this.windGain) this.windGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
        this.ctx.suspend().catch(() => {});
      } catch { /* ignore */ }
    }
  }

  resume() {
    if (this.enabled) this._ensure();
  }

  _playBuffer(buffer, gainValue) {
    if (!this.ctx || !this.master) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const g = this.ctx.createGain();
      g.gain.value = gainValue;
      src.connect(g);
      g.connect(this.master);
      src.start();
    } catch { /* ignore */ }
  }

  /** 电线被压住时的拨弦声：音高随张力，strength 0..1。 */
  pluck(tension = 1, strength = 1) {
    if (!this.enabled || !this._ensure()) return;
    const now = this.ctx.currentTime;
    if (now - this._lastPluckAt < 0.12) return;
    this._lastPluckAt = now;
    try {
      const freq = clamp(96 + 86 * tension, 70, 260);
      const sr = this.ctx.sampleRate;
      const dur = 1.15;
      const len = Math.floor(sr * dur);
      const buffer = this.ctx.createBuffer(1, len, sr);
      const data = buffer.getChannelData(0);
      const n = Math.max(2, Math.round(sr / freq));
      const line = new Float32Array(n);
      let seed = 0x9e3779b9;
      for (let i = 0; i < n; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        line[i] = (seed / 4294967296) * 2 - 1;
      }
      let idx = 0;
      let prev = 0;
      const damp = 0.9955;
      for (let i = 0; i < len; i += 1) {
        const cur = line[idx];
        const out = (cur + prev) * 0.5 * damp;
        prev = cur;
        line[idx] = out;
        data[i] = cur;
        idx = (idx + 1) % n;
      }
      const fade = Math.floor(sr * 0.08);
      for (let i = 0; i < fade; i += 1) data[len - 1 - i] *= i / fade;
      this._playBuffer(buffer, clamp(0.16 + 0.22 * strength, 0, 0.45));
    } catch { /* ignore */ }
  }

  /** 落地/发芽提示音：kind = 'sprout' | 'dry' | 'drop'。 */
  chime(kind = 'sprout') {
    if (!this.enabled || !this._ensure()) return;
    try {
      const now = this.ctx.currentTime;
      let notes;
      if (kind === 'sprout') notes = [[523.25, 0, 0.5], [659.25, 0.16, 0.6], [783.99, 0.34, 0.9]];
      else if (kind === 'drop') notes = [[392, 0, 0.35], [293.66, 0.14, 0.6]];
      else notes = [[329.63, 0, 0.4], [246.94, 0.18, 0.7]];
      for (const [freq, delay, dur] of notes) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        g.gain.value = 0.0001;
        const start = now + delay;
        g.gain.setValueAtTime(0.0001, start);
        g.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(g);
        g.connect(this.master);
        osc.start(start);
        osc.stop(start + dur + 0.05);
      }
    } catch { /* ignore */ }
  }

  /** 轻微 UI 点击声（可选）。 */
  tap() {
    if (!this.enabled || !this._ensure()) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 620;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.05, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.14);
    } catch { /* ignore */ }
  }
}
