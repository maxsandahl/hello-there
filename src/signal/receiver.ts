/**
 * Listens through the microphone and turns tones back into frames.
 *
 * Every few milliseconds we read an FFT and measure the level at each known
 * frequency. A tone "wins" when it is clearly louder than the others and the
 * background. A winner must hold for a couple of reads before it counts, which
 * filters out the blur between two tones. Because the sender never repeats a
 * tone, each new winner is exactly one symbol — no timing recovery needed.
 *
 * One detector runs per tone set ("signal" and "music") on the same spectrum,
 * so the phone decodes whichever one the laptop is playing.
 */
import {
  FRAME_SYMBOLS,
  SYNC_TONE,
  TONE_SETS,
  decodeTones,
  type Frame,
  type ToneSetName,
} from "./protocol";

const POLL_MS = 6;
const STABLE_READS = 2; // consecutive reads a tone must win before it counts
const SYNC_READS = 6; // ~40 ms of sync tone to start a frame
const FRAME_TIMEOUT_MS = 700; // no new tone for this long → abandon the frame

export type ReceiverEvent =
  | { type: "frame"; frame: Frame; via: ToneSetName }
  | { type: "bad-frame"; reason: "checksum" | "interrupted"; via: ToneSetName };

/** Decodes one tone set from a spectrum. */
export class Detector {
  readonly freqs: number[];
  levels: Float32Array;
  current = -1;
  lastHeard = 0;

  private candidate = -1;
  private candidateReads = 0;
  private accepted = -1;
  private inFrame = false;
  private tones: number[] = [];
  private lastToneAt = 0;

  constructor(
    readonly name: ToneSetName,
    private emit: (e: ReceiverEvent) => void,
  ) {
    const set = TONE_SETS[name];
    this.freqs = [...set.data, set.sync];
    this.levels = new Float32Array(this.freqs.length).fill(-120);
  }

  process(
    spec: Float32Array,
    binHz: number,
    floor: number,
    margin: number,
    snr: number,
    now: number,
  ) {
    let best = -1;
    let bestDb = -Infinity;
    let secondDb = -Infinity;
    for (let i = 0; i < this.freqs.length; i++) {
      const c = Math.round(this.freqs[i]! / binHz);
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

    const winner = bestDb - secondDb >= margin && bestDb - floor >= snr ? best : -1;
    this.current = winner;
    if (winner !== -1) this.lastHeard = now;

    if (winner === this.candidate) this.candidateReads++;
    else {
      this.candidate = winner;
      this.candidateReads = 1;
    }

    if (this.inFrame && now - this.lastToneAt > FRAME_TIMEOUT_MS) this.abandon();
    if (winner === -1) return;

    if (winner === SYNC_TONE) {
      if (this.candidateReads >= SYNC_READS) {
        if (this.inFrame && this.tones.length > 0) this.abandon();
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
      if (frame) this.emit({ type: "frame", frame, via: this.name });
      else this.emit({ type: "bad-frame", reason: "checksum", via: this.name });
    }
  }

  private abandon() {
    this.inFrame = false;
    this.tones = [];
    this.accepted = -1;
    this.emit({ type: "bad-frame", reason: "interrupted", via: this.name });
  }
}

export class Receiver {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private spectrum = new Float32Array(0);
  private timer = 0;
  private detectors: Detector[];

  /** Minimum dB lead over the runner-up for a tone to win. */
  margin = 9;
  /** Minimum dB above the surrounding band for a tone to win. */
  snr = 12;

  constructor(onEvent: (e: ReceiverEvent) => void) {
    this.detectors = (["signal", "music"] as const).map((n) => new Detector(n, onEvent));
  }

  get listening() {
    return this.timer !== 0;
  }

  /** The tone set heard most recently (for the meter). */
  private get active(): Detector {
    return this.detectors.reduce((a, b) => (b.lastHeard > a.lastHeard ? b : a));
  }

  get activeSet(): ToneSetName {
    return this.active.name;
  }

  /** Levels (dB) at the 6 frequencies of the active tone set. */
  get levels(): Float32Array {
    return this.active.levels;
  }

  /** Index of the tone currently heard (0–4 data, 5 sync), or -1. */
  get current(): number {
    return this.active.current;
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

    // Background: median level over the 1.6–4.8 kHz band (both tone sets live here).
    const lo = Math.round(1600 / binHz);
    const hi = Math.round(4800 / binHz);
    const band = Array.from(spec.subarray(lo, hi)).sort((a, b) => a - b);
    const floor = band[band.length >> 1] ?? -120;

    const now = performance.now();
    for (const d of this.detectors) d.process(spec, binHz, floor, this.margin, this.snr, now);
  }
}
