/**
 * Plays frames as tones through the speaker with the Web Audio API.
 * One sine oscillator, frequency stepped on the audio clock (sample-accurate),
 * looping the broadcast until stopped. Frames are scheduled ~1.5 s ahead.
 */
import { DATA_FREQS, SYNC_FREQ } from "./protocol";

export const SYNC_MS = 220;
export const GAP_MS = 90;
const LOOKAHEAD_S = 1.5;
const VOLUME = 0.55;

export interface BroadcastStatus {
  loop: number; // 1-based
  frame: number; // index of the frame currently playing
}

export class Broadcaster {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  private timer = 0;
  private uiTimers: number[] = [];
  private frames: number[][] = [];
  private next = 0; // next frame to schedule
  private loop = 0;
  private at = 0; // audio time the next frame starts
  symbolMs = 60;
  playing = false;
  onStatus: (s: BroadcastStatus | null) => void = () => {};

  /** For tests: route the tones somewhere other than the speakers too. */
  extraOutput: AudioNode | null = null;

  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") await this.ctx.resume();
    return this.ctx;
  }

  get context() {
    return this.ctx;
  }

  /** Three short beeps so a pilot with a dead screen hears that it started. */
  async countdown(beeps = 3) {
    const ctx = await this.ensureContext();
    const t0 = ctx.currentTime + 0.05;
    for (let i = 0; i < beeps; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = i === beeps - 1 ? 1320 : 880;
      g.gain.setValueAtTime(0, t0 + i * 0.5);
      g.gain.linearRampToValueAtTime(0.4, t0 + i * 0.5 + 0.01);
      g.gain.setValueAtTime(0.4, t0 + i * 0.5 + 0.16);
      g.gain.linearRampToValueAtTime(0, t0 + i * 0.5 + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + i * 0.5);
      o.stop(t0 + i * 0.5 + 0.2);
    }
    await new Promise((r) => setTimeout(r, beeps * 500 + 150));
  }

  /** A single beep (e.g. a low one when the broadcast stops). */
  async beep(freq = 440, ms = 250) {
    const ctx = await this.ensureContext();
    const t = ctx.currentTime + 0.02;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.4, t + 0.01);
    g.gain.setValueAtTime(0.4, t + ms / 1000 - 0.02);
    g.gain.linearRampToValueAtTime(0, t + ms / 1000);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + ms / 1000 + 0.02);
  }

  async start(frames: number[][]) {
    this.stop();
    const ctx = await this.ensureContext();
    this.frames = frames;
    this.next = 0;
    this.loop = 1;
    this.osc = ctx.createOscillator();
    this.gain = ctx.createGain();
    this.osc.type = "sine";
    this.gain.gain.value = 0;
    this.osc.connect(this.gain).connect(ctx.destination);
    if (this.extraOutput) this.gain.connect(this.extraOutput);
    this.osc.start();
    this.at = ctx.currentTime + 0.1;
    this.playing = true;
    this.schedule();
    this.timer = window.setInterval(() => this.schedule(), 200);
  }

  /** Swap in a new map mid-broadcast; takes effect from the next frame. */
  update(frames: number[][]) {
    this.frames = frames;
  }

  stop() {
    window.clearInterval(this.timer);
    this.uiTimers.forEach((t) => window.clearTimeout(t));
    this.uiTimers = [];
    if (this.ctx && this.gain && this.osc) {
      const now = this.ctx.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setValueAtTime(this.gain.gain.value, now);
      this.gain.gain.linearRampToValueAtTime(0, now + 0.02);
      this.osc.frequency.cancelScheduledValues(now);
      this.osc.stop(now + 0.05);
    }
    this.osc = null;
    this.gain = null;
    if (this.playing) this.onStatus(null);
    this.playing = false;
  }

  private schedule() {
    const ctx = this.ctx;
    const osc = this.osc;
    const gain = this.gain;
    if (!ctx || !osc || !gain) return;
    const sym = this.symbolMs / 1000;
    const ramp = 0.004;
    while (this.at < ctx.currentTime + LOOKAHEAD_S) {
      const frameIndex = this.next;
      const tones = this.frames[frameIndex]!;
      let t = this.at + GAP_MS / 1000;
      // Sync tone.
      osc.frequency.setValueAtTime(SYNC_FREQ, t);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(VOLUME, t + ramp);
      t += SYNC_MS / 1000;
      // Data tones (phase-continuous frequency steps, no clicks).
      for (const tone of tones) {
        osc.frequency.setValueAtTime(DATA_FREQS[tone]!, t);
        t += sym;
      }
      gain.gain.setValueAtTime(VOLUME, t - ramp);
      gain.gain.linearRampToValueAtTime(0, t);

      const startsIn = Math.max(0, (this.at - ctx.currentTime) * 1000);
      const loop = this.loop;
      this.uiTimers.push(
        window.setTimeout(() => this.onStatus({ loop, frame: frameIndex }), startsIn),
      );
      if (this.uiTimers.length > 64) this.uiTimers.splice(0, 32);

      this.at = t;
      this.next++;
      if (this.next >= this.frames.length) {
        this.next = 0;
        this.loop++;
      }
    }
  }
}
