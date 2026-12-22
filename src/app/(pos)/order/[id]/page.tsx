import { notFound } from "next/navigation";

import type { OrderItem } from "@/db/schema";
import { getCurrentShop, getOrderById } from "@/lib/dal";
import { formatCents } from "@/lib/money";
import { formatFulfilment } from "@/lib/order";
import type { CustomerReceiptData, ReceiptData } from "@/lib/receipt";

import { DeleteOrder } from "./delete-order";
import { OrderActions } from "./order-actions";

// The order's lines, itemized with variation + note + line total. Shared so a
// PAID order can be reviewed (checking back a past order), not just an unpaid one.
function OrderLines({ items }: { items: OrderItem[] }) {
  return (
    <>
      {items.map((line) => {
        const vr = line.optionsSnapshot.map((o) => o.name).join(" · ");
        return (
          <div className="sumrow" key={line.id}>
            <span>
              {line.quantity}× {line.itemName}
              {vr && <span className="sub-vr"> · {vr}</span>}
              {line.note && <span className="sub-vr"> · “{line.note}”</span>}
            </span>
            <span className="a">
              {formatCents(line.unitPriceCents * line.quantity)}
            </span>
          </div>
        );
      })}
    </>
  );
}

// Receipt date/time in the stall's local timezone.
const receiptDateFmt = new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur",
  weekday: "short",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

// Order detail — the Placed (unpaid) state or the Paid state, chosen by status.
// Next 16: `params` is a Promise. Print + payment/new-order actions live in the
// client OrderActions; this Server Component assembles the receipt payload.
export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Another shop's order id is not found here — the DAL scopes by session shop.
  const [order, shop] = await Promise.all([getOrderById(id), getCurrentShop()]);
  if (!order) notFound();

  const paid = order.status === "paid";
  const duitnow = paid && order.paymentMethod === "duitnow";

  // The printed barista ticket — no prices, no payment (requirement change #1/#3).
  const receipt: ReceiptData = {
    dailyNumber: order.dailyNumber,
    refLabel: order.refLabel,
    fulfilment: formatFulfilment(order.tableLabel),
    dateStr: receiptDateFmt.format(order.createdAt),
    lines: order.items.map((l) => ({
      quantity: l.quantity,
      itemName: l.itemName,
      options: l.optionsSnapshot.map((o) => o.name),
      note: l.note,
      station: l.station,
    })),
  };

  // The optional priced copy: a bill stamped UNPAID before payment, the
  // customer copy showing how it was paid after it.
  const customerReceipt: CustomerReceiptData = {
    shopName: shop.name,
    dailyNumber: order.dailyNumber,
    refLabel: order.refLabel,
    fulfilment: formatFulfilment(order.tableLabel),
    dateStr: receiptDateFmt.format(order.createdAt),
    lines: order.items.map((l) => ({
      quantity: l.quantity,
      itemName: l.itemName,
      options: l.optionsSnapshot.map((o) => o.name),
      unitPriceCents: l.unitPriceCents,
    })),
    totalCents: order.totalCents,
    payment: !paid
      ? null
      : duitnow
        ? { method: "duitnow" }
        : {
            method: "cash",
            tenderedCents: order.cashTenderedCents ?? 0,
            changeCents: order.changeCents ?? 0,
          },
  };

  return (
    <main className="flow">
      <div className="flowcard">
        <div className="mark ok" aria-hidden>
          ✓
        </div>
        <h2>{paid ? "Order confirmed" : "Order Placed"}</h2>
        <div className="ordernum">
          Order #{order.dailyNumber}
          <span className="rec">ref #{order.refLabel}</span>
        </div>
        <div className="sub">
          {formatFulfilment(order.tableLabel)} ·{" "}
          {!paid
            ? "Saved · not yet paid"
            : duitnow
              ? "Paid by DuitNow · print the ticket"
              : "Paid · print the ticket"}
        </div>

        {paid && !duitnow && (
          <>
            <div
              className="due change"
              style={{ margin: "0 auto 4px", maxWidth: 280, textAlign: "center" }}
            >
              <div className="lab">Change due</div>
              <div className="val">{formatCents(order.changeCents ?? 0)}</div>
            </div>
            <div className="sub">
              {formatCents(order.cashTenderedCents ?? 0)} tendered ·{" "}
              {formatCents(order.totalCents)} total
            </div>
          </>
        )}

        {/* the order's lines — always shown, so any order can be reviewed */}
        <div className="orderlines">
          {paid && <div className="ol-lbl">Items</div>}
          <OrderLines items={order.items} />
        </div>
        <div className="sum-total">
          <span className="lbl">Total</span>
          <span className="amt">{formatCents(order.totalCents)}</span>
        </div>

        <OrderActions
          receipt={receipt}
          customerReceipt={customerReceipt}
          orderId={id}
          paid={paid}
        />
        <DeleteOrder
          orderId={id}
          dailyNumber={order.dailyNumber}
          totalCents={order.totalCents}
          paid={paid}
          duitnow={duitnow}
        />
      </div>
    </main>
  );
}
