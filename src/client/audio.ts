/** Tiny synthesized sound effects. No audio files, all original. */
export type Sfx = 'dash' | 'capture' | 'warn' | 'chase' | 'land' | 'lose' | 'win' | 'tick' | 'shift' | 'deny';

const MUTE_KEY = 'cc-muted';

export class Sound {
  private ctx: AudioContext | null = null;
  muted: boolean;

  constructor() {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(MUTE_KEY);
    } catch {
      // Storage can be unavailable in embedded views.
    }
    this.muted = stored === '1';
  }

  /** Must be called from a user gesture before sounds can play. */
  unlock(): void {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  toggle(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // ignore
    }
    return this.muted;
  }

  private tone(freq: number, endFreq: number, dur: number, type: OscillatorType, vol: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  play(s: Sfx): void {
    switch (s) {
      case 'dash':
        this.tone(380, 920, 0.14, 'triangle', 0.12);
        break;
      case 'shift':
        this.tone(520, 700, 0.18, 'sine', 0.12);
        break;
      case 'capture':
        this.tone(660, 990, 0.12, 'square', 0.08);
        this.tone(990, 1320, 0.16, 'square', 0.07, 0.08);
        break;
      case 'warn':
        this.tone(300, 300, 0.05, 'sine', 0.035);
        break;
      case 'chase':
        this.tone(160, 140, 0.18, 'sawtooth', 0.05);
        break;
      case 'land':
        this.tone(140, 60, 0.12, 'sine', 0.12);
        break;
      case 'lose':
        this.tone(440, 110, 0.6, 'sawtooth', 0.1);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.18, 'triangle', 0.1, i * 0.09));
        break;
      case 'tick':
        this.tone(880, 880, 0.06, 'sine', 0.06);
        break;
      case 'deny':
        this.tone(200, 180, 0.07, 'square', 0.04);
        break;
    }
  }
}
