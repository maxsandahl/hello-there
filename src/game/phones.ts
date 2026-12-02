/**
 * Host side of the phone players: who is connected, and where each phone's
 * silhouette lands in the world. Every phone owns one "slot" — a square-ish
 * window over the chasm. The gap is shared equally between connected phones,
 * so with more phones each one only has to fill a smaller piece of the bridge.
 */
import { PLAYER_COLORS, unpackMask, type Room } from "./net";
import type { World } from "./world";

export const PHONE_GRID = 40;
const TIMEOUT_MS = 4000;

export interface Phone {
  id: string;
  name: string;
  color: string;
  mask: Uint8Array; // PHONE_GRID × PHONE_GRID
  lastSeen: number;
}

export interface Slot {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class PhoneHub {
  phones = new Map<string, Phone>();
  private colorIndex = 0;
  onChange: () => void = () => {};

  constructor(private room: Room) {
    room.on("hello", (p) => {
      this.touch(String(p.id), String(p.name ?? "Phone"));
      this.broadcastRoster();
    });
    room.on("mask", (p) => {
      const phone = this.touch(String(p.id), String(p.name ?? "Phone"));
      if (typeof p.bits === "string") phone.mask = unpackMask(p.bits, PHONE_GRID * PHONE_GRID);
    });
    room.on("bye", (p) => {
      if (this.phones.delete(String(p.id))) this.changed();
    });
  }

  private touch(id: string, name: string): Phone {
    let phone = this.phones.get(id);
    if (!phone) {
      phone = {
        id,
        name,
        color: PLAYER_COLORS[this.colorIndex++ % PLAYER_COLORS.length]!,
        mask: new Uint8Array(PHONE_GRID * PHONE_GRID),
        lastSeen: performance.now(),
      };
      this.phones.set(id, phone);
      this.changed();
    }
    phone.lastSeen = performance.now();
    phone.name = name;
    return phone;
  }

  private changed() {
    this.broadcastRoster();
    this.onChange();
  }

  broadcastRoster() {
    const list = [...this.phones.values()];
    this.room.send("roster", {
      players: list.map((p, i) => ({ id: p.id, color: p.color, slot: i + 1, of: list.length })),
    });
  }

  /** Drop phones that went quiet. Call once per frame. */
  prune(now: number) {
    for (const [id, p] of this.phones) {
      if (now - p.lastSeen > TIMEOUT_MS) {
        this.phones.delete(id);
        this.changed();
      }
    }
  }

  /** Slot rectangles (in grid cells) for the current phones, left to right over the gap. */
  slots(world: World): Slot[] {
    const n = this.phones.size;
    if (n === 0) return [];
    const gap = world.rightStart - world.leftEnd;
    const w = gap / n;
    const h = Math.min(w, world.h * 0.55);
    const y = world.cliffTop - h * 0.5;
    return [...this.phones.values()].map((_, i) => ({ x: world.leftEnd + i * w, y, w, h }));
  }

  /** Paint every phone's silhouette into `target` (a world-sized mask) and per-phone layers. */
  paint(world: World, target: Uint8Array, layers: Uint8Array[]): Slot[] {
    const slots = this.slots(world);
    const phones = [...this.phones.values()];
    phones.forEach((phone, i) => {
      const slot = slots[i]!;
      const layer = layers[i]!;
      layer.fill(0);
      const x0 = Math.max(0, Math.floor(slot.x));
      const x1 = Math.min(world.w, Math.ceil(slot.x + slot.w));
      const y0 = Math.max(0, Math.floor(slot.y));
      const y1 = Math.min(world.h, Math.ceil(slot.y + slot.h));
      for (let y = y0; y < y1; y++) {
        const py = Math.min(PHONE_GRID - 1, Math.floor(((y - slot.y) / slot.h) * PHONE_GRID));
        for (let x = x0; x < x1; x++) {
          const px = Math.min(PHONE_GRID - 1, Math.floor(((x - slot.x) / slot.w) * PHONE_GRID));
          if (phone.mask[py * PHONE_GRID + px]) {
            const i2 = y * world.w + x;
            target[i2] = 1;
            layer[i2] = 1;
          }
        }
      }
    });
    return slots;
  }
}
