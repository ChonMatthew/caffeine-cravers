"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  createOrder,
  getActiveItemsWithOptions,
  getOrderById,
  markOrderPaid,
  replaceOrderLines,
  requireSession,
  softDeleteOrder,
} from "@/lib/dal";
import {
  buildOrderLine,
  computeChangeCents,
  type OrderLineDraft,
  type OrderLineInput,
} from "@/lib/order";

export type PlaceOrderResult =
  | { ok: true; orderId: string }
  | { ok: false; error: string };

/**
 * Persist the current ticket as an `unpaid` order.
 *
 * The client sends only ids + quantities + notes. Every line is RE-PRICED here
 * from the catalog (buildOrderLine) and the total is summed server-side — a
 * tampered client price never reaches the DB. The idempotency key makes a retry
 * safe: it returns the existing order instead of creating a second one. If the
 * first reply was lost and the ticket was changed before the retry, that order is
 * brought up to date, so nothing added since is silently dropped.
 */
export async function placeOrder(input: {
  idempotencyKey: string;
  tableLabel: string | null;
  lines: OrderLineInput[];
}): Promise<PlaceOrderResult> {
  await requireSession();

  if (!input.idempotencyKey) return { ok: false, error: "Missing order key." };
  if (!input.lines?.length) return { ok: false, error: "The ticket is empty." };

  // null = Takeaway; a string (possibly "") = Dine-in, trimmed.
  const tableLabel =
    input.tableLabel === null ? null : input.tableLabel.trim();

  try {
    const catalog = await getActiveItemsWithOptions();
    const byId = new Map(catalog.map((i) => [i.id, i]));

    const drafts: OrderLineDraft[] = [];
    for (const line of input.lines) {
      const item = byId.get(line.itemId);
      if (!item) {
        return { ok: false, error: "An item on the ticket is no longer available." };
      }
      drafts.push(buildOrderLine(item, line));
    }

    const totalCents = drafts.reduce(
      (sum, d) => sum + d.unitPriceCents * d.quantity,
      0,
    );

    const { id, created } = await createOrder({
      idempotencyKey: input.idempotencyKey,
      totalCents,
      tableLabel,
      lines: drafts,
    });
    if (!created) await replaceOrderLines(id, { totalCents, tableLabel, lines: drafts });
    return { ok: true, orderId: id };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not place the order.",
    };
  }
}

/**
 * Replace the lines of an existing UNPAID order (edit-before-payment). Same
 * anti-tamper boundary as placeOrder: the client sends only ids + quantities +
 * notes and every line is RE-PRICED here from the catalog. Refuses once the
 * order is paid. (If a pay-later ticket was already printed, the operator
 * reprints it after the edit.) No idempotency key — this is keyed by orderId, and
 * replaceOrderLines is itself guarded by `status = unpaid`.
 */
export async function editOrder(input: {
  orderId: string;
  tableLabel: string | null;
  lines: OrderLineInput[];
}): Promise<PlaceOrderResult> {
  await requireSession();

  if (!input.lines?.length) return { ok: false, error: "The ticket is empty." };

  const tableLabel =
    input.tableLabel === null ? null : input.tableLabel.trim();

  try {
    const order = await getOrderById(input.orderId);
    if (!order) return { ok: false, error: "Order not found." };
    if (order.status === "paid") {
      return { ok: false, error: "This order is paid and can no longer be edited." };
    }

    const catalog = await getActiveItemsWithOptions();
    const byId = new Map(catalog.map((i) => [i.id, i]));

    const drafts: OrderLineDraft[] = [];
    for (const line of input.lines) {
      const item = byId.get(line.itemId);
      if (!item) {
        return { ok: false, error: "An item on the ticket is no longer available." };
      }
      drafts.push(buildOrderLine(item, line));
    }

    const totalCents = drafts.reduce(
      (sum, d) => sum + d.unitPriceCents * d.quantity,
      0,
    );

    const saved = await replaceOrderLines(input.orderId, {
      totalCents,
      tableLabel,
      lines: drafts,
    });
    if (!saved) {
      return { ok: false, error: "This order is paid and can no longer be edited." };
    }
    // The order detail + recent list cache the old lines/total — refresh.
    revalidatePath(`/order/${input.orderId}`);
    revalidatePath("/recent");
    return { ok: true, orderId: input.orderId };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not save the order.",
    };
  }
}

export type PayOrderResult = { ok: true } | { ok: false; error: string };

/**
 * Take an unpaid order to paid. For cash the client sends only the amount
 * tendered; the change is recomputed here from the order's stored total and the
 * tender is rejected if it's short. DuitNow is always the exact total, so there
 * is nothing to send — the operator has checked the money arrived. Idempotent: paying an already-paid order is
 * a no-op success (a double-tap can't double-charge).
 */
export async function payOrder(
  input: { orderId: string } & (
    | { method: "cash"; tenderedCents: number }
    | { method: "duitnow" }
  ),
): Promise<PayOrderResult> {
  await requireSession();

  const order = await getOrderById(input.orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (order.status === "paid") return { ok: true }; // already settled

  try {
    const paid = await markOrderPaid(
      order.id,
      input.method === "duitnow"
        ? { method: "duitnow", tenderedCents: null, changeCents: null }
        : {
            method: "cash",
            tenderedCents: input.tenderedCents,
            changeCents: computeChangeCents(order.totalCents, input.tenderedCents),
          },
    );
    if (!paid) return { ok: false, error: "Order was already paid." };
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Payment failed.",
    };
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
// 'YYYY-MM-DD' in the stall's local day — the reports page's ?day= format.
const localDayKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kuala_Lumpur",
});

/**
 * Delete an order, paid or unpaid, then go back to the list it came from:
 * Recent for the last 24 hours, otherwise that day's report. Only returns on
 * failure — redirecting from here (not the client) means the now-missing order
 * page never re-renders as a 404 on the way out.
 */
export async function deleteOrder(orderId: string): Promise<{ error: string }> {
  await requireSession();

  let deleted: { createdAt: Date } | null;
  try {
    deleted = await softDeleteOrder(orderId);
  } catch (err) {
    console.error("deleteOrder failed", err);
    return { error: "Could not delete the order. Try again." };
  }
  if (!deleted) return { error: "This order was already deleted." };

  // Home, Recent and Report all show totals this order was part of.
  revalidatePath("/", "layout");
  const recent = Date.now() - deleted.createdAt.getTime() < DAY_MS;
  redirect(
    recent ? "/recent" : `/reports?day=${localDayKey.format(deleted.createdAt)}`,
  );
}
