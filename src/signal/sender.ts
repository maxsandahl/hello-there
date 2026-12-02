/**
 * Plays frames as tones through the speaker with the Web Audio API.
 * One sine oscillator, frequency stepped on the audio clock (sample-accurate),
 * looping the broadcast until stopped. Frames are scheduled ~1.5 s ahead.
 *
 * "music" mode plays the same symbols as plucked bell notes on a C-major
 * pentatonic scale, on top of the Swedish nursery song "Bä, bä, vita lamm"
 * (traditional), played in the low register with a bass line. The song sits
 * below 1.6 kHz — outside the band the phone decodes — so you hear the song
 * while the bells above it carry the map.
 */
import { TONE_SETS, type ToneSetName } from "./protocol";

export const SYNC_MS = 220;
export const GAP_MS = 90;
const LOOKAHEAD_S = 1.5;
const VOLUME = 0.55;
const MUSIC_DATA_VOLUME = 0.42;
const SONG_VOLUME = 0.42;
const SONG_LOW_VOLUME = 0.14;
const BASS_VOLUME = 0.2;
const BEAT_S = 0.42;

const N: Record<string, number> = {
  C4: 261.63,
  F4: 349.23,
  G4: 392.0,
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  F5: 698.46,
  G5: 783.99,
  A5: 880.0,
};
/** "Bä, bä, vita lamm" (traditional): [melody, beats, bass]. */
const SONG: [string, number, string][] = [
  // Bä, bä, vi-ta lamm, har du nå-gon ull?
  ["C5", 1, "C4"],
  ["C5", 1, "C4"],
  ["G5", 1, "C4"],
  ["G5", 1, "C4"],
  ["A5", 1, "F4"],
  ["A5", 1, "F4"],
  ["G5", 2, "C4"],
  ["F5", 1, "F4"],
  ["F5", 1, "F4"],
  ["E5", 1, "C4"],
  ["E5", 1, "C4"],
  ["D5", 1, "G4"],
  ["D5", 1, "G4"],
  ["C5", 2, "C4"],
  // Ja, ja, kä-ra barn, jag har säc-ken full.
  ["G5", 1, "C4"],
  ["G5", 1, "C4"],
  ["F5", 1, "F4"],
  ["F5", 1, "F4"],
  ["E5", 1, "C4"],
  ["E5", 1, "C4"],
  ["D5", 2, "G4"],
  ["G5", 1, "C4"],
  ["G5", 1, "C4"],
  ["F5", 1, "F4"],
  ["F5", 1, "F4"],
  ["E5", 1, "C4"],
  ["E5", 1, "C4"],
  ["D5", 2, "G4"],
  // Helg-dags-rock åt far och sön-dags-rock åt mor …
  ["C5", 1, "C4"],
  ["C5", 1, "C4"],
  ["G5", 1, "C4"],
  ["G5", 1, "C4"],
  ["A5", 1, "F4"],
  ["A5", 1, "F4"],
  ["G5", 2, "C4"],
  ["F5", 1, "F4"],
  ["F5", 1, "F4"],
  ["E5", 1, "C4"],
  ["E5", 1, "C4"],
  ["D5", 1, "G4"],
  ["D5", 1, "G4"],
  ["C5", 2, "C4"],
];

type Voice = { osc: OscillatorNode; gain: GainNode };

export interface BroadcastStatus {
  loop: number; // 1-based
  frame: number; // index of the frame currently playing
}

export class Broadcaster {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;
  /** Song voices (music mode): melody, melody an octave down, bass. */
  private song: Voice[] = [];
  private songAt = 0;
  private songIndex = 0;
  private timer = 0;
  private uiTimers: number[] = [];
  private frames: number[][] = [];
  private next = 0; // next frame to schedule
  private loop = 0;
  private at = 0; // audio time the next frame starts
  symbolMs = 60;
  mode: ToneSetName = "signal";
  playing = false;
  onStatus: (s: BroadcastStatus | null) => void = () => {};

