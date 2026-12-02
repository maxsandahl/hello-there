import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

const PUBLISHED = "https://anything-can-begin.lovable.app";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Last Signal" },
      {
        name: "description",
        content: "Send the last copy of a map from a laptop to a phone through sound — no network.",
      },
    ],
  }),
  component: Index,
});

function PhoneQr() {
  const [url, setUrl] = useState(`${PUBLISHED}/receive`);
  useEffect(() => {
    const o = window.location.origin;
    if (!/localhost|127\.0\.0\.1|id-preview--/.test(o)) setUrl(`${o}/receive`);
  }, []);
  return (
    <Link
      to="/receive"
      aria-label="Phone: scan to listen and redraw"
      className="flex flex-col items-center rounded-2xl border border-cyan-300/40 bg-cyan-300/10 px-6 py-5 hover:bg-cyan-300/20"
    >
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-cyan-300">Phone · scan me</p>
      <div className="mt-3 rounded-lg bg-white p-2">
        <QRCodeSVG value={url} size={132} />
      </div>
      <p className="mt-2 text-sm font-semibold">Listen & redraw</p>
    </Link>
  );
}

function Index() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#0b1018] px-6 py-12 text-center text-slate-100">
      <p className="font-mono text-xs uppercase tracking-[0.4em] text-amber-300/80">
        No Wi-Fi · no signal · one map
      </p>
      <h1 className="mt-3 text-5xl font-bold md:text-7xl">Last Signal</h1>
      <p className="mt-6 max-w-xl text-lg text-slate-300">
        Two survey pilots survive a crash on a remote island. The laptop's screen is broken, but it
        holds the only copy of the map to a freshwater spring. The phone can leave on foot. The
        laptop plays the map as sound; the phone listens and redraws it.
      </p>
      <div className="mt-10 grid w-full max-w-lg gap-3 sm:grid-cols-2">
        <Link
          to="/send"
          className="rounded-2xl border border-amber-300/40 bg-amber-300/10 px-6 py-5 text-left hover:bg-amber-300/20"
        >
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-amber-300">Laptop</p>
          <p className="mt-1 text-xl font-semibold">Draw & broadcast</p>
        </Link>
        <PhoneQr />
      </div>
      <p className="mt-8 max-w-md text-sm text-slate-500">
        Open both pages and allow the microphone on the phone first. Then turn off Wi-Fi and mobile
        data — everything after that happens on the devices.
      </p>
    </main>
  );
}
