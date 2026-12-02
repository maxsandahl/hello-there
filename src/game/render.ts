import { HERO_H, HERO_W, type World } from "./world";

/** Draws the scene: sky, the glowing silhouette bridge, cliffs, flag and walker. */
export class Renderer {
  private maskCanvas = document.createElement("canvas");
  private maskCtx: CanvasRenderingContext2D;
  private maskImage: ImageData | null = null;

  constructor() {
    const ctx = this.maskCanvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas not supported");
    this.maskCtx = ctx;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    world: World,
    mask: Uint8Array,
    time: number,
    preview: CanvasImageSource | null,
    phoneLayers: { mask: Uint8Array; color: string }[] = [],
    slots: { x: number; y: number; w: number; h: number; color: string; name: string }[] = [],
  ) {
    const s = W / world.w;
    const cliffY = world.cliffTop * s;

    // Sky.
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#1a1240");
    sky.addColorStop(0.55, "#4b2f7a");
    sky.addColorStop(1, "#e9845e");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // A few stars.
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    for (let i = 0; i < 40; i++) {
      const x = ((i * 9301 + 49297) % 233280) / 233280;
      const y = ((i * 4211 + 1103) % 9973) / 9973;
      const tw = 0.5 + 0.5 * Math.sin(time * 2 + i);
      ctx.globalAlpha = 0.3 + 0.5 * tw;
      ctx.fillRect(x * W, y * H * 0.45, 2, 2);
    }
    ctx.globalAlpha = 1;

    // The chasm.
    const gx0 = world.leftEnd * s;
    const gx1 = world.rightStart * s;
    const chasm = ctx.createLinearGradient(0, cliffY, 0, H);
    chasm.addColorStop(0, "rgba(20,8,40,0.2)");
    chasm.addColorStop(1, "rgba(8,2,18,0.95)");
    ctx.fillStyle = chasm;
    ctx.fillRect(gx0, cliffY, gx1 - gx0, H - cliffY);

    // Optional camera view (already cropped and mirrored like the mask).
    if (preview) {
      ctx.globalAlpha = 0.35;
      ctx.drawImage(preview, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // Silhouette: dark shape with a glowing cyan rim.
    this.drawMask(ctx, world, mask, W, H, [14, 8, 30], "rgba(110,230,255,0.9)");

    // Phone slots: a dashed frame per phone and its silhouette in the player's colour.
    for (const slot of slots) {
      ctx.save();
      ctx.strokeStyle = slot.color;
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([s * 1.5, s * 1.5]);
      ctx.lineWidth = Math.max(1, s * 0.3);
      ctx.strokeRect(slot.x * s, slot.y * s, slot.w * s, slot.h * s);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = slot.color;
      ctx.font = `600 ${Math.round(s * 2.4)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(slot.name, (slot.x + slot.w / 2) * s, slot.y * s - s);
      ctx.restore();
    }
    for (const layer of phoneLayers) {
      this.drawMask(ctx, world, layer.mask, W, H, hexToRgb(layer.color), layer.color);
    }

    // Cliffs.
    this.drawCliff(ctx, 0, cliffY, gx0, H - cliffY, s);
    this.drawCliff(ctx, gx1, cliffY, W - gx1, H - cliffY, s);

    // Goal flag.
    const fx = world.goalX * s;
    ctx.strokeStyle = "#f5e9d0";
    ctx.lineWidth = Math.max(2, s * 0.5);
    ctx.beginPath();
    ctx.moveTo(fx, cliffY);
    ctx.lineTo(fx, cliffY - s * 16);
    ctx.stroke();
    const wave = Math.sin(time * 4) * s;
    ctx.fillStyle = "#ffcf4a";
    ctx.beginPath();
    ctx.moveTo(fx, cliffY - s * 16);
    ctx.quadraticCurveTo(fx + s * 4, cliffY - s * 15 + wave, fx + s * 8, cliffY - s * 14);
    ctx.quadraticCurveTo(fx + s * 4, cliffY - s * 12 - wave, fx, cliffY - s * 11);
    ctx.closePath();
    ctx.fill();

    this.drawHero(ctx, world, s, time);
  }

  private drawMask(
    ctx: CanvasRenderingContext2D,
    world: World,
    mask: Uint8Array,
    W: number,
    H: number,
    rgb: [number, number, number],
    glow: string,
  ) {
    const { w, h } = world;
    if (this.maskCanvas.width !== w || this.maskCanvas.height !== h) {
      this.maskCanvas.width = w;
      this.maskCanvas.height = h;
      this.maskImage = this.maskCtx.createImageData(w, h);
    }
    const img = this.maskImage;
    if (!img) return;
    const d = img.data;
    for (let i = 0; i < w * h; i++) {
      d[i * 4] = rgb[0];
      d[i * 4 + 1] = rgb[1];
      d[i * 4 + 2] = rgb[2];
      d[i * 4 + 3] = mask[i] ? 235 : 0;
    }
    this.maskCtx.putImageData(img, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 18;
    ctx.drawImage(this.maskCanvas, 0, 0, W, H);
    ctx.restore();
  }

  private drawCliff(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    s: number,
  ) {
    if (w <= 0) return;
    const rock = ctx.createLinearGradient(0, y, 0, y + h);
    rock.addColorStop(0, "#3b2a4f");
    rock.addColorStop(1, "#140c22");
    ctx.fillStyle = rock;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#7fd36b";
    ctx.fillRect(x, y, w, Math.max(3, s * 0.9));
  }

  private drawHero(ctx: CanvasRenderingContext2D, world: World, s: number, time: number) {
    const hero = world.hero;
    if (hero.state === "dead") return;
    const cx = hero.x * s;
    const feet = hero.y * s;
    const bw = HERO_W * s;
    const bh = HERO_H * s;
    const bob = hero.state === "walk" ? Math.abs(Math.sin(hero.phase)) * s * 0.6 : 0;
    const jump = hero.state === "won" ? Math.abs(Math.sin(time * 8)) * s * 3 : 0;
    const top = feet - bh - bob - jump;

    // Legs.
    ctx.strokeStyle = "#2b1d3d";
    ctx.lineWidth = Math.max(2, s * 0.8);
    ctx.lineCap = "round";
    const swing = hero.state === "walk" ? Math.sin(hero.phase) * s * 1.2 : 0;
    const hip = feet - s * 2.2 - bob - jump;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.8, hip);
    ctx.lineTo(cx - s * 0.8 + swing, feet - jump);
    ctx.moveTo(cx + s * 0.8, hip);
    ctx.lineTo(cx + s * 0.8 - swing, feet - jump);
    ctx.stroke();

    // Body.
    ctx.fillStyle = "#ffb347";
    roundRect(ctx, cx - bw / 2, top, bw, bh - s * 2, s * 2);
    ctx.fill();

    // Eyes look right; wide open while falling.
    const eyeR = hero.state === "fall" ? s * 0.75 : s * 0.55;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(cx + s * 0.6, top + s * 2.4, eyeR + s * 0.3, 0, Math.PI * 2);
    ctx.arc(cx + s * 1.9, top + s * 2.4, eyeR + s * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2b1d3d";
    ctx.beginPath();
    ctx.arc(cx + s * 0.8, top + s * 2.5, eyeR * 0.6, 0, Math.PI * 2);
    ctx.arc(cx + s * 2.1, top + s * 2.5, eyeR * 0.6, 0, Math.PI * 2);
    ctx.fill();

    // A "?" when stuck at a wall.
    if (hero.state === "blocked") {
      ctx.fillStyle = "#fff";
      ctx.font = `bold ${Math.round(s * 4)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("?", cx, top - s * 1.5);
    }
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
