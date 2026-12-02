import { createFileRoute, Link } from "@tanstack/react-router";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Shadow Bridge" },
      {
        name: "description",
        content: "Your silhouette is the bridge. A webcam game for the projector.",
      },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-[#1a1240] via-[#4b2f7a] to-[#e9845e] px-6 text-center text-white">
      <p className="text-sm uppercase tracking-[0.4em] text-white/70">A webcam game</p>
      <h1 className="mt-3 text-6xl font-bold md:text-8xl">Shadow Bridge</h1>
      <p className="mt-6 max-w-xl text-lg text-white/85">
        A little walker heads for a gap. Stand in front of the camera — your silhouette becomes
        solid ground. Hold out your arm to bridge the gap, and join hands to cross the wide one.
      </p>
      <Link
        to="/game"
        className="mt-10 rounded-full bg-cyan-300 px-10 py-4 text-xl font-semibold text-black shadow-[0_0_40px_rgba(110,230,255,0.6)] transition-transform hover:scale-105"
      >
        Play
      </Link>
      <p className="mt-6 text-sm text-white/60">
        Works best with a plain wall behind you and the camera fixed in place.
      </p>
    </main>
  );
}
