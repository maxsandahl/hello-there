import { describe, expect, it } from "vitest";

import {
  FOREST,
  FRESHWATER,
  GRASS,
  OCEAN,
  ROCK,
  SIZE,
  TRAIL,
  WRECK,
  emptyMap,
  sampleIsland,
  type MapData,
} from "./map";
import { SPEED_KMH, findWaterRoute } from "./pathfind";

const at = (m: MapData, x: number, y: number) => m[y * SIZE + x]!;
const set = (m: MapData, x: number, y: number, t: number) => (m[y * SIZE + x] = t);

/** Fill a rectangle of land. */
function land(t = GRASS) {
  const m = emptyMap();
  for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) set(m, x, y, t);
  return m;
}

describe("findWaterRoute", () => {
  it("walks straight across open meadow", () => {
    const m = land();
    set(m, 2, 8, WRECK);
    set(m, 12, 8, FRESHWATER);
    const r = findWaterRoute(m);
    expect(r.kind).toBe("route");
    if (r.kind !== "route") return;
    expect(r.path[0]).toEqual({ x: 2, y: 8 });
    expect(r.path.at(-1)).toEqual({ x: 12, y: 8 });
    expect(r.meters).toBe(2500);
    expect(r.legs).toEqual([{ direction: "east", meters: 2500, terrain: "meadow" }]);
  });

  it("never crosses a mountain, even when going around is much longer", () => {
    const m = land();
    set(m, 2, 8, WRECK);
    set(m, 12, 8, FRESHWATER);
    for (let y = 5; y <= 11; y++) set(m, 7, y, ROCK);
    const r = findWaterRoute(m);
    if (r.kind !== "route") throw new Error("no route");
    expect(r.path.some((p) => at(m, p.x, p.y) === ROCK)).toBe(false);
  });

  it("prefers a longer trail over a shorter forest slog", () => {
    const m = land(FOREST);
    set(m, 2, 8, WRECK);
    set(m, 12, 8, FRESHWATER);
    // Trail that detours one row north.
    for (let x = 3; x <= 11; x++) set(m, x, 7, TRAIL);
    const r = findWaterRoute(m);
    if (r.kind !== "route") throw new Error("no route");
    const onTrail = r.path.filter((p) => at(m, p.x, p.y) === TRAIL).length;
    expect(onTrail).toBeGreaterThan(5);
  });

  it("reports when a mountain ridge walls off the spring", () => {
    const m = land();
    for (let y = 0; y < SIZE; y++) set(m, 8, y, ROCK);
    set(m, 2, 8, WRECK);
    set(m, 12, 8, FRESHWATER);
    expect(findWaterRoute(m).kind).toBe("unreachable");
  });

  it("slips through a one-tile pass in the mountains", () => {
    const m = land();
    for (let y = 0; y < SIZE; y++) set(m, 8, y, ROCK);
    set(m, 8, 3, GRASS); // the pass
    set(m, 2, 8, WRECK);
    set(m, 12, 8, FRESHWATER);
    const r = findWaterRoute(m);
    if (r.kind !== "route") throw new Error("no route");
    expect(r.path).toContainEqual({ x: 8, y: 3 });
  });

  it("can't squeeze diagonally between peaks that touch at the corners", () => {
    const m = land();
    for (let k = 0; k < SIZE; k++) set(m, k, k, ROCK); // a diagonal ridge
    set(m, 12, 3, WRECK);
    set(m, 3, 12, FRESHWATER);
    expect(findWaterRoute(m).kind).toBe("unreachable");
  });

  it("reports when the spring is cut off by the sea", () => {
    const m = land();
    for (let y = 0; y < SIZE; y++) set(m, 8, y, OCEAN);
    set(m, 2, 8, WRECK);
    set(m, 12, 8, FRESHWATER);
    expect(findWaterRoute(m).kind).toBe("unreachable");
  });

  it("reports a missing crash site or spring", () => {
    expect(findWaterRoute(sampleIsland())).toEqual({ kind: "missing", what: "freshwater" });
    const m = land();
    set(m, 3, 3, FRESHWATER);
    expect(findWaterRoute(m)).toEqual({ kind: "missing", what: "crash site" });
  });

  it("finds a valid path on hundreds of random maps", () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let routes = 0;
    for (let n = 0; n < 500; n++) {
      const m = emptyMap();
      for (let i = 0; i < m.length; i++) m[i] = Math.floor(rnd() * 7); // anything but wreck
      set(m, Math.floor(rnd() * SIZE), Math.floor(rnd() * SIZE), WRECK);
      const r = findWaterRoute(m);
      if (r.kind !== "route") continue;
      routes++;
      expect(at(m, r.path[0]!.x, r.path[0]!.y)).toBe(WRECK);
      expect(at(m, r.path.at(-1)!.x, r.path.at(-1)!.y)).toBe(FRESHWATER);
      for (let k = 1; k < r.path.length; k++) {
        const a = r.path[k - 1]!;
        const b = r.path[k]!;
        expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBe(1); // neighbours
        expect(SPEED_KMH[at(m, b.x, b.y)]).toBeGreaterThan(0); // never through the sea
      }
    }
    expect(routes).toBeGreaterThan(100);
  });
});
