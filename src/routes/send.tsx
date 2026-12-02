import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MapCanvas } from "@/signal/MapCanvas";
import {
  SIZE,
  TILES,
  emptyMap,
  mapHash,
  sampleIsland,
  type MapData,
  type Tile,
  FRESHWATER,
} from "@/signal/map";
import {
  FRAMES_PER_LOOP,
  FRAME_SYMBOLS,
  SUMMARY_FRAME,
  broadcastFrames,
  type ToneSetName,
} from "@/signal/protocol";
import { Broadcaster, GAP_MS, SYNC_MS, type BroadcastStatus } from "@/signal/sender";

export const Route = createFileRoute("/send")({
  head: () => ({
    meta: [
      { title: "Last Signal — laptop" },
      { name: "description", content: "Draw the island map and broadcast it as sound." },
    ],
  }),
  component: Send,
});

const SPEEDS = [
  { label: "Safe", ms: 90 },
  { label: "Normal", ms: 60 },
  { label: "Fast", ms: 40 },
] as const;

const MAP_KEY = "last-signal-map";
const VERSION_KEY = "last-signal-version";

function loadMap(): MapData {
  try {
    const s = localStorage.getItem(MAP_KEY);
    if (s) {
      const arr = JSON.parse(s) as number[];
      if (arr.length === SIZE * SIZE) return Uint8Array.from(arr);
    }
  } catch {
    /* ignore */
  }
  return sampleIsland();
}

