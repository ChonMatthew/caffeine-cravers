"use client";

// The interactive till: category tabs + item grid on the left, the order ticket
// on the right. Tapping any item opens the add/variations pop-up (options +
// note + quantity, for EVERY item). The cart lives in useCart (pure reducer +
// localStorage + idempotency key); Place Order re-prices server-side.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";

import { attempt } from "@/lib/connectivity";
import { formatCents } from "@/lib/money";
import type { CartState, SelectedOption } from "@/lib/order";
import { useCart } from "@/lib/use-cart";

import { editOrder, placeOrder } from "./actions";

export type MenuOption = { id: string; name: string; priceDeltaCents: number };
export type MenuGroup = {
  id: string;
  name: string;
  required: boolean;
  options: MenuOption[];
};
export type MenuItem = {
  id: string;
  name: string;
  priceCents: number;
  category: string | null;
  groups: MenuGroup[];
};

const CAT_VARS = ["--cat-coffee", "--cat-cold", "--cat-pastry", "--cat-other"];
const UNCATEGORISED = "Other";
const NO_INTERNET = "No internet. The order is kept";

/** "+2.00" / "+0.00" — the compact option-delta label on chips. */
function delta(cents: number): string {
  const sign = cents < 0 ? "-" : "+";
  return `${sign}${(Math.abs(cents) / 100).toFixed(2)}`;
}

function catOf(item: MenuItem): string {
  return item.category ?? UNCATEGORISED;
}

/** In edit mode the terminal drives an existing unpaid order instead of a new one. */
export type EditingOrder = {
  orderId: string;
  dailyNumber: number;
  initial: CartState;
};

