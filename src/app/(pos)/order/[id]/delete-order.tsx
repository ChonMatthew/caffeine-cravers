"use client";

// Delete an order, paid or unpaid, behind the same confirm dialog as "Clear
// order". Lives on the order screen rather than as a button on each list row,
// so a stray tap while scrolling can't start a delete, and the operator is
// looking at the order's lines when they decide.

import { useState, useTransition } from "react";

import { attempt } from "@/lib/connectivity";
import { formatCents } from "@/lib/money";

import { deleteOrder } from "../actions";

export function DeleteOrder({
  orderId,
  dailyNumber,
  totalCents,
  paid,
  duitnow,
}: {
  orderId: string;
  dailyNumber: number;
  totalCents: number;
  paid: boolean;
  duitnow: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, startDeleting] = useTransition();

  const confirmDelete = () => {
    if (deleting) return;
    setError(null);
    startDeleting(async () => {
      // On success the action redirects, so a result only ever means failure.
      const res = await attempt(() => deleteOrder(orderId));
      setError(res ? res.error : "No internet. Try again when it's back.");
    });
  };

  const close = () => {
    if (deleting) return;
    setConfirming(false);
    setError(null);
  };

  return (
    <>
      <div className="flow-secondary">
        <button
          type="button"
          className="mini danger"
          onClick={() => setConfirming(true)}
        >
          Delete order
        </button>
      </div>

      {confirming && (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div
            className="confirm"
            role="dialog"
            aria-modal="true"
            aria-label="Delete order"
          >
            <h3>Delete order #{dailyNumber}?</h3>
            <p>
              {paid
                ? `This order is paid. Deleting it takes ${formatCents(totalCents)} off the sales report${duitnow ? "" : " and the expected cash in the drawer"}.`
                : `This order (${formatCents(totalCents)}) has not been paid. It will be removed from the list.`}
            </p>
            {error && (
              <p style={{ color: "var(--brick)" }} role="alert">
                {error}
              </p>
            )}
            <div className="row">
              <button className="cancel" onClick={close} disabled={deleting}>
                Keep order
              </button>
              <button
                className="danger"
                onClick={confirmDelete}
                disabled={deleting}
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
