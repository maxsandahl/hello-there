import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

import { keepScreenAwake, lockCamera, unlockCamera } from "@/game/camera";
import { joinRoom, packMask, type Room } from "@/game/net";
import { PHONE_GRID } from "@/game/phones";
import { Vision } from "@/game/vision";

export const Route = createFileRoute("/join/$room")({
  head: () => ({
    meta: [
      { title: "Shadow Bridge — join" },
      { name: "description", content: "Your phone becomes a piece of the bridge." },
      { name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1" },
    ],
  }),
  component: Join,
});

const NAMES = ["Fox", "Owl", "Moth", "Otter", "Lynx", "Wren", "Seal", "Hare", "Crow", "Newt"];
const SEND_EVERY_MS = 66; // ~15 updates per second

type Facing = "user" | "environment";

function Join() {
  const { room: code } = Route.useParams();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const visionRef = useRef<Vision | null>(null);
  const drawRef = useRef(new Uint8Array(PHONE_GRID * PHONE_GRID));
  const colorRef = useRef("#6ec6ff");

  const [id] = useState(() => Math.random().toString(36).slice(2, 10));
  const [name] = useState(() => NAMES[Math.floor(Math.random() * NAMES.length)]!);
  const [facing, setFacing] = useState<Facing>("user");
  const [cam, setCam] = useState<"starting" | "on" | "off">("starting");
  const [color, setColor] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ slot: number; of: number } | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [calibrated, setCalibrated] = useState(false);
  const [kind, setKind] = useState<Room["kind"] | null>(null);

  // Camera (restarts when switching front/back).
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    setCam("starting");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCam("off");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 480 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          void v.play();
        }
        if (visionRef.current) visionRef.current.mirror = facing === "user";
        setCam("on");
      })
      .catch(() => setCam("off"));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  // Room + loop: read the camera, draw the mask, send it ~10×/s.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const room = joinRoom(code);
    setKind(room.kind);
    room.on("roster", (p) => {
      const players = (p.players ?? []) as {
        id: string;
        color: string;
        slot: number;
        of: number;
      }[];
      const me = players.find((pl) => pl.id === id);
      if (me) {
        colorRef.current = me.color;
        setColor(me.color);
        setSlot({ slot: me.slot, of: me.of });
      } else {
        setSlot(null);
      }
    });
    room.send("hello", { id, name });

    const vision = new Vision();
    vision.resize(PHONE_GRID, PHONE_GRID);
    vision.mirror = true;
    visionRef.current = vision;
    const out = new Uint8Array(PHONE_GRID * PHONE_GRID);
    const tile = document.createElement("canvas");
    tile.width = tile.height = PHONE_GRID;
    const tctx = tile.getContext("2d")!;
    const img = tctx.createImageData(PHONE_GRID, PHONE_GRID);

    let raf = 0;
    let lastSend = 0;
    let lastHello = performance.now();
    let wasCalibrating = false;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const size = Math.min(window.innerWidth, window.innerHeight - 220);
      const px = Math.max(200, Math.round(size));
      if (canvas.width !== px) {
        canvas.width = px;
        canvas.height = px;
      }

      const video = videoRef.current;
      const got = video ? vision.process(video) : false;
      if (wasCalibrating && !vision.calibrating) setCalibrated(true);
      wasCalibrating = vision.calibrating;

      const draw = drawRef.current;
      for (let i = 0; i < out.length; i++) out[i] = (got && vision.mask[i]) || draw[i] ? 1 : 0;

      // Render: faint camera, then the silhouette in the player's colour.
      ctx.fillStyle = "#120a26";
      ctx.fillRect(0, 0, px, px);
      if (got) {
        ctx.globalAlpha = 0.35;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(vision.frame, 0, 0, px, px);
        ctx.globalAlpha = 1;
      }
      const [r, g, b] = hexToRgb(colorRef.current);
      for (let i = 0; i < out.length; i++) {
        img.data[i * 4] = r;
        img.data[i * 4 + 1] = g;
        img.data[i * 4 + 2] = b;
        img.data[i * 4 + 3] = out[i] ? 230 : 0;
      }
      tctx.putImageData(img, 0, 0);
      ctx.save();
      ctx.shadowColor = colorRef.current;
      ctx.shadowBlur = 20;
      ctx.drawImage(tile, 0, 0, px, px);
      ctx.restore();

      if (now - lastSend > SEND_EVERY_MS) {
        lastSend = now;
        room.send("mask", { id, name, bits: packMask(out) });
      }
      if (now - lastHello > 2000) {
        lastHello = now;
        room.send("hello", { id, name });
      }
    };
    raf = requestAnimationFrame(frame);

    let releaseWake = () => {};
    void keepScreenAwake().then((release) => (releaseWake = release));

    const bye = () => room.send("bye", { id });
    window.addEventListener("pagehide", bye);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pagehide", bye);
      bye();
      releaseWake();
      room.close();
    };
  }, [code, id, name]);

  const calibrate = useCallback(() => {
    if (countdown !== null) return;
    let n = 2;
    setCountdown(n);
    // Let the camera auto-adjust to the empty scene during the countdown, then freeze it.
    void unlockCamera(videoRef.current);
    const t = window.setInterval(() => {
      n--;
      if (n > 0) setCountdown(n);
      else {
        window.clearInterval(t);
        setCountdown(null);
        void lockCamera(videoRef.current).then(() => visionRef.current?.startCalibration(10));
      }
    }, 1000);
  }, [countdown]);

  // Calibrate automatically the first time each camera starts, so players
  // don't have to find the button; they can still re-calibrate any time.
  const autoCalibrated = useRef<Facing | null>(null);
  useEffect(() => {
    if (cam !== "on" || autoCalibrated.current === facing) return;
    autoCalibrated.current = facing;
    const t = window.setTimeout(calibrate, 700);
    return () => window.clearTimeout(t);
  }, [cam, facing, calibrate]);

  // Finger drawing: works without a camera, and adds to what the camera sees.
  const paint = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.buttons === 0 && e.type !== "pointerdown") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = Math.floor(((e.clientX - rect.left) / rect.width) * PHONE_GRID);
    const cy = Math.floor(((e.clientY - rect.top) / rect.height) * PHONE_GRID);
    const d = drawRef.current;
    for (let y = cy - 2; y <= cy + 2; y++) {
      for (let x = cx - 2; x <= cx + 2; x++) {
        if (x >= 0 && y >= 0 && x < PHONE_GRID && y < PHONE_GRID) d[y * PHONE_GRID + x] = 1;
      }
    }
  };

  const accent = color ?? "#6ec6ff";

  return (
    <main
      className="flex min-h-[100dvh] flex-col items-center gap-4 bg-[#120a26] px-4 py-5 text-center text-white"
      style={{ touchAction: "none" }}
    >
      <div>
        <p className="text-xs uppercase tracking-[0.3em] text-white/60">
          Shadow Bridge · room {code}
        </p>
        <h1 className="mt-1 text-2xl font-bold" style={{ color: accent }}>
          You are {name}
        </h1>
        <p className="text-sm text-white/75">
          {slot
            ? `Piece ${slot.slot} of ${slot.of} of the bridge — look at the big screen`
            : kind === "local"
              ? "Connecting… (same-browser mode: open the game in another tab)"
              : "Connecting to the big screen…"}
        </p>
      </div>

      <div className="relative">
        <canvas
          ref={canvasRef}
          className="rounded-2xl border-2"
          style={{ borderColor: accent }}
          onPointerDown={paint}
          onPointerMove={paint}
        />
        {countdown !== null && (
          <div className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl bg-black/60">
            <p className="text-sm">Move your hand away</p>
            <p className="text-6xl font-bold">{countdown}</p>
          </div>
        )}
      </div>

      <p className="max-w-sm text-sm text-white/70">
        {cam === "off"
          ? "No camera — draw your piece of the bridge with your finger."
          : calibrated
            ? "Put your hand in front of the camera. Its top edge is where the walker steps."
            : "Point the camera at something plain, tap Calibrate, then hold your hand in view. You can also draw with your finger."}
      </p>

      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={calibrate}
          disabled={cam !== "on"}
          className="rounded-full px-5 py-2.5 font-semibold text-black disabled:opacity-40"
          style={{ backgroundColor: accent }}
        >
          Calibrate
        </button>
        <button
          type="button"
          onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          disabled={cam === "off"}
          className="rounded-full bg-white/15 px-5 py-2.5 font-medium disabled:opacity-40"
        >
          Flip camera
        </button>
        <button
          type="button"
          onClick={() => drawRef.current.fill(0)}
          className="rounded-full bg-white/15 px-5 py-2.5 font-medium"
        >
          Clear drawing
        </button>
      </div>
      <video ref={videoRef} className="hidden" playsInline muted />
    </main>
  );
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
