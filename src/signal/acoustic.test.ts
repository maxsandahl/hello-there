/**
 * End-to-end check without a browser: synthesize what the speaker plays
 * (including the "Bä, bä, vita lamm" accompaniment and some noise), run it through
 * an FFT like the browser's AnalyserNode, and feed the real detectors.
 */
import { describe, expect, it } from "vitest";

import { sampleIsland } from "./map";
import { TONE_SETS, broadcastFrames, type Frame, type ToneSetName } from "./protocol";
import { Detector, type ReceiverEvent } from "./receiver";

const SR = 48000;
const FFT = 1024;
const SYM_S = 0.06;
const SYNC_S = 0.22;
const GAP_S = 0.09;

function synth(frames: number[][], mode: ToneSetName, withSong: boolean): Float32Array {
  const set = TONE_SETS[mode];
  const total = frames.reduce((s, f) => s + GAP_S + SYNC_S + f.length * SYM_S, 0.3);
  const out = new Float32Array(Math.ceil(total * SR));
  let t = 0.1;
  let phase = 0;
  const put = (freq: number, from: number, to: number, amp: number) => {
    for (let i = Math.floor(from * SR); i < Math.floor(to * SR) && i < out.length; i++) {
      phase += (2 * Math.PI * freq) / SR;
      out[i]! += amp * Math.sin(phase);
    }
  };
  for (const tones of frames) {
    t += GAP_S;
    put(set.sync, t, t + SYNC_S, 0.42);
    t += SYNC_S;
    for (const tone of tones) {
      put(set.data[tone]!, t, t + SYM_S, 0.42);
      t += SYM_S;
    }
  }
  if (withSong) {
    // Song melody + bass, loud, below 1.6 kHz.
    const melody = [523.25, 523.25, 783.99, 783.99, 880, 880, 783.99, 698.46, 659.25, 587.33];
    for (let i = 0; i < out.length; i++) {
      const s = i / SR;
      const n = melody[Math.floor(s / 0.42) % melody.length]!;
      out[i]! += 0.42 * Math.sin(2 * Math.PI * n * s) + 0.2 * Math.sin(2 * Math.PI * 261.63 * s);
    }
  }
  // Room noise.
  let seed = 1;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i]! += 0.02 * (seed / 2147483647 - 0.5);
  }
  return out;
}

/** Magnitude spectrum in dB with a Blackman window, like AnalyserNode. */
function spectrum(x: Float32Array, end: number): Float32Array {
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  for (let i = 0; i < FFT; i++) {
    const w =
      0.42 - 0.5 * Math.cos((2 * Math.PI * i) / FFT) + 0.08 * Math.cos((4 * Math.PI * i) / FFT);
    re[i] = (x[end - FFT + i] ?? 0) * w;
  }
  // Iterative radix-2 FFT.
  for (let i = 1, j = 0; i < FFT; i++) {
    let bit = FFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= FFT; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < FFT; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ar = re[i + k + len / 2]! * wr - im[i + k + len / 2]! * wi;
        const ai = re[i + k + len / 2]! * wi + im[i + k + len / 2]! * wr;
        re[i + k + len / 2] = re[i + k]! - ar;
        im[i + k + len / 2] = im[i + k]! - ai;
        re[i + k] = re[i + k]! + ar;
        im[i + k] = im[i + k]! + ai;
      }
    }
  }
  const db = new Float32Array(FFT / 2);
  for (let k = 0; k < FFT / 2; k++)
    db[k] = 20 * Math.log10(Math.hypot(re[k]!, im[k]!) / FFT + 1e-12);
  return db;
}

function listen(audio: Float32Array) {
  const got: { frame: Frame; via: ToneSetName }[] = [];
  let bad = 0;
  const onEvent = (e: ReceiverEvent) => {
    if (e.type === "frame") got.push({ frame: e.frame, via: e.via });
    else if (e.reason === "checksum") bad++;
  };
  const detectors = (["signal", "music"] as const).map((n) => new Detector(n, onEvent));
  const binHz = SR / FFT;
  const step = Math.round(0.006 * SR);
  for (let end = FFT; end <= audio.length; end += step) {
    const spec = spectrum(audio, end);
    const band = Array.from(spec.subarray(Math.round(1600 / binHz), Math.round(4800 / binHz))).sort(
      (a, b) => a - b,
    );
    const floor = band[band.length >> 1]!;
    for (const d of detectors) d.process(spec, binHz, floor, 9, 12, (end / SR) * 1000);
  }
  return { got, bad };
}

describe("acoustic loopback (synthesized)", () => {
  const frames = broadcastFrames(sampleIsland(), 2).slice(0, 4);

  it("decodes the plain signal", () => {
    const { got, bad } = listen(synth(frames, "signal", false));
    expect(got.map((g) => g.frame.index)).toEqual([0, 1, 2, 3]);
    expect(got.every((g) => g.via === "signal")).toBe(true);
    expect(bad).toBe(0);
  });

  it("decodes the music bells over the song", () => {
    const { got, bad } = listen(synth(frames, "music", true));
    expect(got.map((g) => g.frame.index)).toEqual([0, 1, 2, 3]);
    expect(got.every((g) => g.via === "music")).toBe(true);
    expect(bad).toBe(0);
  });
});
