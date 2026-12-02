import { useRef, type PointerEvent } from "react";

import { SIZE, TILES, type MapData } from "./map";

/** The 16 × 16 map. Paintable when `onPaint` is given; rows can be hidden (not yet received). */
export function MapGrid({
  map,
  onPaint,
  hiddenRows,
  highlightRow,
  flashRow,
  className = "",
}: {
  map: MapData;
  onPaint?: (index: number) => void;
  hiddenRows?: boolean[];
  highlightRow?: number | undefined;
  flashRow?: number | undefined;
  className?: string;
}) {
  const painting = useRef(false);

  const paintAt = (e: PointerEvent<HTMLDivElement>) => {
    if (!onPaint) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const i = el?.dataset["cell"];
    if (i !== undefined) onPaint(Number(i));
  };

  return (
    <div
      className={`grid aspect-square touch-none select-none gap-px overflow-hidden rounded-lg bg-black/40 p-px ${className}`}
      style={{ gridTemplateColumns: `repeat(${SIZE}, 1fr)` }}
      onPointerDown={(e) => {
        if (!onPaint) return;
        painting.current = true;
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        paintAt(e);
      }}
      onPointerMove={(e) => painting.current && paintAt(e)}
      onPointerUp={() => (painting.current = false)}
      onPointerLeave={() => (painting.current = false)}
    >
      {Array.from(map, (tile, i) => {
        const row = Math.floor(i / SIZE);
        const hidden = hiddenRows?.[row];
        const isHighlight = highlightRow === row;
        return (
          <div
            key={i}
            data-cell={i}
            className={`aspect-square transition-[background-color,opacity] duration-300 ${
              onPaint ? "cursor-crosshair" : ""
            } ${flashRow === row ? "animate-pulse" : ""}`}
            style={{
              backgroundColor: hidden ? "#0d1420" : TILES[tile]!.color,
              opacity: hidden ? 0.7 : 1,
              outline: isHighlight ? "1px solid rgba(255,214,102,0.9)" : undefined,
              backgroundImage: hidden
                ? "repeating-linear-gradient(45deg, rgba(255,255,255,0.04) 0 3px, transparent 3px 6px)"
                : tile === 3
                  ? "radial-gradient(circle, rgba(255,255,255,0.55) 0 18%, transparent 20%)"
                  : undefined,
            }}
          />
        );
      })}
    </div>
  );
}