export function OrderTerminal({
  menu,
  shopId,
  editing,
}: {
  menu: MenuItem[];
  shopId: string;
  editing?: EditingOrder;
}) {
  const cart = useCart(
    editing ? { initial: editing.initial, persist: false } : { shopId },
  );
  const router = useRouter();
  const [activeCat, setActiveCat] = useState("All");
  const [modalItem, setModalItem] = useState<MenuItem | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [placing, startPlacing] = useTransition();

  // Categories derived dynamically from the menu — never hardcoded.
  const categories = useMemo(() => {
    const seen: string[] = [];
    for (const it of menu) {
      const c = catOf(it);
      if (!seen.includes(c)) seen.push(c);
    }
    return seen;
  }, [menu]);

  const catColor = useMemo(() => {
    const m = new Map<string, string>();
    categories.forEach((c, i) => m.set(c, CAT_VARS[i % CAT_VARS.length]));
    return m;
  }, [categories]);

  const visible = useMemo(
    () => menu.filter((it) => activeCat === "All" || catOf(it) === activeCat),
    [menu, activeCat],
  );

  const handlePlace = useCallback(() => {
    if (!cart.lines.length || placing) return;
    const lines = cart.lines.map((l) => ({
      itemId: l.itemId,
      optionIds: l.options.map((o) => o.optionId),
      note: l.note,
      quantity: l.quantity,
    }));
    setPlaceError(null);
    startPlacing(async () => {
      if (editing) {
        // Editing an existing unpaid order: replace its lines in place. Keyed by
        // orderId, so no idempotency key; the cart is ephemeral (nothing to reset).
        const res = await attempt(() =>
          editOrder({
            orderId: editing.orderId,
            tableLabel: cart.tableLabel,
            lines,
          }),
        );
        if (!res) {
          setPlaceError(NO_INTERNET);
        } else if (res.ok) {
          router.push(`/order/${editing.orderId}`);
          router.refresh();
        } else {
          setPlaceError(res.error);
        }
        return;
      }

      const res = await attempt(() =>
        placeOrder({
          idempotencyKey: cart.getIdempotencyKey(),
          tableLabel: cart.tableLabel,
          lines,
        }),
      );
      if (!res) {
        setPlaceError(NO_INTERNET);
      } else if (res.ok) {
        cart.resetAfterPlace();
        router.push(`/order/${res.orderId}`);
      } else {
        // Keep the cart so the operator can retry — the idempotency key makes
        // that safe (a duplicate submit won't create a second order).
        setPlaceError(res.error);
      }
    });
  }, [cart, editing, placing, router]);

  return (
    <div className="order">
      {/* ---------- menu (left) ---------- */}
      <section className="menu">
        <div className="tabs" role="tablist">
          {["All", ...categories].map((c) => (
            <button
              key={c}
              className="tab"
              role="tab"
              aria-current={c === activeCat}
              onClick={() => setActiveCat(c)}
            >
              {c !== "All" && (
                <span
                  className="cdot"
                  style={{ background: `var(${catColor.get(c)})` }}
                  aria-hidden
                />
              )}
              {c}
            </button>
          ))}
        </div>

        <div className="menu-grid">
          {visible.map((item) => (
            <button
              key={item.id}
              className="tile"
              onClick={() => setModalItem(item)}
            >
              <span
                className="cdot"
                style={{ background: `var(${catColor.get(catOf(item))})` }}
                aria-hidden
              />
              <div className="t-name">{item.name}</div>
              <div className="t-foot">
                <span className="t-price">{formatCents(item.priceCents)}</span>
                {item.groups.length > 0 && (
                  <span className="t-opt">Options ▸</span>
                )}
              </div>
            </button>
          ))}
          {visible.length === 0 && (
            <p className="empty">No items in this category.</p>
          )}
        </div>
      </section>

      {/* ---------- ticket (right) ---------- */}
      <aside className="ticket">
        <div className="t-head">
          <h2>{editing ? "Edit order" : "Order"}</h2>
          <span className="tno">{editing ? `#${editing.dailyNumber}` : "New"}</span>
          <button
            className="clear"
            disabled={!cart.lines.length}
            onClick={() => setConfirmClear(true)}
          >
            Clear order
          </button>
        </div>

        <div className="dine">
          <div className="dine-toggle" role="group" aria-label="Fulfilment">
            <button
              className={cart.tableLabel === null ? "on" : ""}
              onClick={() => cart.setTable(null)}
            >
              Takeaway
            </button>
            <button
              className={cart.tableLabel !== null ? "on" : ""}
              onClick={() => cart.setTable(cart.tableLabel ?? "")}
            >
              Dine-in
            </button>
          </div>
          {cart.tableLabel !== null && (
            <input
              className="dine-table"
              placeholder="Table no."
              value={cart.tableLabel}
              maxLength={12}
              aria-label="Table number"
              onChange={(e) => cart.setTable(e.target.value)}
            />
          )}
        </div>

        <div className="lines">
          {cart.lines.length === 0 ? (
            <div className="empty">
              No items yet.
              <br />
              Tap a product to start the ticket.
            </div>
          ) : (
            cart.lines.map((l) => {
              const vr = l.options.map((o) => o.name).join(" · ");
              return (
                <div className="line" key={l.key}>
                  <div className="line-top">
                    <div className="info">
                      <div className="nm">{l.itemName}</div>
                      {vr && <div className="vr">{vr}</div>}
                      {l.note && <div className="note">“{l.note}”</div>}
                    </div>
                    <button
                      className="rm"
                      aria-label={`Remove ${l.itemName}`}
                      onClick={() => cart.remove(l.key)}
                    >
                      ×
                    </button>
                  </div>
                  <div className="line-bottom">
                    <div className="step">
                      <button aria-label="One less" onClick={() => cart.dec(l.key)}>
                        −
                      </button>
                      <span className="n">{l.quantity}</span>
                      <button aria-label="One more" onClick={() => cart.inc(l.key)}>
                        +
                      </button>
                    </div>
                    <div className="lt">
                      {formatCents(l.unitPriceCents * l.quantity)}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="totals">
          <div className="totrow">
            <span>Subtotal</span>
            <span className="amt">{formatCents(cart.total)}</span>
          </div>
          <div className="totrow grand">
            <span className="lbl">Total</span>
            <span className="amt">{formatCents(cart.total)}</span>
          </div>
        </div>

        {placeError && (
          <p
            className="stub-note"
            style={{ color: "var(--brick)", margin: "0 18px 8px" }}
            role="alert"
          >
            {placeError} — tap {editing ? "Save changes" : "Place Order"} to retry.
          </p>
        )}

        {editing && (
          <Link
            href={`/order/${editing.orderId}`}
            className="btn link"
            style={{ margin: "0 18px 4px", textAlign: "center" }}
          >
            ← Cancel edit
          </Link>
        )}

        <button
          className="place"
          disabled={!cart.lines.length || placing}
          onClick={handlePlace}
        >
          {placing
            ? editing
              ? "Saving…"
              : "Placing…"
            : editing
              ? "Save changes"
              : "Place Order"}{" "}
          <span aria-hidden>→</span>
        </button>
      </aside>

      {/* ---------- add / variations modal ---------- */}
      {modalItem && (
        <AddModal
          item={modalItem}
          onClose={() => setModalItem(null)}
          onAdd={(payload) => {
            cart.add(payload);
            setModalItem(null);
          }}
        />
      )}

      {/* ---------- clear-order guardrail ---------- */}
      {confirmClear && (
        <div
          className="scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmClear(false);
          }}
        >
          <div className="confirm" role="dialog" aria-modal="true">
            <h3>Clear order?</h3>
            <p>
              This removes all {cart.count} item{cart.count === 1 ? "" : "s"} from
              the current ticket.
            </p>
            <div className="row">
              <button className="cancel" onClick={() => setConfirmClear(false)}>
                Keep order
              </button>
              <button
                className="danger"
                onClick={() => {
                  cart.clear();
                  setConfirmClear(false);
                }}
              >
                Clear all
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The universal add pop-up: variation groups (single-select), an optional note,
// and a quantity stepper — shown for every item, even those with no variations.
// ---------------------------------------------------------------------------
function AddModal({
  item,
  onClose,
  onAdd,
}: {
  item: MenuItem;
  onClose: () => void;
  onAdd: (payload: {
    itemId: string;
    itemName: string;
    baseCents: number;
    options: SelectedOption[];
    note: string;
    quantity: number;
  }) => void;
}) {
  // Default-select the first option of each REQUIRED group (single-select
  // chips) — a required group must always resolve to exactly one option. An
  // optional group starts with nothing picked, since it's allowed to stay
  // that way (tapping its chip below toggles it on/off).
  const [selected, setSelected] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const g of item.groups) {
      if (g.required && g.options[0]) init[g.id] = g.options[0].id;
    }
    return init;
  });
  const [note, setNote] = useState("");
  const [qty, setQty] = useState(1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const chosenOptions: SelectedOption[] = item.groups.flatMap((g) => {
    const optId = selected[g.id];
    const opt = g.options.find((o) => o.id === optId);
    return opt
      ? [
          {
            groupId: g.id,
            optionId: opt.id,
            name: opt.name,
            priceDeltaCents: opt.priceDeltaCents,
          },
        ]
      : [];
  });

  const unit =
    item.priceCents +
    chosenOptions.reduce((s, o) => s + o.priceDeltaCents, 0);
  const lineTotal = Math.max(0, unit) * qty;

  return (
    <div
      className="scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={item.name}>
        <div className="m-head">
          <h3>{item.name}</h3>
          <span className="m-base">
            {item.groups.length ? `base ${formatCents(item.priceCents)}` : formatCents(item.priceCents)}
          </span>
        </div>

        <div className="m-body">
          {item.groups.map((g) => (
            <div className="grp" key={g.id}>
              <div className="g-lbl">
                {g.name}
                {g.required && <span className="req">REQUIRED</span>}
              </div>
              <div className="chips">
                {g.options.map((o) => (
                  <button
                    key={o.id}
                    className="chip"
                    aria-pressed={selected[g.id] === o.id}
                    onClick={() =>
                      setSelected((s) => {
                        // Optional group, already-selected chip: tap again to
                        // clear it. A required group always keeps one chosen.
                        if (!g.required && s[g.id] === o.id) {
                          const next = { ...s };
                          delete next[g.id];
                          return next;
                        }
                        return { ...s, [g.id]: o.id };
                      })
                    }
                  >
                    {o.name}
                    <span className="dp">{delta(o.priceDeltaCents)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}

          <div className="grp">
            <div className="g-lbl">
              Note <span style={{ color: "var(--ink-faint)" }}>optional</span>
            </div>
            <input
              className="note-in"
              maxLength={80}
              placeholder="e.g. no sugar, extra hot, oat milk"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div className="grp">
            <div className="g-lbl">Quantity</div>
            <div className="qtyrow">
              <div className="step big">
                <button
                  aria-label="One less"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                >
                  −
                </button>
                <span className="n">{qty}</span>
                <button aria-label="One more" onClick={() => setQty((q) => q + 1)}>
                  +
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="m-foot">
          <button className="m-cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            className="m-add"
            onClick={() =>
              onAdd({
                itemId: item.id,
                itemName: item.name,
                baseCents: item.priceCents,
                options: chosenOptions,
                note,
                quantity: qty,
              })
            }
          >
            Add to order <span className="mp">{formatCents(lineTotal)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