function Send() {
  const [map, setMap] = useState<MapData>(() => emptyMap());
  const [loaded, setLoaded] = useState(false);
  const [brush, setBrush] = useState<Tile>(FRESHWATER);
  const [speed, setSpeed] = useState(1);
  const [status, setStatus] = useState<BroadcastStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const [activeMode, setActiveMode] = useState<ToneSetName | null>(null);
  const [blackout, setBlackout] = useState(false);
  const [version, setVersion] = useState(0);

  const broadcaster = useRef<Broadcaster | null>(null);
  const sentHash = useRef<number | null>(null);
  const versionRef = useRef(0);
  const mapRef = useRef(map);
  mapRef.current = map;

  // Load the saved map (the "only copy") after hydration.
  useEffect(() => {
    setMap(loadMap());
    versionRef.current = Number(localStorage.getItem(VERSION_KEY) ?? 0) || 0;
    setVersion(versionRef.current);
    setLoaded(true);
    const b = new Broadcaster();
    b.onStatus = setStatus;
    broadcaster.current = b;
    return () => b.stop();
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(MAP_KEY, JSON.stringify(Array.from(map)));
  }, [map, loaded]);

  /** Frames for the current map, bumping the version whenever the map differs from what was sent. */
  const framesFor = useCallback((m: MapData) => {
    const h = mapHash(m);
    if (sentHash.current !== h) {
      versionRef.current = (versionRef.current + 1) % 8;
      localStorage.setItem(VERSION_KEY, String(versionRef.current));
      setVersion(versionRef.current);
      sentHash.current = h;
    }
    return broadcastFrames(m, versionRef.current);
  }, []);

  // Live edits while broadcasting go out from the next frame on.
  useEffect(() => {
    const b = broadcaster.current;
    if (b?.playing) b.update(framesFor(map));
  }, [map, framesFor]);

  /** Start the map in the given sound; pressing the same one again stops it. */
  const toggleBroadcast = useCallback(
    async (mode: ToneSetName) => {
      const b = broadcaster.current;
      if (!b || starting) return;
      if (b.playing && b.mode === mode) {
        b.stop();
        setActiveMode(null);
        void b.beep(330, 350);
        return;
      }
      b.symbolMs = SPEEDS[speed]!.ms;
      if (b.playing) {
        // Switch straight between signal and music, no countdown.
        await b.start(framesFor(mapRef.current), mode);
        setActiveMode(mode);
        return;
      }
      setStarting(true);
      await b.countdown(3);
      await b.start(framesFor(mapRef.current), mode);
      setActiveMode(mode);
      setStarting(false);
    },
    [speed, starting, framesFor],
  );

  useEffect(() => {
    const b = broadcaster.current;
    if (b) b.symbolMs = SPEEDS[speed]!.ms;
  }, [speed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        void toggleBroadcast(broadcaster.current?.playing ? broadcaster.current.mode : "signal");
      } else if (k === "b") void toggleBroadcast("signal");
      else if (k === "m") void toggleBroadcast("music");
      else if (k === "s") setBlackout((v) => !v);
      else if (/^[1-8]$/.test(k)) setBrush((Number(k) - 1) as Tile);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleBroadcast]);

  const paint = useCallback(
    (i: number) =>
      setMap((m) => {
        if (m[i] === brush) return m;
        const next = m.slice();
        next[i] = brush;
        return next;
      }),
    [brush],
  );

  const loopSeconds = useMemo(
    () => (FRAMES_PER_LOOP * (GAP_MS + SYNC_MS + FRAME_SYMBOLS * SPEEDS[speed]!.ms)) / 1000,
    [speed],
  );

  const playing = status !== null;
  const springs = useMemo(() => Array.from(map).filter((t) => t === FRESHWATER).length, [map]);

  return (
    <main className="min-h-screen bg-[#0b1018] text-slate-100">
      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section>
          <div className="mb-4 flex items-baseline justify-between">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.3em] text-amber-300/80">
                Expedition laptop · offline
              </p>
              <h1 className="text-3xl font-bold">Survey map</h1>
            </div>
            <Link to="/" className="text-sm text-slate-400 hover:text-slate-200">
              ← Last Signal
            </Link>
          </div>
          <MapCanvas
            showGrid
            map={map}
            onPaint={paint}
            highlightRow={status && status.frame < SIZE ? status.frame : undefined}
            className="mx-auto max-h-[78vh] max-w-[78vh]"
          />
        </section>

        <aside className="flex flex-col gap-5">
          <div>
            <h2 className="mb-2 font-mono text-xs uppercase tracking-[0.25em] text-slate-400">
              Brush
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {TILES.map((t, i) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setBrush(i as Tile)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${
                    brush === i
                      ? "border-amber-300 bg-white/10"
                      : "border-white/10 hover:bg-white/5"
                  }`}
                >
                  <span className="h-5 w-5 rounded" style={{ backgroundColor: t.color }} />
                  {t.name}
                  <kbd className="ml-auto font-mono text-xs text-slate-500">{t.key}</kbd>
                </button>
              ))}
            </div>
            <div className="mt-2 flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setMap(emptyMap())}
                className="rounded border border-white/10 px-2 py-1 text-slate-300 hover:bg-white/5"
              >
                Clear to ocean
              </button>
              <button
                type="button"
                onClick={() => setMap(sampleIsland())}
                className="rounded border border-white/10 px-2 py-1 text-slate-300 hover:bg-white/5"
              >
                Sample island
              </button>
              <span className="ml-auto self-center text-slate-500">
                {springs} freshwater tile{springs === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          <div>
            <h2 className="mb-2 font-mono text-xs uppercase tracking-[0.25em] text-slate-400">
              Speed
            </h2>
            <div className="flex gap-2">
              {SPEEDS.map((s, i) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSpeed(i)}
                  disabled={playing}
                  className={`flex-1 rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50 ${
                    speed === i
                      ? "border-amber-300 bg-white/10"
                      : "border-white/10 hover:bg-white/5"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              One full pass of the map ≈ {Math.round(loopSeconds)} s. The broadcast repeats until
              stopped.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void toggleBroadcast("signal")}
              className={`rounded-xl px-4 py-4 text-left font-semibold transition-colors ${
                playing && activeMode === "signal"
                  ? "bg-rose-500 text-white hover:bg-rose-400"
                  : "bg-amber-300 text-black hover:bg-amber-200"
              }`}
            >
              <span className="block text-lg">
                {playing && activeMode === "signal" ? "■ Stop" : "📡 Signal"}
              </span>
              <span className="block text-xs font-normal opacity-75">Data tones · B</span>
            </button>
            <button
              type="button"
              onClick={() => void toggleBroadcast("music")}
              className={`rounded-xl px-4 py-4 text-left font-semibold transition-colors ${
                playing && activeMode === "music"
                  ? "bg-rose-500 text-white hover:bg-rose-400"
                  : "bg-fuchsia-300 text-black hover:bg-fuchsia-200"
              }`}
            >
              <span className="block text-lg">
                {playing && activeMode === "music" ? "■ Stop" : "🎵 Music"}
              </span>
              <span className="block text-xs font-normal opacity-75">The map as a melody · M</span>
            </button>
          </div>
          {starting && <p className="-mt-2 text-center text-sm text-slate-400">Starting…</p>}

          <div className="rounded-xl border border-white/10 bg-white/5 p-4 font-mono text-sm">
            {playing && status ? (
              <>
                <p className={activeMode === "music" ? "text-fuchsia-300" : "text-amber-300"}>
                  {activeMode === "music" ? "♪ Playing the map" : "● Transmitting"} · pass{" "}
                  {status.loop}
                </p>
                <p className="mt-1 text-slate-300">
                  {status.frame === SUMMARY_FRAME
                    ? "Sending checksum"
                    : `Row ${status.frame + 1} of ${SIZE}`}
                </p>
              </>
            ) : (
              <p className="text-slate-400">{starting ? "Countdown…" : "Silent"}</p>
            )}
            <p className="mt-1 text-xs text-slate-500">Map version {version}</p>
          </div>

          <div className="text-xs leading-relaxed text-slate-500">
            <p>
              <kbd className="text-slate-300">B</kbd> signal ·{" "}
              <kbd className="text-slate-300">M</kbd> music ·{" "}
              <kbd className="text-slate-300">Space</kbd> stop ·{" "}
              <kbd className="text-slate-300">S</kbd> broken screen ·{" "}
              <kbd className="text-slate-300">1–8</kbd> brush
            </p>
            <p className="mt-1">
              With the screen “broken”, press B or M: three beeps, then the map plays. Both sounds
              carry the same map — the phone decodes either one. A low beep means it stopped. Edits
              made while broadcasting go out on the next pass.
            </p>
          </div>
        </aside>
      </div>

      {blackout && (
        <div
          className="fixed inset-0 z-50 cursor-none bg-black"
          onDoubleClick={() => setBlackout(false)}
          aria-label="Screen broken. Press S to restore."
        />
      )}
    </main>
  );
}
