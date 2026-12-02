/**
 * Finds the fastest walk from the crash site to fresh water, on the phone,
 * offline. Dijkstra over the 16 × 16 tiles with 8-way moves, where each step
 * costs the time it takes to walk it on that terrain. Works on any map the
 * judge draws: it only needs the tiles that arrived over sound.
 */
import {
  FOREST,
  FRESHWATER,
  GRASS,
  METERS_PER_TILE,
  OCEAN,
  ROCK,
  SAND,
  SIZE,
  TRAIL,
  WRECK,
  type MapData,
} from "./map";

/** Walking speed on each tile type, km/h. 0 = impassable. */
export const SPEED_KMH: Record<number, number> = {
  [OCEAN]: 0,
  [SAND]: 3,
  [GRASS]: 4,
  [FOREST]: 2,
  [ROCK]: 0, // mountains: too steep, walk around them
  [FRESHWATER]: 3,
  [TRAIL]: 5,
  [WRECK]: 3,
};

export const TERRAIN_NAMES: Record<number, string> = {
  [SAND]: "beach",
  [GRASS]: "meadow",
  [FOREST]: "forest",
  [FRESHWATER]: "water's edge",
  [TRAIL]: "trail",
  [WRECK]: "wreckage",
};

export interface Point {
  x: number;
  y: number;
}

export interface Leg {
  direction: string; // "north-east"
  meters: number;
  terrain: string; // what most of the leg crosses
}

export type WaterRoute =
  | {
      kind: "route";
      path: Point[]; // wreck tile … spring tile
      meters: number;
      minutes: number;
      straightMeters: number;
      bearing: string; // straight-line direction to the spring
      legs: Leg[];
    }
  | { kind: "missing"; what: "crash site" | "freshwater" }
  | { kind: "unreachable" };

const DIRS = [
  { dx: 0, dy: -1, name: "north" },
  { dx: 1, dy: -1, name: "north-east" },
  { dx: 1, dy: 0, name: "east" },
  { dx: 1, dy: 1, name: "south-east" },
  { dx: 0, dy: 1, name: "south" },
  { dx: -1, dy: 1, name: "south-west" },
  { dx: -1, dy: 0, name: "west" },
  { dx: -1, dy: -1, name: "north-west" },
];

function bearingName(dx: number, dy: number) {
  const angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return DIRS[Math.round(((angle + 360) % 360) / 45) % 8]!.name;
}

/** Minutes to walk from the centre of tile a to the centre of tile b (half on each). */
function stepMinutes(ta: number, tb: number, tiles: number) {
  const km = (tiles * METERS_PER_TILE) / 1000;
  return (km / 2 / SPEED_KMH[ta]! + km / 2 / SPEED_KMH[tb]!) * 60;
}

/** Tiny binary heap keyed on cost. */
class Heap {
  private items: [number, number][] = [];
  get size() {
    return this.items.length;
  }
  push(cost: number, node: number) {
    const a = this.items;
    a.push([cost, node]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]![0] <= a[i]![0]) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]![0] < a[m]![0]) m = l;
        if (r < a.length && a[r]![0] < a[m]![0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

export function findWaterRoute(map: MapData): WaterRoute {
  const n = SIZE * SIZE;
  const starts: number[] = [];
  let hasWater = false;
  for (let i = 0; i < n; i++) {
    if (map[i] === WRECK) starts.push(i);
    if (map[i] === FRESHWATER) hasWater = true;
  }
  if (!starts.length) return { kind: "missing", what: "crash site" };
  if (!hasWater) return { kind: "missing", what: "freshwater" };

  const passable = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < SIZE && y < SIZE && SPEED_KMH[map[y * SIZE + x]!]! > 0;

  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new Heap();
  for (const s of starts) {
    cost[s] = 0;
    heap.push(0, s);
  }

  let goal = -1;
  while (heap.size) {
    const [c, i] = heap.pop();
    if (c > cost[i]!) continue;
    if (map[i] === FRESHWATER) {
      goal = i;
      break;
    }
    const x = i % SIZE;
    const y = (i - x) / SIZE;
    for (const d of DIRS) {
      const nx = x + d.dx;
      const ny = y + d.dy;
      if (!passable(nx, ny)) continue;
      // No cutting corners past the sea or a mountain.
      if (d.dx && d.dy && (!passable(x + d.dx, y) || !passable(x, y + d.dy))) continue;
      const j = ny * SIZE + nx;
      const nc = c + stepMinutes(map[i]!, map[j]!, d.dx && d.dy ? Math.SQRT2 : 1);
      if (nc < cost[j]!) {
        cost[j] = nc;
        prev[j] = i;
        heap.push(nc, j);
      }
    }
  }
  if (goal === -1) return { kind: "unreachable" };

  const path: Point[] = [];
  for (let i = goal; i !== -1; i = prev[i]!) path.unshift({ x: i % SIZE, y: Math.floor(i / SIZE) });

  // Walking directions: merge consecutive steps that go the same way.
  const legs: (Leg & { counts: Map<string, number> })[] = [];
  let meters = 0;
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1]!;
    const b = path[k]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = (dx && dy ? Math.SQRT2 : 1) * METERS_PER_TILE;
    meters += dist;
    const direction = DIRS.find((d) => d.dx === dx && d.dy === dy)!.name;
    const terrain = TERRAIN_NAMES[map[b.y * SIZE + b.x]!] ?? "ground";
    const last = legs[legs.length - 1];
    if (last && last.direction === direction) {
      last.meters += dist;
      last.counts.set(terrain, (last.counts.get(terrain) ?? 0) + 1);
    } else {
      legs.push({ direction, meters: dist, terrain, counts: new Map([[terrain, 1]]) });
    }
  }

  const from = path[0]!;
  const to = path[path.length - 1]!;
  return {
    kind: "route",
    path,
    meters: Math.round(meters / 10) * 10,
    minutes: Math.max(1, Math.round(cost[goal]!)),
    straightMeters:
      Math.round((Math.hypot(to.x - from.x, to.y - from.y) * METERS_PER_TILE) / 10) * 10,
    bearing: bearingName(to.x - from.x, to.y - from.y),
    legs: legs.map(({ counts, direction, meters: m }) => ({
      direction,
      meters: Math.round(m / 10) * 10,
      terrain: [...counts.entries()].sort((p, q) => q[1] - p[1])[0]![0],
    })),
  };
}
