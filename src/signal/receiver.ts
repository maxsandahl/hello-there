/**
 * Listens through the microphone and turns tones back into frames.
 *
 * Every few milliseconds we read an FFT and measure the level at the six known
 * frequencies. A tone "wins" when it is clearly louder than the others and the
 * background. A winner must hold for a couple of reads before it counts, which
 * filters out the blur between two tones. Because the sender never repeats a
 * tone, each new winner is exactly one symbol — no timing recovery needed.
 */
import {
  DATA_FREQS,
  FRAME_SYMBOLS,
  SYNC_FREQ,
  SYNC_TONE,
  decodeTones,
  type Frame,
} from "./protocol";

const FREQS = [...DATA_FREQS, SYNC_FREQ];
const POLL_MS = 6;
const STABLE_READS = 2; // consecutive reads a tone must win before it counts
const SYNC_READS = 6; // ~40 ms of sync tone to start a frame
const FRAME_TIMEOUT_MS = 700; // no new tone for this long → abandon the frame

export type ReceiverEvent =
  { type: "frame"; frame: Frame } | { type: "bad-frame"; reason: "checksum" | "interrupted" };

export class Receiver {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private spectrum = new Float32Array(0);
  private timer = 0;

  /** Levels (dB) at each of the 6 frequencies, for the on-screen meter. */
  levels = new Float32Array(FREQS.length).fill(-120);
  /** Index of the tone currently heard (0–4 data, 5 sync), or -1. */
  current = -1;
  /** Minimum dB lead over the runner-up for a tone to win. */
  margin = 9;
  /** Minimum dB above the surrounding band for a tone to win. */
  snr = 12;

  private candidate = -1;
  private candidateReads = 0;
  private accepted = -1;
  private syncReads = 0;
  private inFrame = false;
  private tones: number[] = [];
  private lastToneAt = 0;

  constructor(private onEvent: (e: ReceiverEvent) => void) {}

  get listening() {
    return this.timer !== 0;
  }

  /** Start from the microphone. Must be called from a tap (mobile browsers require it). */
  async startMic() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        // Voice processing would treat our tones as noise or echo and remove them.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.stream = stream;
    const ctx = new AudioContext();
    if (ctx.state === "suspended") await ctx.resume();
    this.ctx = ctx;
    this.attach(ctx, ctx.createMediaStreamSource(stream));
  }

  /** Listen to any audio node (used for the in-browser loopback test). */
  attach(ctx: AudioContext, source: AudioNode) {
    this.ctx = this.ctx ?? ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024; // ~21 ms window at 48 kHz, ~47 Hz per bin
    analyser.smoothingTimeConstant = 0;
    source.connect(analyser);
    this.analyser = analyser;
    this.spectrum = new Float32Array(analyser.frequencyBinCount);
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.poll(), POLL_MS);
  }

  stop() {
    window.clearInterval(this.timer);
    this.timer = 0;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
    this.analyser = null;
  }

  private poll() {
    const analyser = this.analyser;
    const ctx = this.ctx;
    if (!analyser || !ctx) return;
    analyser.getFloatFrequencyData(this.spectrum);
    const binHz = ctx.sampleRate / analyser.fftSize;
    const spec = this.spectrum;

    // Level at each tone (best of the 3 nearest bins).
    let best = -1;
    let bestDb = -Infinity;
    let secondDb = -Infinity;
    for (let i = 0; i < FREQS.length; i++) {
      const c = Math.round(FREQS[i]! / binHz);
      const db = Math.max(spec[c - 1] ?? -200, spec[c] ?? -200, spec[c + 1] ?? -200);
      this.levels[i] = db;
      if (db > bestDb) {
        secondDb = bestDb;
        bestDb = db;
        best = i;
      } else if (db > secondDb) {
        secondDb = db;
      }
    }

    // Background: median level over the 1.6–4.8 kHz band.
    const lo = Math.round(1600 / binHz);
    const hi = Math.round(4800 / binHz);
    const band = Array.from(spec.subarray(lo, hi)).sort((a, b) => a - b);
    const floor = band[band.length >> 1] ?? -120;

    const winner = bestDb - secondDb >= this.margin && bestDb - floor >= this.snr ? best : -1;
    this.current = winner;

    if (winner === this.candidate) this.candidateReads++;
    else {
      this.candidate = winner;
      this.candidateReads = 1;
    }

    const now = performance.now();
    if (this.inFrame && now - this.lastToneAt > FRAME_TIMEOUT_MS) {
      this.abandon("interrupted");
    }

    if (winner === -1) return;

    if (winner === SYNC_TONE) {
      this.syncReads = this.candidate === SYNC_TONE ? this.candidateReads : 0;
      if (this.syncReads >= SYNC_READS) {
        if (this.inFrame && this.tones.length > 0) this.abandon("interrupted");
        this.inFrame = false;
        this.accepted = SYNC_TONE;
        this.lastToneAt = now;
      }
      return;
    }

    if (this.candidateReads < STABLE_READS || winner === this.accepted) return;

    if (this.accepted === SYNC_TONE && !this.inFrame) {
      this.inFrame = true;
      this.tones = [];
    }
    this.accepted = winner;
    if (!this.inFrame) return;
    this.tones.push(winner);
    this.lastToneAt = now;

    if (this.tones.length === FRAME_SYMBOLS) {
      const frame = decodeTones(this.tones);
      this.inFrame = false;
      this.tones = [];
      if (frame) this.onEvent({ type: "frame", frame });
      else this.onEvent({ type: "bad-frame", reason: "checksum" });
    }
  }

  private abandon(reason: "interrupted") {
    this.inFrame = false;
    this.tones = [];
    this.accepted = -1;
    this.onEvent({ type: "bad-frame", reason });
  }
}
