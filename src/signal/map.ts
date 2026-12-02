/**
 * The survey map: 16 × 16 tiles, four tile types, 2 bits per tile.
 * A whole map packs into 64 bytes (4 bytes per row).
 */
export const SIZE = 16;

export const TILES = [
  { name: "Ocean", key: "1", color: "#1b5d8c" },
  { name: "Land", key: "2", color: "#6fbf5e" },
  { name: "Rock", key: "3", color: "#8d8577" },
  { name: "Freshwater", key: "4", color: "#6ff0ff" },
] as const;

export type Tile = 0 | 1 | 2 | 3;
export const OCEAN: Tile = 0;
export const FRESHWATER: Tile = 3;

/** Row-major, SIZE*SIZE values 0–3. */
export type MapData = Uint8Array;

export function emptyMap(): MapData {
  return new Uint8Array(SIZE * SIZE);
}

/** Pack one row into 4 bytes: tile 0 sits in the top two bits of byte 0. */
export function packRow(map: MapData, row: number): Uint8Array {
  const out = new Uint8Array(4);
  for (let x = 0; x < SIZE; x++) {
    out[x >> 2]! |= (map[row * SIZE + x]! & 3) << (6 - 2 * (x & 3));
  }
  return out;
}

export function unpackRow(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(SIZE);
  for (let x = 0; x < SIZE; x++) out[x] = (bytes[x >> 2]! >> (6 - 2 * (x & 3))) & 3;
  return out;
}

export function packMap(map: MapData): Uint8Array {
  const out = new Uint8Array(SIZE * 4);
  for (let r = 0; r < SIZE; r++) out.set(packRow(map, r), r * 4);
  return out;
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC32_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Fingerprint of the whole map, sent at the end of every broadcast loop. */
export function mapHash(map: MapData): number {
  return crc32(packMap(map));
}

/** A rough island so the laptop never starts on a blank sea. */
export function sampleIsland(): MapData {
  const m = emptyMap();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (x - 7.5) / 6.2;
      const dy = (y - 8) / 5.4;
      const wobble = 0.18 * Math.sin(x * 1.7 + y * 0.9) + 0.12 * Math.cos(y * 2.3 - x);
      const d = dx * dx + dy * dy + wobble;
      if (d < 1) m[y * SIZE + x] = 1;
      if (d < 0.25 && (x + y) % 3 === 0) m[y * SIZE + x] = 2;
    }
  }
  return m;
}
