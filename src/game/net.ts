/**
 * A tiny pub/sub "room" shared by the projector and the phones.
 *
 * With Lovable Cloud enabled (VITE_SUPABASE_URL + publishable key in the env),
 * messages go over Supabase Realtime broadcast, so any device can join.
 * Without it we fall back to BroadcastChannel, which only reaches other tabs
 * in the same browser — enough to develop and demo on one laptop.
 */
import { createClient, type RealtimeChannel } from "@supabase/supabase-js";

/** Message body. Known fields are declared so they can be read with dot access. */
export interface Payload {
  [key: string]: unknown;
  id?: unknown;
  name?: unknown;
  bits?: unknown;
  players?: unknown;
}

export type Handler = (payload: Payload) => void;

export interface Room {
  readonly kind: "cloud" | "local";
  send(event: string, payload: Payload): void;
  on(event: string, handler: Handler): void;
  close(): void;
}

const env = import.meta.env as Record<string, string | undefined>;
const SUPABASE_URL = env["VITE_SUPABASE_URL"];
const SUPABASE_KEY = env["VITE_SUPABASE_PUBLISHABLE_KEY"] ?? env["VITE_SUPABASE_ANON_KEY"];

export const cloudAvailable = Boolean(SUPABASE_URL && SUPABASE_KEY);

export function joinRoom(code: string): Room {
  return cloudAvailable ? cloudRoom(code) : localRoom(code);
}

function cloudRoom(code: string): Room {
  const client = createClient(SUPABASE_URL!, SUPABASE_KEY!, {
    auth: { persistSession: false },
  });
  const channel: RealtimeChannel = client.channel(`shadow-bridge-${code}`, {
    config: { broadcast: { self: false } },
  });
  let ready = false;
  let subscribed = false;
  const queue: [string, Payload][] = [];

  return {
    kind: "cloud",
    send(event, payload) {
      if (!ready) {
        // Keep only the latest few messages from before the socket is up.
        queue.push([event, payload]);
        if (queue.length > 5) queue.shift();
        return;
      }
      void channel.send({ type: "broadcast", event, payload });
    },
    on(event, handler) {
      channel.on("broadcast", { event }, (msg) => handler(msg["payload"] as Payload));
      // supabase-js needs listeners registered before subscribe(); subscribe lazily on first tick.
      queueMicrotask(subscribeOnce);
    },
    close() {
      void client.removeChannel(channel);
    },
  };

  function subscribeOnce() {
    if (subscribed) return;
    subscribed = true;
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        ready = true;
        for (const [e, p] of queue.splice(0)) {
          void channel.send({ type: "broadcast", event: e, payload: p });
        }
      }
    });
  }
}

function localRoom(code: string): Room {
  const bc = new BroadcastChannel(`shadow-bridge-${code}`);
  const handlers = new Map<string, Handler[]>();
  bc.onmessage = (e: MessageEvent<{ event: string; payload: Payload }>) => {
    for (const h of handlers.get(e.data.event) ?? []) h(e.data.payload);
  };
  return {
    kind: "local",
    send(event, payload) {
      bc.postMessage({ event, payload });
    },
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    close() {
      bc.close();
    },
  };
}

/** Pack a 0/1 mask into a base64 string (8 cells per byte). */
export function packMask(mask: Uint8Array): string {
  const bytes = new Uint8Array(Math.ceil(mask.length / 8));
  for (let i = 0; i < mask.length; i++) if (mask[i]) bytes[i >> 3]! |= 1 << (i & 7);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function unpackMask(data: string, length: number): Uint8Array {
  const s = atob(data);
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    const byte = s.charCodeAt(i >> 3);
    out[i] = (byte >> (i & 7)) & 1;
  }
  return out;
}

export function randomRoomCode(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let c = "";
  for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
  return c;
}

export const PLAYER_COLORS = ["#ff6b9a", "#7cf29a", "#ffd23f", "#c38bff", "#ff9f43", "#6ec6ff"];
