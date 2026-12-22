// Is the server reachable right now? One small store the whole till shares.
//
// WHY: while offline, following a link makes Next fall back to a full page load,
// which fails and closes the till — and Bluefy probably can't reopen it until
// the internet is back (docs/offline-plan.md). So the shell asks here before
// letting a tap navigate, and actions report here when a request fails.
//
// navigator.onLine alone isn't enough: Wi-Fi with no internet behind it still
// reads as "online". Only a real request to our own server settles it.

import { unstable_rethrow } from "next/navigation";
import { useSyncExternalStore } from "react";

type Connectivity = {
  offline: boolean;
  /** A tap was just stopped because it needs internet — the banner says so. */
  blocked: boolean;
};

const ONLINE: Connectivity = { offline: false, blocked: false };
const CHECK_TIMEOUT_MS = 5000;
const POLL_MS = 3000; // while offline, how often to look for the internet
const FRESH_MS = 10_000; // a success this recent is trusted without a new check
const SLOW_ACTION_MS = 4000; // an action still waiting after this gets a check

let state = ONLINE;
let lastOkAt = 0;
let checking: Promise<boolean> | null = null;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Connectivity) {
  if (next.offline === state.offline && next.blocked === state.blocked) return;
  state = next;
  listeners.forEach((l) => l());
}

function markOnline() {
  lastOkAt = Date.now();
  clearTimeout(pollTimer);
  set(ONLINE);
}

function markOffline() {
  lastOkAt = 0;
  set({ offline: true, blocked: state.blocked });
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => void checkOnline(), POLL_MS);
}

/** Ask the server directly. Any answer at all, even an error, means online. */
export function checkOnline(): Promise<boolean> {
  checking ??= fetch("/manifest.webmanifest", {
    method: "HEAD",
    cache: "no-store",
    redirect: "manual", // an expired session redirects; that's still an answer
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  })
    .then(
      () => {
        markOnline();
        return true;
      },
      () => {
        markOffline();
        return false;
      },
    )
    .finally(() => {
      checking = null;
    });
  return checking;
}

/** Reached the server moments ago, so a tap can go through without a check. */
export function recentlyOnline(): boolean {
  return !state.offline && Date.now() - lastOkAt < FRESH_MS;
}

/** Tell the operator the thing they just tapped needs internet. */
export function reportBlocked() {
  set({ offline: true, blocked: true });
}

/**
 * Run a Server Action, returning null if it couldn't reach the server — so the
 * screen can keep the order and offer a retry instead of crashing. Redirects and
 * genuine server errors still throw, as before.
 *
 * null does NOT mean the server did nothing: the reply may be what got lost. Only
 * use this for actions that are safe to repeat.
 */
export async function attempt<T extends object>(
  action: () => Promise<T>,
): Promise<T | null> {
  // A dead connection can hang for a minute before failing; show the banner
  // well before that.
  const slow = setTimeout(() => void checkOnline(), SLOW_ACTION_MS);
  try {
    const result = await action();
    markOnline();
    return result;
  } catch (err) {
    unstable_rethrow(err);
    const online = await checkOnline();
    // fetch rejects with a TypeError when the network fails, even if it's back
    // by the time we check.
    if (!online || err instanceof TypeError) return null;
    throw err;
  } finally {
    clearTimeout(slow);
  }
}

function subscribe(onChange: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("offline", markOffline);
    window.addEventListener("online", checkOnline);
    if (!navigator.onLine) queueMicrotask(markOffline);
  }
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) {
      window.removeEventListener("offline", markOffline);
      window.removeEventListener("online", checkOnline);
      clearTimeout(pollTimer);
    }
  };
}

export function useConnectivity(): Connectivity {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => ONLINE,
  );
}
