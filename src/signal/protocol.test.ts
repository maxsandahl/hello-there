import { describe, expect, it } from "vitest";

import { Assembler } from "./assembler";
import { SIZE, mapHash, packRow, sampleIsland, unpackRow } from "./map";
import { FRAME_SYMBOLS, broadcastFrames, decodeTones, SUMMARY_FRAME } from "./protocol";

describe("map packing", () => {
  it("round-trips every row", () => {
    const map = sampleIsland();
    for (let i = 0; i < 8; i++) map[5 * SIZE + i] = i;
    for (let r = 0; r < SIZE; r++) {
      expect([...unpackRow(packRow(map, r))]).toEqual([...map.subarray(r * SIZE, (r + 1) * SIZE)]);
    }
  });
});

describe("tones", () => {
  const map = sampleIsland();
  const frames = broadcastFrames(map, 3);

  it("has 16 rows + a summary, 32 tones each, never repeating a tone", () => {
    expect(frames).toHaveLength(SIZE + 1);
    for (const f of frames) {
      expect(f).toHaveLength(FRAME_SYMBOLS);
      for (let i = 1; i < f.length; i++) expect(f[i]).not.toBe(f[i - 1]);
    }
  });

  it("decodes every frame back", () => {
    frames.forEach((tones, i) => {
      const f = decodeTones(tones);
      expect(f).not.toBeNull();
      expect(f!.index).toBe(i);
      expect(f!.version).toBe(3);
    });
  });

  it("rejects a frame with a wrong or missing tone", () => {
    const tones = [...frames[4]!];
    tones[10] = (tones[10]! + 2) % 5;
    expect(decodeTones(tones)).toBeNull();
    expect(decodeTones(frames[4]!.slice(1))).toBeNull();
  });
});

describe("assembler", () => {
  it("rebuilds and verifies the map, in any order", () => {
    const map = sampleIsland();
    map[3 * SIZE + 4] = 5;
    const frames = broadcastFrames(map, 1).map((t) => decodeTones(t)!);
    const a = new Assembler();
    // Second half of a loop first (we started listening late), then the rest.
    for (const f of [...frames.slice(9), ...frames.slice(0, 9)]) a.add(f);
    expect(a.status).toBe("verified");
    expect(mapHash(a.map())).toBe(mapHash(map));
  });

  it("starts over when the sender changes the map", () => {
    const a = new Assembler();
    const v1 = broadcastFrames(sampleIsland(), 1).map((t) => decodeTones(t)!);
    for (const f of v1.slice(0, 5)) a.add(f);
    expect(a.received).toBe(5);
    const changed = sampleIsland();
    changed[0] = 7;
    const v2 = broadcastFrames(changed, 2).map((t) => decodeTones(t)!);
    a.add(v2[0]!);
    expect(a.version).toBe(2);
    expect(a.received).toBe(1);
    expect(v2[SIZE]!.index).toBe(SUMMARY_FRAME);
  });
});

describe("route", () => {
  it("measures from the crash site to the nearest spring", async () => {
    const { routeToWater, emptyMap, WRECK, FRESHWATER } = await import("./map");
    const m = emptyMap();
    m[10 * SIZE + 4] = WRECK;
    m[6 * SIZE + 8] = FRESHWATER; // 4 tiles up, 4 right
    const r = routeToWater(m)!;
    expect(r.bearing).toBe("north-east");
    expect(r.meters).toBe(1400); // √32 × 250 m ≈ 1414 → nearest 50
  });
});
