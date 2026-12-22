"use client";

// Payment: cash (the default) or DuitNow QR. DuitNow is always the exact total,
// so it has no keypad or change — the operator checks the money arrived, then
// confirms. The app can't see the bank, so that check is theirs.
//
// Cash: build the tendered amount on the keypad or tap a
// quick-cash / Exact button; change due is shown live. Confirm is gated until
// tendered ≥ total. The server (payOrder) recomputes the change and rejects a
// short tender — this screen is just input.

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState, useTransition } from "react";

import { attempt } from "@/lib/connectivity";
import { formatCents } from "@/lib/money";
import type { PaymentMethod } from "@/lib/order";

import { payOrder } from "../../actions";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"];
const MAX_TENDERED = 9_999_999; // RM 99,999.99 ceiling on keypad entry

export function PaymentScreen({
  orderId,
  totalCents,
}: {
  orderId: string;
  totalCents: number;
}) {
  const router = useRouter();
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [tendered, setTendered] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [paying, startPaying] = useTransition();

  const enough = tendered >= totalCents;
  const ready = method === "duitnow" || enough;
  const change = enough ? tendered - totalCents : null;

  const press = (k: string) => {
    setError(null);
    setTendered((t) => {
      let next = t;
      if (k === "⌫") next = Math.floor(t / 10);
      else if (k === "00") next = t * 100;
      else next = t * 10 + Number(k);
      return Math.min(next, MAX_TENDERED);
    });
  };

  const quick = (cents: number) => {
    setError(null);
    setTendered(cents);
  };

  const pick = (m: PaymentMethod) => {
    setError(null);
    setMethod(m);
  };

  const confirm = () => {
    if (!ready || paying) return;
    setError(null);
    startPaying(async () => {
      const res = await attempt(() =>
        payOrder(
          method === "duitnow"
            ? { orderId, method }
            : { orderId, method, tenderedCents: tendered },
        ),
      );
      if (!res) {
        setError("No internet. Stay here and tap Confirm payment again when it's back.");
      } else if (res.ok) {
        router.push(`/order/${orderId}`);
      } else {
        setError(res.error);
      }
    });
  };

  return (
    <main className="flow">
      <div className="flowcard">
        <h2>Payment</h2>
        <div className="sub">
          {method === "cash"
            ? "Enter amount tendered"
            : "Check the money has arrived, then confirm"}
        </div>

        <div className="pay-method">
          <div className="dine-toggle" role="group" aria-label="Payment method">
            <button
              className={method === "cash" ? "on" : ""}
              aria-pressed={method === "cash"}
              onClick={() => pick("cash")}
              disabled={paying}
            >
              Cash
            </button>
            <button
              className={method === "duitnow" ? "on" : ""}
              aria-pressed={method === "duitnow"}
              onClick={() => pick("duitnow")}
              disabled={paying}
            >
              DuitNow QR
            </button>
          </div>
        </div>

        {method === "duitnow" ? (
          <div className="due total" style={{ textAlign: "center" }}>
            <div className="lab">Total due</div>
            <div className="val">{formatCents(totalCents)}</div>
          </div>
        ) : (
          <div className="paygrid">
            <div className="pay-left">
              <div className="due total">
                <div className="lab">Total due</div>
                <div className="val">{formatCents(totalCents)}</div>
              </div>
              <div className="due">
                <div className="lab">Tendered</div>
                <div className="val" style={{ color: "var(--ink)" }}>
                  {formatCents(tendered)}
                </div>
              </div>
              <div className="due change">
                <div className="lab">Change due</div>
                <div className="val">
                  {change === null ? "—" : formatCents(change)}
                </div>
              </div>
              <div className="quick">
                <button onClick={() => quick(totalCents)}>Exact</button>
                <button onClick={() => quick(1000)}>RM 10</button>
                <button onClick={() => quick(2000)}>RM 20</button>
                <button onClick={() => quick(5000)}>RM 50</button>
              </div>
            </div>

            <div className="keypad">
              {KEYS.map((k) => (
                <button key={k} onClick={() => press(k)} aria-label={k === "⌫" ? "Delete" : k}>
                  {k}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p className="stub-note" style={{ color: "var(--brick)" }} role="alert">
            {error}
          </p>
        )}

        <div className="flow-actions">
          <Link href={`/order/${orderId}`} className="btn ghost">
            ← Back
          </Link>
          <button
            className="btn primary"
            disabled={!ready || paying}
            onClick={confirm}
          >
            {paying ? "Confirming…" : "Confirm payment"}
          </button>
        </div>
      </div>
    </main>
  );
}
