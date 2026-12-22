"use client";

// ---------------------------------------------------------------------------
// TEMPORARY diagnostic page (docs/offline-plan.md, Phase 0), like /print-test.
// Run it on the real iPad in Bluefy to learn what the browser can do with no
// internet. Delete this folder and public/offline-test-sw.js once answered.
// ---------------------------------------------------------------------------

import { useState, useSyncExternalStore } from "react";

import { useConnectivity } from "@/lib/connectivity";
import { encodeReceipt } from "@/lib/escpos";
import { usePrinter } from "@/lib/printer-context";

const KEY = "cc-offline-test";
const CACHE = "offline-test";
const SCOPE = "/offline-test";

type Saved = {
  savedAt?: number; // "Save test data" was tapped
  loads: number; // page loads since then
  hiddenAt?: number; // left the page and hasn't come back yet
  away?: string; // result of the last time away
};
type Info = {
  serviceWorker: boolean;
  openedBySavedCopy: boolean;
  openedAt: number;
  saved: Saved;
};

function read(): Saved {
  try {
    return { loads: 0, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { loads: 0 };
  }
}

const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;
const time = (ms: number) => new Date(ms).toLocaleTimeString("en-MY");

// Browser facts live outside React: read once on load, updated by events.
let info: Info | null = null;
const listeners = new Set<() => void>();

function update(change: Partial<Saved>) {
  if (!info) return;
  info = { ...info, saved: { ...info.saved, ...change } };
  localStorage.setItem(KEY, JSON.stringify(info.saved));
  listeners.forEach((l) => l());
}

function onVisibility() {
  if (document.hidden) {
    update({ hiddenAt: Date.now() });
  } else if (info?.saved.hiddenAt) {
    const gone = minutes(Date.now() - info.saved.hiddenAt);
    update({ hiddenAt: undefined, away: `Away ${gone}: page STAYED open` });
  }
}

function subscribe(onChange: () => void) {
  if (!info) {
    const saved = read();
    info = {
      serviceWorker: "serviceWorker" in navigator,
      openedBySavedCopy: Boolean(navigator.serviceWorker?.controller),
      openedAt: Date.now(),
      saved,
    };
    // hiddenAt still set on a fresh load: the page was closed while away.
    update({
      loads: saved.savedAt ? saved.loads + 1 : 0,
      hiddenAt: undefined,
      away: saved.hiddenAt
        ? `Away ${minutes(Date.now() - saved.hiddenAt)}: page was RELOADED`
        : saved.away,
    });
  }
  listeners.add(onChange);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    listeners.delete(onChange);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

function testTicket(offline: boolean): Uint8Array {
  return encodeReceipt([
    "OFFLINE TEST",
    offline ? "Printed with NO internet" : "Printed while online",
    time(Date.now()),
  ]);
}

/** Save this page and every file it needs, then hand it to the service worker. */
async function saveForOffline() {
  await navigator.serviceWorker.register("/offline-test-sw.js", { scope: SCOPE });
  const res = await fetch(SCOPE, { cache: "no-store" });
  const html = await res.clone().text();
  const files = new Set([
    ...(html.match(/\/_next\/static\/[^"'\\\s)]+/g) ?? []),
    ...performance
      .getEntriesByType("resource")
      .map((r) => r.name)
      .filter((n) => n.startsWith(`${location.origin}/_next/static/`)),
  ]);
  const cache = await caches.open(CACHE);
  await cache.put(SCOPE, res);
  // One missing file shouldn't sink the test; the reload shows if it mattered.
  await Promise.allSettled([...files].map((f) => cache.add(f)));
}

async function removeOfflineCopy() {
  const reg = await navigator.serviceWorker?.getRegistration(SCOPE);
  await reg?.unregister();
  if ("caches" in window) await caches.delete(CACHE);
  localStorage.removeItem(KEY);
}

export default function OfflineTestPage() {
  const now = useSyncExternalStore(
    subscribe,
    () => info,
    () => null,
  );
  const { offline } = useConnectivity();
  const printer = usePrinter();
  const [note, setNote] = useState("");

  const run = (doing: string, done: string, job: () => Promise<unknown>) => async () => {
    setNote(doing);
    try {
      await job();
      setNote(done);
    } catch (err) {
      setNote(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  if (!now) return null;
  const { saved } = now;

  return (
    <main className="catalog" style={{ maxWidth: 760 }}>
      <div className="cat-head">
        <h1>Offline test</h1>
        <span className="count">{offline ? "NO INTERNET" : "online"}</span>
      </div>
      <p className="cat-sub">
        Page opened {time(now.openedAt)}. Screenshot this page after each test.
      </p>
      {note && (
        <p role="status" style={{ color: "var(--marigold)", marginBottom: 14 }}>
          {note}
        </p>
      )}

      <section className="itemcard">
        <h3>1. Can the page open with no internet?</h3>
        <p className="cat-sub">
          Service workers:{" "}
          <b>{now.serviceWorker ? "AVAILABLE" : "NOT AVAILABLE in this browser"}</b>
          {now.openedBySavedCopy && offline && (
            <b> · PASSED: this page opened with no internet</b>
          )}
        </p>
        <p className="cat-sub">
          Tap Save, turn on airplane mode, then refresh. If this page comes back,
          it passed.
        </p>
        <button
          className="mini"
          disabled={!now.serviceWorker || offline}
          onClick={run(
            "Saving…",
            "Saved. Turn on airplane mode, then refresh.",
            saveForOffline,
          )}
        >
          Save page for offline
        </button>
      </section>

      <section className="itemcard">
        <h3>2. Is saved data kept?</h3>
        <p className="cat-sub">
          {saved.savedAt ? (
            <b>
              Data from {new Date(saved.savedAt).toLocaleString("en-MY")} is still
              here after {saved.loads} reload{saved.loads === 1 ? "" : "s"}
            </b>
          ) : (
            "Nothing saved."
          )}
        </p>
        <p className="cat-sub">
          Tap Save, force-quit Bluefy, reopen this page. Repeat with an iPad
          restart. &quot;Nothing saved&quot; means it was lost.
        </p>
        <button
          className="mini"
          onClick={() => {
            update({ savedAt: Date.now(), loads: 0 });
            setNote("Test data saved. Force-quit Bluefy, then reopen this page.");
          }}
        >
          Save test data
        </button>
      </section>

      <section className="itemcard">
        <h3>3. Does printing work with no internet?</h3>
        <p className="cat-sub">
          Printer: <b>{printer.status}</b>. Turn on airplane mode, turn Bluetooth
          back on, connect with the printer button in the top bar, then print.
        </p>
        <button
          className="mini"
          disabled={printer.status !== "connected"}
          onClick={run("Printing…", "Sent. Check the paper.", () =>
            printer.print(testTicket(offline)),
          )}
        >
          Print test
        </button>
      </section>

      <section className="itemcard">
        <h3>4. Does the page stay open in the background?</h3>
        <p className="cat-sub">
          <b>{saved.away ?? "Not tested yet"}</b>
        </p>
        <p className="cat-sub">
          Switch to another app for 30 minutes, then come back.
        </p>
      </section>

      <button
        className="mini danger"
        onClick={run(
          "Clearing…",
          "Cleared. Refresh to start again.",
          removeOfflineCopy,
        )}
      >
        Clear all test data
      </button>
    </main>
  );
}
