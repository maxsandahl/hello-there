/**
 * Level geometry and the walker's physics, all in grid cells.
 *
 * Solid ground = the level's two cliffs OR any cell of the player's silhouette
 * mask. The walker only ever moves right; it climbs small steps, waits at
 * walls, gets lifted when a silhouette rises under it, and falls otherwise.
 */
export interface LevelDef {
  name: string;
  hint: string;
  /** Fraction of the screen width covered by the gap. */
  gap: number;
}

export const LEVELS: LevelDef[] = [
  { name: "The first step", hint: "Hold your forearm sideways across the gap", gap: 0.26 },
  { name: "Hold hands", hint: "Too wide for one person — join hands to span it", gap: 0.52 },
];

export type HeroState = "walk" | "blocked" | "fall" | "dead" | "won";

export interface Hero {
  x: number; // centre column
  y: number; // feet: the row the hero stands on top of
  vy: number;
  state: HeroState;
  t: number; // seconds in the current dead/won state
  phase: number; // walk animation phase
  air: number; // seconds without ground under the feet
}

export const HERO_W = 5;
export const HERO_H = 9;
const MAX_STEP = 3; // rows the hero can step up without stopping
const GRAVITY = 160; // cells/s²
const MAX_FALL = 90; // cells/s
/** Ground may vanish this long (camera flicker, a late phone frame) before the walker falls. */
const COYOTE_TIME = 0.18;
/** A silhouette appearing far above the feet (someone walking past) doesn't teleport the walker. */
const MAX_LIFT = 12;

export class World {
  readonly cliffTop: number;
  readonly leftEnd: number;
  readonly rightStart: number;
  readonly goalX: number;
  readonly startX: number;
  private solid: Uint8Array;
  hero: Hero;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly level: LevelDef,
  ) {
    this.cliffTop = Math.round(h * 0.64);
    const gapW = Math.round(w * level.gap);
    this.leftEnd = Math.round((w - gapW) / 2);
    this.rightStart = this.leftEnd + gapW;
    this.startX = Math.max(HERO_W, Math.round(this.leftEnd * 0.25));
    this.goalX = w - Math.max(HERO_W * 2, Math.round((w - this.rightStart) * 0.35));

    this.solid = new Uint8Array(w * h);
    for (let y = this.cliffTop; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < this.leftEnd || x >= this.rightStart) this.solid[y * w + x] = 1;
      }
    }
    this.hero = this.spawn();
  }

  private spawn(): Hero {
    return { x: this.startX, y: this.cliffTop, vy: 0, state: "walk", t: 0, phase: 0, air: 0 };
  }

  respawn() {
    this.hero = this.spawn();
  }

  isSolid(mask: Uint8Array, x: number, y: number) {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return false;
    const i = y * this.w + x;
    return this.solid[i] === 1 || mask[i] === 1;
  }

  /** Solid anywhere under the hero's feet (three centre columns). */
  private solidAt(mask: Uint8Array, cx: number, row: number) {
    const c = Math.round(cx);
    return (
      this.isSolid(mask, c - 1, row) || this.isSolid(mask, c, row) || this.isSolid(mask, c + 1, row)
    );
  }

  /** Top of the solid run that contains `row` in this column (the row to stand on). */
  private surfaceAbove(mask: Uint8Array, cx: number, row: number) {
    let r = row;
    while (r >= 0 && this.solidAt(mask, cx, r)) r--;
    return r + 1;
  }

  step(dt: number, mask: Uint8Array) {
    const hero = this.hero;
    if (hero.state === "dead" || hero.state === "won") {
      hero.t += dt;
      if (hero.state === "dead" && hero.t > 1.3) this.respawn();
      return;
    }

    let feet = Math.floor(hero.y);

    // A silhouette rising into the hero lifts it up to the new surface.
    if (feet - 1 >= 0 && this.solidAt(mask, hero.x, feet - 1) && hero.vy >= 0) {
      const top = this.surfaceAbove(mask, hero.x, feet - 1);
      if (feet - top <= MAX_LIFT) {
        hero.y = top;
        hero.vy = 0;
        feet = hero.y;
      }
    }

    let grounded = hero.vy >= 0 && this.solidAt(mask, hero.x, feet);
    if (grounded) {
      hero.air = 0;
    } else if (hero.vy === 0 && hero.air < COYOTE_TIME) {
      // Ground blinked out for a moment: keep standing instead of dropping.
      hero.air += dt;
      grounded = true;
    }

    // Gravity and landing.
    if (grounded) {
      hero.y = feet;
      hero.vy = 0;
    } else {
      hero.vy = Math.min(MAX_FALL, hero.vy + GRAVITY * dt);
      const target = hero.y + hero.vy * dt;
      let landed = false;
      for (let r = feet + 1; r <= Math.floor(target); r++) {
        if (this.solidAt(mask, hero.x, r)) {
          hero.y = r;
          hero.vy = 0;
          landed = true;
          break;
        }
      }
      if (!landed) hero.y = target;
    }

    // Walk right, stepping up small ledges and waiting at walls.
    const speed = this.w * 0.055 * (grounded ? 1 : 0.7);
    const nx = Math.min(this.w - 2, hero.x + speed * dt);
    const f = Math.floor(hero.y);
    let blocked = false;
    if (f - 1 >= 0 && this.solidAt(mask, nx, f - 1)) {
      const top = this.surfaceAbove(mask, nx, f - 1);
      if (f - top <= MAX_STEP) {
        hero.y = top;
        hero.x = nx;
      } else {
        blocked = true;
      }
    } else {
      hero.x = nx;
    }
    if (!blocked) hero.phase += dt * 10;

    const onGround =
      hero.vy === 0 && (hero.air > 0 || this.solidAt(mask, hero.x, Math.floor(hero.y)));
    hero.state = blocked ? "blocked" : onGround ? "walk" : "fall";

    if (hero.y > this.h + HERO_H * 2) {
      hero.state = "dead";
      hero.t = 0;
    } else if (onGround && hero.x >= this.goalX) {
      hero.state = "won";
      hero.t = 0;
    }
  }
}
