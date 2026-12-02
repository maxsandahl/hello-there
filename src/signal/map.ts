/**
 * The survey map: 16 × 16 tiles, eight tile types, 3 bits per tile.
 * A row packs into 6 bytes, the whole map into 96 bytes.
 */
export const SIZE = 16;
export const BITS_PER_TILE = 3;
export const ROW_BYTES = (SIZE * BITS_PER_TILE) / 8; // 6
/** One tile on the ground, for distances on the phone. */
export const METERS_PER_TILE = 250;

export const TILES = [
  { name: "Ocean", key: "1", color: "#1b5d8c" },
  { name: "Sand", key: "2", color: "#e3cf91" },
  { name: "Grass", key: "3", color: "#6fbf5e" },
  { name: "Forest", key: "4", color: "#2f7d46" },
  { name: "Rock", key: "5", color: "#8d8577" },
  { name: "Freshwater", key: "6", color: "#4fd8f0" },
  { name: "Trail", key: "7", color: "#a0703f" },
  { name: "Crash site", key: "8", color: "#5b5f66" },
] as const;

export type Tile = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const OCEAN: Tile = 0;
export const SAND: Tile = 1;
export const GRASS: Tile = 2;
export const FOREST: Tile = 3;
export const ROCK: Tile = 4;
export const FRESHWATER: Tile = 5;
export const TRAIL: Tile = 6;
export const WRECK: Tile = 7;

/** Row-major, SIZE*SIZE values 0–7. */
export type MapData = Uint8Array;

export function emptyMap(): MapData {
  return new Uint8Array(SIZE * SIZE);
}

/** Pack one row MSB-first: 16 tiles × 3 bits = 6 bytes. */
export function packRow(map: MapData, row: number): Uint8Array {
  const out = new Uint8Array(ROW_BYTES);
  for (let x = 0; x < SIZE; x++) {
    const v = map[row * SIZE + x]! & 7;
    for (let b = 0; b < BITS_PER_TILE; b++) {
      if (v & (1 << (BITS_PER_TILE - 1 - b))) {
        const bit = x * BITS_PER_TILE + b;
        out[bit >> 3]! |= 0x80 >> (bit & 7);
      }
    }
  }
  return out;
}

export function unpackRow(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(SIZE);
  for (let x = 0; x < SIZE; x++) {
    let v = 0;
    for (let b = 0; b < BITS_PER_TILE; b++) {
      const bit = x * BITS_PER_TILE + b;
      v = (v << 1) | ((bytes[bit >> 3]! >> (7 - (bit & 7))) & 1);
    }
    out[x] = v;
  }
  return out;
}

export function packMap(map: MapData): Uint8Array {
  const out = new Uint8Array(SIZE * ROW_BYTES);
  for (let r = 0; r < SIZE; r++) out.set(packRow(map, r), r * ROW_BYTES);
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

/** A detailed starting island: beach, meadows, forest, a ridge, the wreck and its trail. */
export function sampleIsland(): MapData {
  const m = emptyMap();
  const set = (x: number, y: number, t: Tile) => {
    if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) m[y * SIZE + x] = t;
  };
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (x - 7.5) / 6.6;
      const dy = (y - 7.8) / 6;
      const wobble = 0.16 * Math.sin(x * 1.3 + y * 0.7) + 0.1 * Math.cos(y * 2.1 - x * 0.8);
      const d = dx * dx + dy * dy + wobble;
      if (d < 1) set(x, y, d > 0.72 ? SAND : GRASS);
      if (d < 0.55 && (x * 7 + y * 3) % 5 < 3 && x > 6) set(x, y, FOREST);
    }
  }
  // A rocky ridge in the north-west.
  for (const [x, y] of [
    [4, 4],
    [5, 4],
    [5, 5],
    [6, 5],
    [4, 5],
    [6, 6],
    [5, 3],
  ] as const)
    set(x, y, ROCK);
  // The wreck on the southern beach, with debris.
  for (const [x, y] of [
    [6, 13],
    [7, 13],
    [7, 12],
  ] as const)
    set(x, y, WRECK);
  // A trail from the wreck heading inland — where it leads is up to the judge.
  for (const [x, y] of [
    [8, 11],
    [8, 10],
    [9, 9],
  ] as const)
    set(x, y, TRAIL);
  return m;
}

export interface Route {
  meters: number;
  bearing: string; // e.g. "north-east"
  from: { x: number; y: number };
  to: { x: number; y: number };
}

const DIRECTIONS = [
  "north",
  "north-east",
  "east",
  "south-east",
  "south",
  "south-west",
  "west",
  "north-west",
];

/** From the middle of the crash site to the nearest freshwater tile. */
export function routeToWater(map: MapData): Route | null {
  const wreck: { x: number; y: number }[] = [];
  const water: { x: number; y: number }[] = [];
  for (let i = 0; i < map.length; i++) {
    const p = { x: i % SIZE, y: Math.floor(i / SIZE) };
    if (map[i] === WRECK) wreck.push(p);
    if (map[i] === FRESHWATER) water.push(p);
  }
  if (!wreck.length || !water.length) return null;
  const from = {
    x: wreck.reduce((s, p) => s + p.x, 0) / wreck.length,
    y: wreck.reduce((s, p) => s + p.y, 0) / wreck.length,
  };
  let to = water[0]!;
  let best = Infinity;
  for (const p of water) {
    const d = Math.hypot(p.x - from.x, p.y - from.y);
    if (d < best) {
      best = d;
      to = p;
    }
  }
  const angle = (Math.atan2(to.x - from.x, -(to.y - from.y)) * 180) / Math.PI; // 0 = north
  const bearing = DIRECTIONS[Math.round(((angle + 360) % 360) / 45) % 8]!;
  return { meters: Math.round((best * METERS_PER_TILE) / 50) * 50, bearing, from, to };
}
