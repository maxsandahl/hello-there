import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { Assembler } from "@/signal/assembler";
import { MapCanvas } from "@/signal/MapCanvas";
import {
  FRESHWATER,
  SIZE,
  routeToWater,
  sampleIsland,
  type Route as WaterRoute,
} from "@/signal/map";
import { broadcastFrames, type ToneSetName } from "@/signal/protocol";
import { Receiver, type ReceiverEvent } from "@/signal/receiver";
import { Broadcaster } from "@/signal/sender";

export const Route = createFileRoute("/receive")({
  head: () => ({
    meta: [
      { title: "Last Signal — phone" },
      { name: "description", content: "Listen for the map and redraw it, no network needed." },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1" },
    ],
  }),
  component: Receive,
});

const TONE_LABELS = {
  signal: ["1", "2", "3", "4", "5", "sync"],
  music: ["C", "D", "E", "G", "A", "sync"],
} as const;

function Receive() {
  const receiver = useRef<Receiver | null>(null);
  const assembler = useRef(new Assembler());
  const selfTest = useRef<Broadcaster | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setRevision] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [current, setCurrent] = useState(-1);
  const [heardVia, setHeardVia] = useState<ToneSetName>("signal");
  const [good, setGood] = useState(0);
  const [bad, setBad] = useState(0);
  const [flashRow, setFlashRow] = useState<number | undefined>(undefined);

  const onEvent = useCallback((e: ReceiverEvent) => {
    if (e.type === "frame") {
      setGood((n) => n + 1);
      if (assembler.current.add(e.frame)) {
        setRevision(assembler.current.revision);
        if (e.frame.index < SIZE) {
          setFlashRow(e.frame.index);
          window.setTimeout(() => setFlashRow(undefined), 600);
        }
      }
    } else if (e.reason === "checksum") {
      setBad((n) => n + 1);
    }
  }, []);

  // Meter refresh (~20×/s).
  useEffect(() => {
    if (!listening) return;
    const t = window.setInterval(() => {
      const r = receiver.current;
      if (!r) return;
      setLevels(Array.from(r.levels));
      setCurrent(r.current);
      setHeardVia(r.activeSet);
    }, 50);
    return () => window.clearInterval(t);
  }, [listening]);

  // Keep the screen on while listening.
  useEffect(() => {
    if (!listening) return;
    const nav = navigator as Navigator & {
      wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> };
    };
    let lock: { release(): Promise<void> } | null = null;
    void nav.wakeLock
      ?.request("screen")
      .then((l) => (lock = l))
      .catch(() => {});
    return () => void lock?.release();
  }, [listening]);

  useEffect(
    () => () => {
      receiver.current?.stop();
      selfTest.current?.stop();
    },
    [],
  );

  const listen = async () => {
    setError(null);
    try {
      const r = new Receiver(onEvent);
      await r.startMic();
      receiver.current = r;
      setListening(true);
    } catch (err) {
      setError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Microphone access was refused. Allow it in the browser settings and try again."
          : "Couldn't open the microphone on this device.",
      );
    }
  };

  /** Plays a sample map into the decoder inside this browser — checks the decoder without a second device. */
  const runSelfTest = async (mode: ToneSetName) => {
    receiver.current?.stop();
    selfTest.current?.stop();
    const b = new Broadcaster();
    b.symbolMs = 60;
    const ctx = await b.ensureContext();
    const tap = ctx.createGain();
    b.extraOutput = tap;
    const r = new Receiver(onEvent);
    r.attach(ctx, tap);
    receiver.current = r;
    selfTest.current = b;
    setListening(true);
    const sample = sampleIsland();
    sample[5 * SIZE + 10] = FRESHWATER; // a spring for the route card
    await b.start(broadcastFrames(sample, mode === "music" ? 6 : 7), mode);
  };

  const clear = () => {
    assembler.current.reset();
    setRevision(assembler.current.revision);
    setGood(0);
    setBad(0);
  };

  const a = assembler.current;
  const hidden = a.rows.map((r) => !r);
  const received = a.received;
  const route: WaterRoute | null = a.status === "verified" ? routeToWater(a.map()) : null;

  return (
    <main className="min-h-[100dvh] bg-[#0b1018] px-4 py-5 text-slate-100">
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <header className="flex items-baseline justify-between">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-cyan-300/80">
              Field phone · offline
            </p>
            <h1 className="text-2xl font-bold">Receiving map</h1>
          </div>
          <Link to="/" className="text-sm text-slate-400">
            ← Back
          </Link>
        </header>

        <StatusBanner status={a.status} received={received} listening={listening} />

        {a.status === "verified" && <RouteCard route={route} />}

        <MapCanvas
          map={a.map()}
          hiddenRows={hidden}
          flashRow={flashRow}
          route={route}
          className="w-full"
        />

        {!listening ? (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => void listen()}
              className="rounded-xl bg-cyan-300 px-5 py-4 text-lg font-semibold text-black"
            >
              Enable microphone & listen
            </button>
            <p className="text-center text-xs text-slate-400">
              Do this before turning off Wi-Fi and mobile data, then keep this page open.
            </p>
            {error && <p className="text-center text-sm text-rose-300">{error}</p>}
          </div>
        ) : (
          <>
            <Meter levels={levels} current={current} via={heardVia} />
            <div className="flex items-center justify-between font-mono text-xs text-slate-400">
              <span>
                Rows {received}/{SIZE} · good frames {good} · rejected {bad}
              </span>
              <button
                type="button"
                onClick={clear}
                className="rounded border border-white/15 px-2 py-1"
              >
                Clear
              </button>
            </div>
          </>
        )}

        <p className="text-center text-xs text-slate-500">
          Self-test on this device:{" "}
          <button type="button" onClick={() => void runSelfTest("signal")} className="underline">
            signal
          </button>{" "}
          ·{" "}
          <button type="button" onClick={() => void runSelfTest("music")} className="underline">
            music
          </button>
        </p>
      </div>
    </main>
  );
}

