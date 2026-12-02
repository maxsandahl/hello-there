/**
 * How map bytes become tones and back.
 *
 * A broadcast is a loop of frames: one per map row (0–15) plus a summary frame
 * (16) carrying a fingerprint of the whole map. Each frame is 8 bytes:
 *
 *   [header] [payload × 6] [crc-8]
 *   header = version (3 bits, bumps when the map changes) << 5 | frame index (5 bits)
 *
 * A payload is one map row (16 tiles × 3 bits). The 64 bits are sent as 32 two-bit symbols. Each symbol is one of 5 tones,
 * chosen *differentially*: tone = (previous tone + 1 + symbol) mod 5. So two
 * neighbouring tones are never the same, and the receiver needs no clock — every
 * change of pitch is exactly one symbol, whatever speed the laptop plays at.
 * A frame starts with a separate, higher "sync" tone.
 */
import { ROW_BYTES, SIZE, mapHash, packRow, type MapData } from "./map";

export const DATA_FREQS = [2000, 2400, 2800, 3200, 3600] as const;
export const SYNC_FREQ = 4400;

/**
 * Two "voices" carry the same bits. "signal" is the plain modem; "music" uses a
 * C-major pentatonic scale (C7 D7 E7 G7 A7, sync on C8), so any sequence of
 * symbols is a melody that never sounds out of key. The phone listens for both.
 */
export type ToneSetName = "signal" | "music";
export interface ToneSet {
  data: readonly number[]; // 5 frequencies
  sync: number;
}
export const TONE_SETS: Record<ToneSetName, ToneSet> = {
  signal: { data: DATA_FREQS, sync: SYNC_FREQ },
  music: { data: [2093.0, 2349.3, 2637.0, 3136.0, 3520.0], sync: 4186.0 },
};
export const SYNC_TONE = DATA_FREQS.length; // index 5 in "tone space"
export const PAYLOAD_BYTES = ROW_BYTES; // 6
export const FRAME_BYTES = PAYLOAD_BYTES + 2; // 8
export const FRAME_SYMBOLS = FRAME_BYTES * 4;
export const SUMMARY_FRAME = SIZE; // frame index 16
export const FRAMES_PER_LOOP = SIZE + 1;
/** Tone the differential chain starts from, so the first symbol's tone = its value. */
const START_TONE = DATA_FREQS.length - 1;

export function crc8(bytes: Uint8Array | number[]): number {
  let c = 0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
  }
  return c;
}

export interface Frame {
  version: number; // 0–7
  index: number; // 0–15 rows, 16 summary
  payload: Uint8Array; // 6 bytes
}

export function frameBytes(f: Frame): Uint8Array {
  const b = new Uint8Array(FRAME_BYTES);
  b[0] = ((f.version & 7) << 5) | (f.index & 31);
  b.set(f.payload.subarray(0, PAYLOAD_BYTES), 1);
  b[FRAME_BYTES - 1] = crc8(b.subarray(0, FRAME_BYTES - 1));
  return b;
}

/** Bytes → 2-bit symbols, most significant first. */
export function toSymbols(bytes: Uint8Array): number[] {
  const out: number[] = [];
  for (const b of bytes) for (let s = 6; s >= 0; s -= 2) out.push((b >> s) & 3);
  return out;
}

export function fromSymbols(symbols: number[]): Uint8Array {
  const out = new Uint8Array(symbols.length >> 2);
  for (let i = 0; i < symbols.length; i++) out[i >> 2]! |= (symbols[i]! & 3) << (6 - 2 * (i & 3));
  return out;
}

/** Symbols → tone indices 0–4, never repeating. */
export function toTones(symbols: number[]): number[] {
  let prev = START_TONE;
  return symbols.map((s) => (prev = (prev + 1 + s) % DATA_FREQS.length));
}

export function fromTones(tones: number[]): number[] {
  let prev = START_TONE;
  const n = DATA_FREQS.length;
  return tones.map((t) => {
    const s = (t - prev - 1 + 2 * n) % n;
    prev = t;
    return s;
  });
}

/** A received frame's tones → frame, or null if it is damaged. */
export function decodeTones(tones: number[]): Frame | null {
  if (tones.length !== FRAME_SYMBOLS) return null;
  const symbols = fromTones(tones);
  // Value 4 can't come from a real 2-bit symbol: a skipped or doubled tone.
  if (symbols.some((s) => s > 3)) return null;
  const b = fromSymbols(symbols);
  if (crc8(b.subarray(0, FRAME_BYTES - 1)) !== b[FRAME_BYTES - 1]) return null;
  return { version: b[0]! >> 5, index: b[0]! & 31, payload: b.slice(1, FRAME_BYTES - 1) };
}

/** Every frame of one broadcast loop, as tone indices. */
export function broadcastFrames(map: MapData, version: number): number[][] {
  const frames: number[][] = [];
  for (let r = 0; r < SIZE; r++) {
    frames.push(toTones(toSymbols(frameBytes({ version, index: r, payload: packRow(map, r) }))));
  }
  const h = mapHash(map);
  const summary = new Uint8Array(PAYLOAD_BYTES);
  summary.set([h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255]);
  frames.push(toTones(toSymbols(frameBytes({ version, index: SUMMARY_FRAME, payload: summary }))));
  return frames;
}

export function readHash(payload: Uint8Array): number {
  return ((payload[0]! << 24) | (payload[1]! << 16) | (payload[2]! << 8) | payload[3]!) >>> 0;
}
