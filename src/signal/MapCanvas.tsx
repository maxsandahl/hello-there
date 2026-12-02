/**
 * Draws the survey map like a hand-made chart: animated sea with shallows and
 * surf around the coast, sand, grass tufts, trees, rocky peaks, sparkling
 * springs, trails that join up, and a smoking wreck. All of the detail is
 * derived from the 8 tile types, so it costs nothing extra to transmit.
 */
import { useEffect, useRef, type PointerEvent } from "react";

import {
  FOREST,
  FRESHWATER,
  GRASS,
  OCEAN,
  ROCK,
  SAND,
  SIZE,
  TILES,
  TRAIL,
  WRECK,
  type MapData,
} from "./map";
import type { WaterRoute } from "./pathfind";

type FoundRoute = Extract<WaterRoute, { kind: "route" }>;

interface Props {
  map: MapData;
  onPaint?: (index: number) => void;
  hiddenRows?: boolean[] | undefined;
  highlightRow?: number | undefined;
  flashRow?: number | undefined;
  route?: FoundRoute | null | undefined;
  showGrid?: boolean;
  className?: string;
}

export function MapCanvas({
  map,
  onPaint,
  hiddenRows,
  highlightRow,
  flashRow,
  route,
  showGrid = false,
  className = "",
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const painting = useRef(false);
  // When a new route appears, animate it being traced from the wreck to the water.
  const routeKey = route ? route.path.map((p) => p.x + "," + p.y).join(";") : "";
  const routeStart = useRef({ key: "", at: 0 });
  if (routeStart.current.key !== routeKey) {
    routeStart.current = {
      key: routeKey,
      at: typeof performance !== "undefined" ? performance.now() / 1000 : 0,
    };
  }
  const props = useRef({ map, hiddenRows, highlightRow, flashRow, route, showGrid, routeAt: 0 });
  props.current = {
    map,
    hiddenRows,
    highlightRow,
    flashRow,
    route,
    showGrid,
    routeAt: routeStart.current.at,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = Math.round(canvas.clientWidth * dpr);
      if (!px) return;
      if (canvas.width !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      draw(ctx, px, now / 1000, props.current);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const cellAt = (e: PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * SIZE);
    const y = Math.floor(((e.clientY - r.top) / r.height) * SIZE);
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return null;
    return y * SIZE + x;
  };

  return (
    <canvas
      ref={canvasRef}
      className={`aspect-square w-full touch-none select-none rounded-lg ${
        onPaint ? "cursor-crosshair" : ""
      } ${className}`}
      onPointerDown={(e) => {
        if (!onPaint) return;
        painting.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        const i = cellAt(e);
        if (i !== null) onPaint(i);
      }}
      onPointerMove={(e) => {
        if (!onPaint || !painting.current) return;
        const i = cellAt(e);
        if (i !== null) onPaint(i);
      }}
      onPointerUp={() => (painting.current = false)}
      onPointerCancel={() => (painting.current = false)}
    />
  );
}

type DrawProps = Omit<Props, "onPaint" | "className"> & { routeAt: number };

/** Deterministic per-tile randomness, so trees don't jump around between frames. */
function rand(x: number, y: number, k: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

function draw(ctx: CanvasRenderingContext2D, px: number, t: number, p: DrawProps) {
  const { map, hiddenRows, highlightRow, flashRow, route, showGrid, routeAt } = p;
  const c = px / SIZE;
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= SIZE || y >= SIZE ? OCEAN : (map[y * SIZE + x]! as number);
  const isLand = (x: number, y: number) => at(x, y) !== OCEAN;
  const hidden = (y: number) => !!hiddenRows?.[y];

  // Sea.
  const sea = ctx.createLinearGradient(0, 0, px, px);
  sea.addColorStop(0, "#164a73");
  sea.addColorStop(1, "#0f3556");
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, px, px);

  for (let y = 0; y < SIZE; y++) {
    if (hidden(y)) continue;
    for (let x = 0; x < SIZE; x++) {
      const tile = at(x, y);
      const x0 = x * c;
      const y0 = y * c;
      if (tile === OCEAN) {
        // Shallows next to land, plus gentle animated wave marks.
        let near = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) if (isLand(x + dx, y + dy)) near++;
        if (near) {
          ctx.fillStyle = `rgba(80,190,220,${Math.min(0.45, 0.12 + near * 0.06)})`;
          ctx.fillRect(x0, y0, c, c);
        }
        if (rand(x, y, 1) > 0.6) {
          const ph = Math.sin(t * 1.5 + rand(x, y, 2) * 6);
          ctx.strokeStyle = `rgba(255,255,255,${0.1 + 0.08 * ph})`;
          ctx.lineWidth = Math.max(1, c * 0.05);
          ctx.beginPath();
          const wy = y0 + c * (0.4 + 0.2 * rand(x, y, 3));
          ctx.moveTo(x0 + c * 0.2 + ph * c * 0.05, wy);
          ctx.quadraticCurveTo(x0 + c * 0.4, wy - c * 0.12, x0 + c * 0.6 + ph * c * 0.05, wy);
          ctx.stroke();
        }
        continue;
      }

      // Land base (wreck and trail sit on sand/grass).
      const base = tile === WRECK ? SAND : tile === TRAIL ? GRASS : tile;
      ctx.fillStyle = TILES[base]!.color;
      ctx.fillRect(x0 - 0.5, y0 - 0.5, c + 1, c + 1);
      // Slight texture.
      ctx.fillStyle = `rgba(0,0,0,${0.05 * rand(x, y, 4)})`;
      ctx.fillRect(x0, y0, c, c);
    }
  }

  // Surf line along every coast edge.
  ctx.strokeStyle = `rgba(255,255,255,${0.55 + 0.15 * Math.sin(t * 2)})`;
  ctx.lineWidth = Math.max(1.5, c * 0.07);
  ctx.lineCap = "round";
  for (let y = 0; y < SIZE; y++) {
    if (hidden(y)) continue;
    for (let x = 0; x < SIZE; x++) {
      if (!isLand(x, y)) continue;
      const x0 = x * c;
      const y0 = y * c;
      const edge = (ax: number, ay: number, bx: number, by: number) => {
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      };
      ctx.beginPath();
      if (!isLand(x, y - 1)) edge(x0, y0, x0 + c, y0);
      if (!isLand(x, y + 1)) edge(x0, y0 + c, x0 + c, y0 + c);
      if (!isLand(x - 1, y)) edge(x0, y0, x0, y0 + c);
      if (!isLand(x + 1, y)) edge(x0 + c, y0, x0 + c, y0 + c);
      ctx.stroke();
    }
  }

  // Features on top.
  for (let y = 0; y < SIZE; y++) {
    if (hidden(y)) continue;
    for (let x = 0; x < SIZE; x++) {
      const tile = at(x, y);
      const cx = (x + 0.5) * c;
      const cy = (y + 0.5) * c;
      if (tile === GRASS) {
        ctx.strokeStyle = "rgba(40,110,40,0.55)";
        ctx.lineWidth = Math.max(1, c * 0.04);
        for (let k = 0; k < 3; k++) {
          const gx = x * c + c * (0.2 + 0.6 * rand(x, y, 10 + k));
          const gy = y * c + c * (0.3 + 0.6 * rand(x, y, 20 + k));
          ctx.beginPath();
          ctx.moveTo(gx - c * 0.05, gy);
          ctx.lineTo(gx, gy - c * 0.12);
          ctx.lineTo(gx + c * 0.05, gy);
          ctx.stroke();
        }
      } else if (tile === SAND) {
        ctx.fillStyle = "rgba(150,120,60,0.35)";
        for (let k = 0; k < 4; k++) {
          ctx.beginPath();
          ctx.arc(
            x * c + c * rand(x, y, 30 + k),
            y * c + c * rand(x, y, 40 + k),
            c * 0.03,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      } else if (tile === FOREST) {
        for (let k = 0; k < 3; k++) {
          const tx = x * c + c * (0.22 + 0.56 * rand(x, y, 50 + k));
          const ty = y * c + c * (0.3 + 0.5 * rand(x, y, 60 + k));
          const r = c * (0.2 + 0.08 * rand(x, y, 70 + k));
          ctx.fillStyle = "rgba(0,0,0,0.2)";
          ctx.beginPath();
          ctx.arc(tx + r * 0.25, ty + r * 0.3, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = k % 2 ? "#1f6a3a" : "#2b8a4b";
          ctx.beginPath();
          ctx.arc(tx, ty, r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (tile === ROCK) {
        ctx.fillStyle = "#6e675c";
        ctx.beginPath();
        ctx.moveTo(x * c + c * 0.08, y * c + c * 0.88);
        ctx.lineTo(cx - c * 0.05, y * c + c * 0.12);
        ctx.lineTo(x * c + c * 0.92, y * c + c * 0.88);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#f2f0ea";
        ctx.beginPath();
        ctx.moveTo(cx - c * 0.05, y * c + c * 0.12);
        ctx.lineTo(cx - c * 0.2, y * c + c * 0.4);
        ctx.lineTo(cx + c * 0.1, y * c + c * 0.4);
        ctx.closePath();
        ctx.fill();
      } else if (tile === FRESHWATER) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 3 + x + y);
        ctx.fillStyle = "#2fb7d6";
        ctx.beginPath();
        ctx.ellipse(cx, cy, c * 0.42, c * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(255,255,255,${0.4 + 0.4 * pulse})`;
        ctx.lineWidth = Math.max(1, c * 0.05);
        ctx.beginPath();
        ctx.ellipse(cx, cy, c * (0.15 + 0.12 * pulse), c * (0.12 + 0.1 * pulse), 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (tile === TRAIL) {
        ctx.strokeStyle = "#8a5a2b";
        ctx.lineWidth = Math.max(2, c * 0.16);
        ctx.setLineDash([c * 0.18, c * 0.12]);
        let linked = false;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const n = at(x + dx, y + dy);
            if (n === TRAIL || n === WRECK || n === FRESHWATER) {
              linked = true;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.lineTo(cx + dx * c * 0.5, cy + dy * c * 0.5);
              ctx.stroke();
            }
          }
        }
        if (!linked) {
          ctx.beginPath();
          ctx.arc(cx, cy, c * 0.12, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      } else if (tile === WRECK) {
        drawWreck(ctx, x, y, c, t);
      }
    }
  }

  // Fastest route from the wreck to the spring (phone, once verified).
  if (route && route.path.length > 1) {
    const pts = route.path.map((q) => ({ x: (q.x + 0.5) * c, y: (q.y + 0.5) * c }));
    // Trace it out over ~2.5 s, then keep it marching.
    const progress = Math.min(1, Math.max(0, (t - routeAt) / 2.5));
    const segs = pts.length - 1;
    const upto = progress * segs;
    const whole = Math.floor(upto);
    const frac = upto - whole;
    const head =
      whole >= segs
        ? pts[segs]!
        : {
            x: pts[whole]!.x + (pts[whole + 1]!.x - pts[whole]!.x) * frac,
            y: pts[whole]!.y + (pts[whole + 1]!.y - pts[whole]!.y) * frac,
          };
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let k = 1; k <= whole && k < pts.length; k++) ctx.lineTo(pts[k]!.x, pts[k]!.y);
      ctx.lineTo(head.x, head.y);
    };
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(20,12,0,0.55)";
    ctx.lineWidth = Math.max(4, c * 0.24);
    trace();
    ctx.stroke();
    ctx.strokeStyle = "#ffd166";
    ctx.lineWidth = Math.max(2, c * 0.12);
    ctx.setLineDash([c * 0.3, c * 0.2]);
    ctx.lineDashOffset = -t * c;
    trace();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    // The survivor walking it.
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(head.x, head.y, c * 0.16, 0, Math.PI * 2);
    ctx.fill();
    if (progress >= 1) {
      const tx = pts[segs]!.x;
      const ty = pts[segs]!.y;
      const ring = 0.5 + 0.5 * Math.sin(t * 4);
      ctx.strokeStyle = `rgba(255,209,102,${0.5 + 0.5 * ring})`;
      ctx.lineWidth = Math.max(2, c * 0.1);
      ctx.beginPath();
      ctx.arc(tx, ty, c * (0.6 + 0.25 * ring), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Rows not received yet: static.
  if (hiddenRows) {
    for (let y = 0; y < SIZE; y++) {
      if (!hidden(y)) continue;
      ctx.fillStyle = "#0d1420";
      ctx.fillRect(0, y * c, px, c);
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      for (let k = 0; k < 24; k++) {
        const nx = ((rand(k, y, Math.floor(t * 12)) * px) | 0) as number;
        ctx.fillRect(nx, y * c + rand(y, k, 9) * c, c * 0.3, 1);
      }
    }
  }

  if (flashRow !== undefined) {
    ctx.fillStyle = "rgba(111,240,255,0.25)";
    ctx.fillRect(0, flashRow * c, px, c);
  }
  if (highlightRow !== undefined) {
    ctx.strokeStyle = "rgba(255,214,102,0.95)";
    ctx.lineWidth = Math.max(2, c * 0.08);
    ctx.strokeRect(1, highlightRow * c + 1, px - 2, c - 2);
  }
  if (showGrid) {
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    for (let i = 1; i < SIZE; i++) {
      ctx.beginPath();
      ctx.moveTo(i * c, 0);
      ctx.lineTo(i * c, px);
      ctx.moveTo(0, i * c);
      ctx.lineTo(px, i * c);
      ctx.stroke();
    }
  }
}

function drawWreck(ctx: CanvasRenderingContext2D, x: number, y: number, c: number, t: number) {
  const cx = (x + 0.5) * c;
  const cy = (y + 0.5) * c;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((rand(x, y, 80) - 0.5) * 1.4);
  // Scorch mark.
  ctx.fillStyle = "rgba(30,25,20,0.45)";
  ctx.beginPath();
  ctx.ellipse(0, 0, c * 0.48, c * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();
  // Fuselage + broken wing.
  ctx.fillStyle = "#d9dde2";
  ctx.fillRect(-c * 0.34, -c * 0.08, c * 0.6, c * 0.16);
  ctx.fillStyle = "#b8bec6";
  ctx.beginPath();
  ctx.moveTo(-c * 0.05, -c * 0.08);
  ctx.lineTo(c * 0.12, -c * 0.4);
  ctx.lineTo(c * 0.2, -c * 0.36);
  ctx.lineTo(c * 0.08, -c * 0.08);
  ctx.fill();
  ctx.fillStyle = "#e4572e";
  ctx.fillRect(c * 0.18, -c * 0.08, c * 0.06, c * 0.16);
  ctx.restore();
  // Smoke.
  for (let k = 0; k < 3; k++) {
    const life = (t * 0.6 + k / 3 + rand(x, y, 90)) % 1;
    ctx.fillStyle = `rgba(200,200,200,${0.35 * (1 - life)})`;
    ctx.beginPath();
    ctx.arc(
      cx + Math.sin(life * 4 + k) * c * 0.12,
      cy - life * c * 0.9,
      c * (0.1 + life * 0.2),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
}