function StatusBanner({
  status,
  received,
  listening,
}: {
  status: Assembler["status"];
  received: number;
  listening: boolean;
}) {
  if (status === "verified") {
    return (
      <div className="rounded-xl bg-emerald-400 px-4 py-3 text-center font-semibold text-black">
        Map complete · verified
      </div>
    );
  }
  const text =
    status === "mismatch"
      ? "Checksum didn't match — catching the rows again on the next pass"
      : status === "receiving"
        ? `Receiving… ${received} of ${SIZE} rows`
        : listening
          ? "Listening for the signal…"
          : "Waiting for the microphone";
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-center font-mono text-sm text-slate-200">
      {text}
    </div>
  );
}

function RouteCard({ route }: { route: WaterRoute | null }) {
  if (!route) {
    return (
      <div className="rounded-xl border border-amber-300/30 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">
        The map has no crash site or no freshwater marked — no route to plot.
      </div>
    );
  }
  const km = route.meters >= 1000 ? `${(route.meters / 1000).toFixed(1)} km` : `${route.meters} m`;
  const hours = Math.max(0.25, route.meters / 3000); // ~3 km/h through jungle
  return (
    <div className="rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-3">
      <p className="font-mono text-xs uppercase tracking-[0.25em] text-amber-300">Route to water</p>
      <p className="mt-1 text-lg font-semibold">
        Freshwater {km} {route.bearing} of the crash site
      </p>
      <p className="text-sm text-amber-100/80">
        About {hours < 1 ? `${Math.round(hours * 60)} min` : `${hours.toFixed(1)} h`} on foot.
        Follow the dashed line.
      </p>
    </div>
  );
}

function Meter({ levels, current, via }: { levels: number[]; current: number; via: ToneSetName }) {
  return (
    <div className="relative flex h-24 items-end gap-2 rounded-xl border border-white/10 bg-white/5 p-3 pt-6">
      <span
        className={`absolute left-3 top-1.5 font-mono text-[10px] uppercase tracking-[0.2em] ${
          via === "music" ? "text-fuchsia-300" : "text-cyan-300"
        }`}
      >
        {via === "music" ? "♪ hearing music" : "hearing signal"}
      </span>
      {TONE_LABELS[via].map((label, i) => {
        const db = levels[i] ?? -120;
        const h = Math.max(4, Math.min(100, ((db + 110) / 80) * 100));
        const on = current === i;
        return (
          <div key={label} className="flex flex-1 flex-col items-center gap-1">
            <div className="flex h-12 w-full items-end">
              <div
                className={`w-full rounded-sm transition-[height] duration-75 ${
                  on
                    ? i === 5
                      ? "bg-amber-300"
                      : via === "music"
                        ? "bg-fuchsia-300"
                        : "bg-cyan-300"
                    : "bg-white/20"
                }`}
                style={{ height: `${h}%` }}
              />
            </div>
            <span className={`font-mono text-[10px] ${on ? "text-white" : "text-slate-500"}`}>
              {label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
