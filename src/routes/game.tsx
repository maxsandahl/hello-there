import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import QRCode from "qrcode";

import { lockCamera, unlockCamera } from "@/game/camera";
import { cloudAvailable, joinRoom, randomRoomCode } from "@/game/net";
import { PhoneHub } from "@/game/phones";
import { Renderer } from "@/game/render";
import { Vision, type DetectMode } from "@/game/vision";
import { LEVELS, World, type HeroState } from "@/game/world";

export const Route = createFileRoute("/game")({
  head: () => ({
    meta: [
      { title: "Shadow Bridge — play" },
      {
        name: "description",
        content: "Your silhouette is the bridge. Hold out your arm and help the walker cross.",
      },
    ],
  }),
  component: Game,
});

/** Grid width in cells; height follows the screen's aspect ratio. */
const GRID_W = 160;

type CamState = "starting" | "on" | "off";

function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Mutable game objects live in refs so the animation loop never re-renders React.
  const visionRef = useRef<Vision | null>(null);
  const worldRef = useRef<World | null>(null);
  const levelRef = useRef(0);
  const pointerRef = useRef<{ x: number; y: number; down: boolean; long: boolean } | null>(null);
  const showCamRef = useRef(false);
  const hubRef = useRef<PhoneHub | null>(null);

  const [cam, setCam] = useState<CamState>("starting");
  const [level, setLevel] = useState(0);
  const [heroState, setHeroState] = useState<HeroState>("walk");
  const [mode, setMode] = useState<DetectMode>("dark");
  const [threshold, setThreshold] = useState(80);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [calibrated, setCalibrated] = useState(false);
  const [showCam, setShowCam] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [phones, setPhones] = useState<{ id: string; name: string; color: string }[]>([]);

  // Room for phones: a short code (kept across reloads) and a QR code to the join page.
  useEffect(() => {
    let code = sessionStorage.getItem("shadow-bridge-room");
    if (!code) {
      code = randomRoomCode();
      sessionStorage.setItem("shadow-bridge-room", code);
    }
    setRoomCode(code);
    const url = `${window.location.origin}/join/${code}`;
    void QRCode.toDataURL(url, {
      margin: 1,
      width: 360,
      color: { dark: "#120a26", light: "#ffffff" },
    }).then(setQr);
    const room = joinRoom(code);
    const hub = new PhoneHub(room);
    hub.onChange = () =>
      setPhones([...hub.phones.values()].map(({ id, name, color }) => ({ id, name, color })));
    hubRef.current = hub;
    return () => {
      hubRef.current = null;
      room.close();
    };
  }, []);

  // Camera.
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const video = videoRef.current;
        if (video) {
          video.srcObject = s;
          void video.play();
        }
        setCam("on");
      })
      .catch(() => setCam("off"));
    if (!navigator.mediaDevices) setCam("off");
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Main loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const vision = new Vision();
    visionRef.current = vision;
    const renderer = new Renderer();
    let own = new Uint8Array(0); // webcam + mouse
    let combined = new Uint8Array(0); // own + phones (what the walker collides with)
    let layers: Uint8Array[] = [];
    let lastState: HeroState = "walk";
    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // Fit the canvas to the window.
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = Math.round(window.innerWidth * dpr);
      const H = Math.round(window.innerHeight * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      const gw = GRID_W;
      const gh = Math.max(40, Math.round((GRID_W * H) / W));
      let world = worldRef.current;
      if (!world || world.w !== gw || world.h !== gh || world.level !== LEVELS[levelRef.current]) {
        world = new World(gw, gh, LEVELS[levelRef.current]!);
        worldRef.current = world;
        vision.resize(gw, gh);
        own = new Uint8Array(gw * gh);
        combined = new Uint8Array(gw * gh);
        layers = [];
        setCalibrated(vision.calibrated);
        setMode(vision.mode);
      }

      // Silhouette from the camera, plus an optional mouse "arm" for testing.
      const video = videoRef.current;
      const wasCalibrating = vision.calibrating;
      const gotFrame = video ? vision.process(video) : false;
      if (wasCalibrating && !vision.calibrating) {
        setCalibrated(true);
        setMode(vision.mode);
      }
      if (gotFrame) own.set(vision.mask);
      else own.fill(0);
      const p = pointerRef.current;
      if (p && p.down) {
        const px = Math.round((p.x / window.innerWidth) * gw);
        const py = Math.round((p.y / window.innerHeight) * gh);
        const half = Math.round(gw * (p.long ? 0.3 : 0.16));
        for (let y = py; y < Math.min(gh, py + 3); y++) {
          for (let x = Math.max(0, px - half); x < Math.min(gw, px + half); x++) {
            if (y >= 0) own[y * gw + x] = 1;
          }
        }
      }

      // Phones: each one's silhouette lands in its own slot over the chasm.
      combined.set(own);
      const hub = hubRef.current;
      let phoneLayers: { mask: Uint8Array; color: string }[] = [];
      let slots: { x: number; y: number; w: number; h: number; color: string; name: string }[] = [];
      if (hub) {
        hub.prune(now);
        const list = [...hub.phones.values()];
        while (layers.length < list.length) layers.push(new Uint8Array(gw * gh));
        const rects = hub.paint(world, combined, layers);
        phoneLayers = list.map((ph, i) => ({ mask: layers[i]!, color: ph.color }));
        slots = rects.map((r, i) => ({ ...r, color: list[i]!.color, name: list[i]!.name }));
      }

      // Two physics substeps per frame keep fast falls from tunnelling.
      world.step(dt / 2, combined);
      world.step(dt / 2, combined);

      const preview = showCamRef.current && gotFrame ? vision.frame : null;
      renderer.draw(ctx, W, H, world, own, now / 1000, preview, phoneLayers, slots);

      if (world.hero.state !== lastState) {
        lastState = world.hero.state;
        setHeroState(lastState);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const calibrate = useCallback(() => {
    if (countdown !== null) return;
    let n = 3;
    setCountdown(n);
    // Let the camera auto-adjust to the empty scene during the countdown, then freeze it.
    void unlockCamera(videoRef.current);
    const id = window.setInterval(() => {
      n--;
      if (n > 0) {
        setCountdown(n);
      } else {
        window.clearInterval(id);
        setCountdown(null);
        void lockCamera(videoRef.current).then(() => visionRef.current?.startCalibration(15));
      }
    }, 1000);
  }, [countdown]);

  const toggleMode = useCallback(() => {
    const v = visionRef.current;
    if (!v) return;
    v.mode = v.mode === "dark" ? "diff" : "dark";
    setMode(v.mode);
    setThreshold(v.mode === "dark" ? v.darkThreshold : v.diffThreshold);
  }, []);

  const changeThreshold = (value: number) => {
    const v = visionRef.current;
    if (!v) return;
    if (v.mode === "dark") v.darkThreshold = value;
    else v.diffThreshold = value;
    setThreshold(value);
  };

  const goToLevel = useCallback((i: number) => {
    const next = ((i % LEVELS.length) + LEVELS.length) % LEVELS.length;
    levelRef.current = next;
    setLevel(next);
    worldRef.current = null;
    setHeroState("walk");
  }, []);

  const restart = useCallback(() => {
    worldRef.current?.respawn();
    setHeroState("walk");
  }, []);

  const toggleCam = useCallback(() => {
    showCamRef.current = !showCamRef.current;
    setShowCam(showCamRef.current);
  }, []);

  // Keyboard shortcuts, handy when presenting from across the room.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "c") calibrate();
      else if (k === "m") toggleMode();
      else if (k === "v") toggleCam();
      else if (k === "r") restart();
      else if (k === "n") goToLevel(levelRef.current + 1);
      else if (k === "h") setShowUi((s) => !s);
      else if (k === "f") {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [calibrate, toggleMode, toggleCam, restart, goToLevel]);

  const lvl = LEVELS[level]!;
  const isLast = level === LEVELS.length - 1;

  return (
    <div
      className="fixed inset-0 select-none overflow-hidden bg-black text-white"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button, input, a")) return;
        pointerRef.current = { x: e.clientX, y: e.clientY, down: true, long: e.shiftKey };
      }}
      onPointerMove={(e) => {
        const p = pointerRef.current;
        if (p) {
          p.x = e.clientX;
          p.y = e.clientY;
          p.long = e.shiftKey;
        }
      }}
      onPointerUp={() => {
        if (pointerRef.current) pointerRef.current.down = false;
      }}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <video ref={videoRef} className="hidden" playsInline muted />

      {showUi && (
        <>
          <div className="pointer-events-none absolute left-6 top-5">
            <p className="text-xs uppercase tracking-[0.3em] text-white/60">
              Shadow Bridge · Level {level + 1}
            </p>
            <h1 className="text-3xl font-bold">{lvl.name}</h1>
            <p className="mt-1 text-white/80">{lvl.hint}</p>
          </div>

          <div className="absolute right-5 top-5 flex max-w-[50vw] flex-wrap items-center justify-end gap-2 text-sm">
            <span className="rounded-full bg-white/10 px-3 py-1.5 text-white/80">
              {cam === "starting" && "Starting camera…"}
              {cam === "off" && "No camera — drag the mouse to build a bridge"}
              {cam === "on" &&
                (mode === "diff"
                  ? calibrated
                    ? "Mode: moved vs. background"
                    : "Mode: background — press Calibrate"
                  : "Mode: dark silhouette")}
            </span>
            <ToolButton onClick={calibrate} disabled={cam !== "on"}>
              Calibrate (C)
            </ToolButton>
            <ToolButton onClick={toggleMode} disabled={cam !== "on"}>
              Switch mode (M)
            </ToolButton>
            <ToolButton onClick={toggleCam} disabled={cam !== "on"}>
              {showCam ? "Hide camera (V)" : "Show camera (V)"}
            </ToolButton>
            <label className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5">
              Sensitivity
              <input
                type="range"
                min={20}
                max={mode === "dark" ? 200 : 250}
                value={threshold}
                onChange={(e) => changeThreshold(Number(e.target.value))}
                className="w-28 accent-cyan-300"
                // Higher threshold = more cells count as silhouette in dark mode, fewer in diff mode.
                style={{ direction: mode === "dark" ? "ltr" : "rtl" }}
              />
            </label>
          </div>

          <p className="pointer-events-none absolute bottom-4 left-6 text-xs text-white/50">
            R restart · N next level · F fullscreen · H hide controls · drag the mouse (Shift =
            longer) to fake an arm
          </p>
          <Link to="/" className="absolute bottom-4 right-6 text-xs text-white/50 hover:text-white">
            ← Home
          </Link>
        </>
      )}

      {roomCode && (
        <div className="absolute bottom-10 right-6 flex items-end gap-4">
          {phones.length > 0 && (
            <ul className="flex flex-col items-end gap-1.5 text-sm">
              {phones.map((p) => (
                <li
                  key={p.id}
                  className="rounded-full px-3 py-1 font-semibold text-black"
                  style={{ backgroundColor: p.color }}
                >
                  {p.name}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col items-center rounded-2xl bg-white/10 p-3 backdrop-blur">
            {qr && <img src={qr} alt={`Join room ${roomCode}`} className="h-32 w-32 rounded-lg" />}
            <p className="mt-2 text-xs uppercase tracking-[0.2em] text-white/70">Scan to join</p>
            <p className="text-lg font-bold tracking-[0.3em]">{roomCode}</p>
            {!cloudAvailable && (
              <a
                href={`/join/${roomCode}`}
                target="_blank"
                rel="noreferrer"
                className="mt-1 max-w-36 text-center text-[11px] leading-tight text-amber-200 underline"
              >
                Same-browser mode — open a phone tab here
              </a>
            )}
          </div>
        </div>
      )}

      {countdown !== null && (
        <Center>
          <p className="text-lg text-white/80">Step out of the camera's view</p>
          <p className="text-8xl font-bold">{countdown}</p>
        </Center>
      )}

      {heroState === "dead" && (
        <Center>
          <p className="text-6xl font-bold">Splash!</p>
          <p className="mt-2 text-white/80">Try again…</p>
        </Center>
      )}

      {heroState === "won" && (
        <Center>
          <p className="text-6xl font-bold">You made it!</p>
          <div className="pointer-events-auto mt-6 flex gap-3">
            <ToolButton onClick={restart}>Play again</ToolButton>
            <ToolButton onClick={() => goToLevel(level + 1)} primary>
              {isLast ? "Back to level 1" : "Next level →"}
            </ToolButton>
          </div>
        </Center>
      )}
    </div>
  );
}

function Center({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]">
      {children}
    </div>
  );
}

function ToolButton({
  children,
  onClick,
  disabled,
  primary,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        "rounded-full px-4 py-1.5 font-medium transition-colors disabled:opacity-40 " +
        (primary ? "bg-cyan-300 text-black hover:bg-cyan-200" : "bg-white/15 hover:bg-white/25")
      }
    >
      {children}
    </button>
  );
}
