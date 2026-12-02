/**
 * Collects verified frames into a map on the receiving phone.
 * Rows can arrive in any order and across several broadcast loops; a new
 * version number means the sender changed the map, so we start over.
 */
import { SIZE, mapHash, unpackRow, type MapData } from "./map";
import { SUMMARY_FRAME, readHash, type Frame } from "./protocol";

export type MapStatus = "waiting" | "receiving" | "verified" | "mismatch";

export class Assembler {
  version: number | null = null;
  rows: (Uint8Array | null)[] = Array.from({ length: SIZE }, () => null);
  expectedHash: number | null = null;
  status: MapStatus = "waiting";
  /** Bumped on every change, so React can re-render cheaply. */
  revision = 0;
  lastRow = -1;

  reset() {
    this.version = null;
    this.rows = Array.from({ length: SIZE }, () => null);
    this.expectedHash = null;
    this.status = "waiting";
    this.lastRow = -1;
    this.revision++;
  }

  get received() {
    return this.rows.filter(Boolean).length;
  }

  /** Returns true if the frame changed anything. */
  add(frame: Frame): boolean {
    if (this.version !== null && frame.version !== this.version) {
      // The sender is broadcasting a different map now.
      this.reset();
    }
    this.version = frame.version;

    if (frame.index === SUMMARY_FRAME) {
      const h = readHash(frame.payload);
      if (this.expectedHash === h && this.status !== "mismatch") return false;
      this.expectedHash = h;
    } else if (frame.index < SIZE) {
      if (this.rows[frame.index] && this.status === "verified") return false;
      this.rows[frame.index] = unpackRow(frame.payload);
      this.lastRow = frame.index;
    } else {
      return false;
    }
    if (this.status === "waiting") this.status = "receiving";
    this.check();
    this.revision++;
    return true;
  }

  map(): MapData {
    const m = new Uint8Array(SIZE * SIZE);
    this.rows.forEach((r, y) => r && m.set(r, y * SIZE));
    return m;
  }

  private check() {
    if (this.expectedHash === null || this.rows.some((r) => !r)) return;
    if (mapHash(this.map()) === this.expectedHash) {
      this.status = "verified";
    } else {
      // A row slipped through with a lucky checksum, or rows from two maps mixed:
      // drop the rows and let the next loop refill them.
      this.status = "mismatch";
      this.rows = Array.from({ length: SIZE }, () => null);
    }
  }
}
