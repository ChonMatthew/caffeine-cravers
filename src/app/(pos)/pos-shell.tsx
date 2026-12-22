"use client";

// The app frame every protected screen shares: brand, nav, printer chip, clock,
// Lock. It's a client component because the nav highlights the current route,
// the clock ticks, and it owns the printer-connection context that the order
// flow reads across routes. Access itself is enforced by proxy.ts +
// requireSession() — this is just chrome.

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useRef,
  useSyncExternalStore,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import {
  checkOnline,
  recentlyOnline,
  reportBlocked,
  useConnectivity,
} from "@/lib/connectivity";
import { PrinterProvider } from "@/lib/printer-context";

import { logout } from "./actions";
import { PrinterButton } from "./printer-chip";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/order", label: "Order" },
  { href: "/recent", label: "Recent" },
  { href: "/catalog", label: "Catalog" },
  { href: "/reports", label: "Report" },
] as const;

function isCurrent(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Tick every second via an external store: getSnapshot returns a value that
// only changes when the second changes (so React doesn't loop), the server
// snapshot is null (no hydration mismatch), and there's no setState in an effect.
let clockCache = { sec: 0, at: 0 };
function clockSnapshot(): number {
  const sec = Math.floor(Date.now() / 1000);
  if (sec !== clockCache.sec) clockCache = { sec, at: Date.now() };
  return clockCache.sec;
}
function subscribeClock(onChange: () => void) {
  const id = setInterval(onChange, 1000);
  return () => clearInterval(id);
}

function Clock() {
  const sec = useSyncExternalStore(
    subscribeClock,
    clockSnapshot,
    () => 0, // server snapshot
  );
  // Render nothing until the client has a real second, so markup matches on SSR.
  if (sec === 0) return <div className="clock" aria-hidden />;
  const now = new Date(sec * 1000);
  const date = now.toLocaleDateString("en-MY", {
    weekday: "short",
    day: "2-digit",
    month: "short",
  });
  const time = now.toLocaleTimeString("en-MY", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return (
    <div className="clock">
      {date} <span className="dot">·</span> {time}
    </div>
  );
}

/**
 * Stops links and forms from leaving the page when the server can't be reached:
 * an offline navigation becomes a full page load that fails and closes the till.
 * Catches every one from the shell, so no screen has to remember to. A tap
 * right after a successful request passes straight through.
 */
function useOfflineGuard() {
  const router = useRouter();
  const busy = useRef(false);

  async function guard(proceed: () => void) {
    if (busy.current) return; // already checking an earlier tap
    busy.current = true;
    try {
      if (await checkOnline()) proceed();
      else reportBlocked();
    } finally {
      busy.current = false;
    }
  }

  return {
    onClickCapture(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
      // New-tab links (the report export) leave the till open whatever happens.
      if (!link || link.target === "_blank" || recentlyOnline()) return;
      e.preventDefault(); // next/link skips its own navigation when prevented
      const { pathname, search } = new URL(link.href);
      void guard(() => router.push(pathname + search));
    },
    onSubmitCapture(e: FormEvent) {
      if (recentlyOnline()) return;
      e.preventDefault(); // React skips the form's action when prevented
      const form = e.target as HTMLFormElement;
      const { submitter } = e.nativeEvent as SubmitEvent;
      // Re-submits through here, now recentlyOnline, so it goes through.
      void guard(() => {
        if (form.isConnected) form.requestSubmit(submitter);
      });
    },
  };
}

function OfflineBanner() {
  const { offline, blocked } = useConnectivity();
  if (!offline) return null;
  return (
    <div className="offline-bar" role="alert">
      <b>{blocked ? "That needs internet." : "No internet."}</b>{" "}
      {"Stay on this page. Don't refresh or close it."}
    </div>
  );
}

export function PosShell({
  shopName,
  children,
}: {
  shopName: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { offline } = useConnectivity();
  const guard = useOfflineGuard();

  return (
    <PrinterProvider>
      <div className="app" {...guard}>
        <header className="bar">
          <div className="brand">
            <svg className="reg" viewBox="0 0 24 24" aria-hidden>
              {/* generic cash register (placeholder brand mark) */}
              <rect x="3" y="10" width="18" height="10" rx="1.5" fill="var(--jade)" />
              <rect x="6" y="5" width="8" height="5" rx="1" fill="var(--jade)" />
              <rect
                x="15"
                y="6"
                width="4"
                height="4"
                rx="0.6"
                fill="var(--jade)"
                opacity="0.6"
              />
              <rect x="5.5" y="13" width="13" height="1.6" rx="0.8" fill="var(--key-lip)" />
              <rect x="5.5" y="16" width="8" height="1.6" rx="0.8" fill="var(--key-lip)" />
            </svg>
            <span className="brand-text">Caffeine Cravers</span>
            {/* Which shop this session trades as — always visible, never hidden
                at narrow widths like the wordmark is. */}
            <span className="shop-tag">{shopName}</span>
          </div>
          <nav className="nav">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                aria-current={isCurrent(pathname, n.href) ? "page" : undefined}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="bar-right">
            <PrinterButton />
            <Clock />
            <form action={logout}>
              {/* Logging back in needs internet, so locking offline would shut
                  the operator out. */}
              <button className="lock" title="Lock the till" disabled={offline}>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <rect x="5" y="11" width="14" height="9" rx="2" />
                  <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                </svg>
                Lock
              </button>
            </form>
          </div>
        </header>
        <OfflineBanner />
        <div className="stage">{children}</div>
      </div>
    </PrinterProvider>
  );
}