  /** For tests: route the tones somewhere other than the speakers too. */
  extraOutput: AudioNode | null = null;

  async ensureContext(): Promise<AudioContext> {
    // A closed context (or one stuck after sleep / an output-device change) stays silent: start a fresh one.
    if (!this.ctx || this.ctx.state === "closed") this.ctx = new AudioContext();
    if (this.ctx.state !== "running") {
      await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 500))]);
      if ((this.ctx.state as string) !== "running" && !this.playing) {
        void this.ctx.close().catch(() => {});
        this.ctx = new AudioContext();
        await this.ctx.resume().catch(() => {});
      }
    }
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

  async start(frames: number[][], mode: ToneSetName = "signal") {
    this.stop();
    const ctx = await this.ensureContext();
    this.mode = mode;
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
    if (mode === "music") {
      const voice = (type: OscillatorType) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        gain.gain.value = 0;
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        return { osc, gain };
      };
      this.song = [voice("sine"), voice("sine"), voice("sine")];
      this.songIndex = 0;
      this.songAt = ctx.currentTime + 0.1;
    }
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
      for (const v of this.song) {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.linearRampToValueAtTime(0, now + 0.05);
        v.osc.frequency.cancelScheduledValues(now);
        v.osc.stop(now + 0.1);
      }
    }
    this.song = [];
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
    const set = TONE_SETS[this.mode];
    const music = this.mode === "music";
    const vol = music ? MUSIC_DATA_VOLUME : VOLUME;
    if (music) this.scheduleSong(ctx.currentTime + LOOKAHEAD_S);
    while (this.at < ctx.currentTime + LOOKAHEAD_S) {
      const frameIndex = this.next;
      const tones = this.frames[frameIndex]!;
      let t = this.at + GAP_MS / 1000;
      const frameEnd = t + SYNC_MS / 1000 + tones.length * sym;

      // Sync tone.
      osc.frequency.setValueAtTime(set.sync, t);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(vol, t + (music ? 0.02 : ramp));
      t += SYNC_MS / 1000;

      // Data tones (phase-continuous frequency steps, no clicks).
      for (const tone of tones) {
        const f = set.data[tone]!;
        osc.frequency.setValueAtTime(f, t);
        if (music) {
          // Plucked note: quick swell, then a gentle fall — still loud enough to decode.
          gain.gain.setValueAtTime(vol * 0.45, t);
          gain.gain.linearRampToValueAtTime(vol, t + Math.min(0.015, sym * 0.25));
          gain.gain.linearRampToValueAtTime(vol * 0.7, t + sym * 0.95);
        }
        t += sym;
      }
      gain.gain.setValueAtTime(music ? vol * 0.7 : vol, t - ramp);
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

  /** Queue song notes up to `until`, looping the song. */
  private scheduleSong(until: number) {
    const [mel, low, bass] = this.song;
    if (!mel || !low || !bass) return;
    while (this.songAt < until) {
      const [note, beats, root] = SONG[this.songIndex]!;
      const t = this.songAt;
      const len = beats * BEAT_S;
      const pluck = (v: Voice, f: number, peak: number) => {
        v.osc.frequency.setValueAtTime(f, t);
        v.gain.gain.setValueAtTime(0, t);
        v.gain.gain.linearRampToValueAtTime(peak, t + 0.02);
        v.gain.gain.setTargetAtTime(peak * 0.35, t + 0.03, len * 0.45);
        v.gain.gain.setValueAtTime(peak * 0.3, t + len - 0.03);
        v.gain.gain.linearRampToValueAtTime(0, t + len - 0.005);
      };
      pluck(mel, N[note]!, SONG_VOLUME);
      pluck(low, N[note]! / 2, SONG_LOW_VOLUME);
      pluck(bass, N[root]!, BASS_VOLUME);
      this.songAt += len;
      this.songIndex = (this.songIndex + 1) % SONG.length;
    }
  }
}
