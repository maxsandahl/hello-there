/**
 * Turns webcam frames into a low-resolution "solid" mask.
 *
 * The frame is cropped to the screen's aspect ratio (like object-fit: cover),
 * optionally mirrored, and scaled down to a w×h grid. Each cell is marked solid
 * when it differs from a calibrated empty background ("diff" mode) or when it
 * is darker than a threshold ("dark" mode, for a dark silhouette on a light wall).
 */
export type DetectMode = "diff" | "dark";

export class Vision {
  w = 0;
  h = 0;
  mirror = true;
  mode: DetectMode = "dark";
  /** Summed |ΔR|+|ΔG|+|ΔB| (0–765) above which a cell counts as "not background". */
  diffThreshold = 70;
  /** Luminance (0–255) below which a cell counts as silhouette in dark mode. */
  darkThreshold = 80;

  /** Cleaned-up mask, 1 = solid. Length w*h. */
  mask = new Uint8Array(0);
  private raw = new Uint8Array(0);
  private bg: Float32Array | null = null;
  private calibSum: Float32Array | null = null;
  private calibLeft = 0;
  private calibTotal = 0;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  constructor() {
    this.canvas = document.createElement("canvas");
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D canvas not supported");
    this.ctx = ctx;
  }

  /** The last camera frame, cropped and mirrored to match the mask. */
  get frame(): HTMLCanvasElement {
    return this.canvas;
  }

  get calibrated() {
    return this.bg !== null;
  }

  get calibrating() {
    return this.calibLeft > 0;
  }

  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.mask = new Uint8Array(w * h);
    this.raw = new Uint8Array(w * h);
    // A background captured at another size no longer lines up.
    this.bg = null;
    this.calibSum = null;
    this.calibLeft = 0;
  }

  /** Average the next `frames` frames into the background reference. */
  startCalibration(frames = 15) {
    this.calibSum = new Float32Array(this.w * this.h * 3);
    this.calibLeft = frames;
    this.calibTotal = frames;
  }

  private grab(video: HTMLVideoElement): Uint8ClampedArray | null {
    if (video.readyState < 2 || !video.videoWidth || !this.w) return null;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const target = this.w / this.h;
    let sw = vw;
    let sh = vw / target;
    if (sh > vh) {
      sh = vh;
      sw = vh * target;
    }
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;
    const { ctx } = this;
    ctx.save();
    if (this.mirror) {
      ctx.translate(this.w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, this.w, this.h);
    ctx.restore();
    return ctx.getImageData(0, 0, this.w, this.h).data;
  }

  /** Read one frame and update `mask`. Returns false if no frame was available. */
  process(video: HTMLVideoElement): boolean {
    const data = this.grab(video);
    if (!data) return false;
    const n = this.w * this.h;

    if (this.calibLeft > 0 && this.calibSum) {
      const sum = this.calibSum;
      for (let i = 0; i < n; i++) {
        sum[i * 3]! += data[i * 4]!;
        sum[i * 3 + 1]! += data[i * 4 + 1]!;
        sum[i * 3 + 2]! += data[i * 4 + 2]!;
      }
      this.calibLeft--;
      if (this.calibLeft === 0) {
        for (let i = 0; i < sum.length; i++) sum[i]! /= this.calibTotal;
        this.bg = sum;
        this.calibSum = null;
        this.mode = "diff";
      }
    }

    const raw = this.raw;
    if (this.mode === "diff") {
      const bg = this.bg;
      if (!bg) {
        raw.fill(0);
      } else {
        const t = this.diffThreshold;
        for (let i = 0; i < n; i++) {
          const d =
            Math.abs(data[i * 4]! - bg[i * 3]!) +
            Math.abs(data[i * 4 + 1]! - bg[i * 3 + 1]!) +
            Math.abs(data[i * 4 + 2]! - bg[i * 3 + 2]!);
          raw[i] = d > t ? 1 : 0;
        }
      }
    } else {
      const t = this.darkThreshold;
      for (let i = 0; i < n; i++) {
        const lum = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
        raw[i] = lum < t ? 1 : 0;
      }
    }

    majorityFilter(raw, this.mask, this.w, this.h);
    return true;
  }
}

/** 3×3 majority vote: removes speckle noise and fills pinholes. */
function majorityFilter(src: Uint8Array, dst: Uint8Array, w: number, h: number) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let count = 0;
      let total = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          total++;
          count += src[yy * w + xx]!;
        }
      }
      dst[y * w + x] = count * 2 > total ? 1 : 0;
    }
  }
}
