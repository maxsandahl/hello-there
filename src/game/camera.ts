/**
 * Camera helpers shared by the projector and the phones.
 *
 * Auto-exposure and auto white balance are the main enemy of background
 * subtraction: when someone steps in, the camera re-adjusts and the whole
 * picture "changes". Where the browser and camera allow it, we freeze those
 * settings right before capturing the background.
 */

type ExtendedCapabilities = MediaTrackCapabilities & {
  exposureMode?: string[];
  whiteBalanceMode?: string[];
  focusMode?: string[];
};

function videoTrack(video: HTMLVideoElement | null): MediaStreamTrack | null {
  const stream = video?.srcObject;
  if (!(stream instanceof MediaStream)) return null;
  return stream.getVideoTracks()[0] ?? null;
}

async function setModes(video: HTMLVideoElement | null, mode: "manual" | "continuous") {
  const track = videoTrack(video);
  if (!track || typeof track.getCapabilities !== "function") return false;
  const caps = track.getCapabilities() as ExtendedCapabilities;
  const advanced: { exposureMode?: string; whiteBalanceMode?: string; focusMode?: string } = {};
  if (caps.exposureMode?.includes(mode)) advanced.exposureMode = mode;
  if (caps.whiteBalanceMode?.includes(mode)) advanced.whiteBalanceMode = mode;
  if (caps.focusMode?.includes(mode)) advanced.focusMode = mode;
  if (!advanced.exposureMode && !advanced.whiteBalanceMode && !advanced.focusMode) return false;
  try {
    await track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/** Freeze exposure / white balance / focus. Resolves true if anything was locked. */
export function lockCamera(video: HTMLVideoElement | null) {
  return setModes(video, "manual");
}

/** Back to automatic (used before re-calibrating, so the camera can settle first). */
export function unlockCamera(video: HTMLVideoElement | null) {
  return setModes(video, "continuous");
}

/** Keep a phone's screen from going to sleep while it is part of the bridge. */
export async function keepScreenAwake(): Promise<() => void> {
  const nav = navigator as Navigator & {
    wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> };
  };
  if (!nav.wakeLock) return () => {};
  let lock: { release(): Promise<void> } | null = null;
  const acquire = async () => {
    try {
      lock = await nav.wakeLock!.request("screen");
    } catch {
      lock = null;
    }
  };
  // The lock is dropped whenever the tab is hidden; take it again on return.
  const onVisible = () => {
    if (document.visibilityState === "visible") void acquire();
  };
  await acquire();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    void lock?.release();
  };
}
