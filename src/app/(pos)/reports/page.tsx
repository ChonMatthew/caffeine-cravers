import Link from "next/link";

import {
  getCurrentShop,
  getDailySales,
  getHourlyBreakdown,
  getItemBreakdown,
  getOrdersForDay,
  getReportSummary,
  type DailySalesRow,
  type DayOrderRow,
  type HourlyRow,
} from "@/lib/dal";
import { formatCents } from "@/lib/money";
import { formatFulfilment } from "@/lib/order";

// Reports (Phase 6, redesigned): PAID orders only, bucketed by the stall's LOCAL
// day in the DAL. The left rail lists each day (with a trend bar) plus an
// all-time entry; picking one (?day=YYYY-MM-DD or ?day=all) renders the same
// dashboard — headline figures, the hourly "Trading Day" chart, cash-drawer
// vs DuitNow split, fulfilment split, and the item breakdown. Next 16:
// `searchParams` is a Promise. Server Component — reads the DAL directly.

// A 'YYYY-MM-DD' local-date string → "Mon 04 Aug". Formatted in UTC so the plain
// date parts render as-is (the string is already the stall-local day).
const dayLabelFmt = new Intl.DateTimeFormat("en-MY", {
  timeZone: "UTC",
  weekday: "short",
  day: "2-digit",
  month: "short",
});

// Time-of-day for the per-day order log, in the stall's local timezone. All-time
// rows also need the date (they span many days), so keep a second formatter.
const timeFmt = new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const dateTimeFmt = new Intl.DateTimeFormat("en-MY", {
  timeZone: "Asia/Kuala_Lumpur",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// 'YYYY-MM-DD' in the stall's local day — to find "this week" from today.
const localDayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kuala_Lumpur",
});
// Short "28 Jul" for week-range labels (UTC: the input is already a local date).
const dmFmt = new Intl.DateTimeFormat("en-MY", {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
});

function dayLabel(day: string): string {
  return dayLabelFmt.format(new Date(`${day}T00:00:00Z`));
}

/** Monday (as 'YYYY-MM-DD') of the week containing a local date string. */
function weekStartOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const deltaToMonday = (d.getUTCDay() + 6) % 7; // Sun=0 → 6 days after Monday
  d.setUTCDate(d.getUTCDate() - deltaToMonday);
  return d.toISOString().slice(0, 10);
}

/** "28 Jul – 03 Aug" for the Mon–Sun week starting at `weekStart`. */
function weekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return `${dmFmt.format(start)} – ${dmFmt.format(end)}`;
}

type ReportWeek = {
  start: string;
  label: string;
  days: DailySalesRow[];
  revenueCents: number;
};

/** Bucket the (newest-first) day rows into weeks, newest week first. */
function groupByWeek(days: DailySalesRow[]): ReportWeek[] {
  const weeks: ReportWeek[] = [];
  const byStart = new Map<string, ReportWeek>();
  for (const d of days) {
    const start = weekStartOf(d.day);
    let w = byStart.get(start);
    if (!w) {
      w = { start, label: weekLabel(start), days: [], revenueCents: 0 };
      byStart.set(start, w);
      weeks.push(w);
    }
    w.days.push(d);
    w.revenueCents += d.revenueCents;
  }
  return weeks;
}

/** "Large · Iced" — the chosen variation names for a breakdown row. */
function variationLabel(options: { name: string }[]): string {
  return options.map((o) => o.name).join(" · ");
}

/** 0–23 → "7a" / "12p" / "5p" — a compact hour tick for the trading chart. */
function hourLabel(hour: number): string {
  const period = hour < 12 ? "a" : "p";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}${period}`;
}

/**
 * Fill the gaps: DAL returns only hours that had sales, so pad from the first
 * to the last selling hour with zero-revenue buckets. Keeps the chart's x-axis
 * continuous (an empty 2pm reads as a real lull, not a missing bar).
 */
function denseHours(rows: HourlyRow[]): HourlyRow[] {
  if (rows.length === 0) return [];
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  const first = rows[0].hour;
  const last = rows[rows.length - 1].hour;
  const out: HourlyRow[] = [];
  for (let h = first; h <= last; h++) {
    out.push(byHour.get(h) ?? { hour: h, orders: 0, revenueCents: 0 });
  }
  return out;
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string }>;
}) {
  const { day } = await searchParams;
  const [days, shop] = await Promise.all([getDailySales(), getCurrentShop()]);

  // Selection: 'all' → all-time (null day filter); a valid, present ISO day →
  // that day; otherwise the most recent day with sales.
  const isAll = day === "all";
  const requested = !isAll && day && ISO_DAY.test(day) ? day : null;
  const selectedDay = isAll
    ? null
    : ((requested && days.some((d) => d.day === requested) ? requested : null) ??
      days[0]?.day ??
      null);
  // What the rail highlights: the day string, or the literal "all".
  const selectedKey = isAll ? "all" : selectedDay;

  // The per-day order log is skipped for All-time — a full history of every
  // order is too much there; the aggregate views carry that scope instead.
  const [summary, hourly, breakdown, dayOrders] = await Promise.all([
    getReportSummary(selectedDay),
    getHourlyBreakdown(selectedDay),
    getItemBreakdown(selectedDay),
    isAll ? Promise.resolve([] as DayOrderRow[]) : getOrdersForDay(selectedDay),
  ]);

  const grandCents = days.reduce((sum, d) => sum + d.revenueCents, 0);
  const grandOrders = days.reduce((sum, d) => sum + d.paidOrders, 0);
  const maxDayRev = Math.max(1, ...days.map((d) => d.revenueCents));

  // Group the day rail into weeks so it stays scannable as days accumulate. A
  // week opens by default if it's the newest, the current calendar week, or the
  // one holding the selected day.
  const weeks = groupByWeek(days);
  const currentWeekStart = weekStartOf(localDayKeyFmt.format(new Date()));
  const selectedWeek = selectedDay ? weekStartOf(selectedDay) : null;

  const avgCents = summary.paidOrders
    ? Math.round(summary.revenueCents / summary.paidOrders)
    : 0;

  const bars = denseHours(hourly);
  const maxHourRev = Math.max(1, ...bars.map((b) => b.revenueCents));
  const fulfilTotal = summary.dineInCount + summary.takeawayCount;
  const dineInPct = fulfilTotal
    ? Math.round((summary.dineInCount / fulfilTotal) * 100)
    : 0;
  const topQty = Math.max(1, ...breakdown.map((r) => r.quantity));

  const title = isAll ? "All-time" : selectedDay ? dayLabel(selectedDay) : "—";

  return (
    <main className="report">
      <div className="cat-head">
        <h1>Reports · {shop.name}</h1>
        <span className="count">
          {days.length} day{days.length === 1 ? "" : "s"} ·{" "}
          {formatCents(grandCents)} paid
        </span>
      </div>
      <p className="cat-sub">
        Paid sales only, by day (Asia/Kuala_Lumpur). Pick a day, or All-time, for
        its full breakdown.
      </p>

      {days.length === 0 ? (
        <p className="novar">No paid sales yet.</p>
      ) : (
        <div className="rep-grid">
          {/* ---------- day rail, grouped by collapsible week ---------- */}
          <div className="rep-days">
            {weeks.map((w, i) => {
              const open =
                i === 0 ||
                w.start === currentWeekStart ||
                w.start === selectedWeek;
              const isCurrent = w.start === currentWeekStart;
              return (
                <details key={w.start} className="rep-week" open={open}>
                  <summary className="rep-week-sum">
                    <span className="rw-label">
                      {isCurrent ? "This week" : w.label}
                    </span>
                    <span className="rw-meta mono">
                      {formatCents(w.revenueCents)}
                    </span>
                  </summary>
                  <div className="rep-week-days">
                    {w.days.map((d) => {
                      const pct = Math.round((d.revenueCents / maxDayRev) * 100);
                      return (
                        <Link
                          key={d.day}
                          href={`/reports?day=${d.day}`}
                          className={`rep-day${d.day === selectedKey ? " on" : ""}`}
                          aria-current={d.day === selectedKey}
                        >
                          <span className="rd-date">{dayLabel(d.day)}</span>
                          <span className="rd-count">
                            {d.paidOrders} order{d.paidOrders === 1 ? "" : "s"}
                          </span>
                          <span className="rd-rev mono">
                            {formatCents(d.revenueCents)}
                          </span>
                          <span className="rd-bar" aria-hidden>
                            <i style={{ width: `${pct}%` }} />
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </details>
              );
            })}
            <Link
              href="/reports?day=all"
              className={`rep-day total${isAll ? " on" : ""}`}
              aria-current={isAll}
            >
              <span className="rd-date">All-time</span>
              <span className="rd-count">
                {grandOrders} order{grandOrders === 1 ? "" : "s"}
              </span>
              <span className="rd-rev mono">{formatCents(grandCents)}</span>
            </Link>
          </div>

          {/* ---------- selected view: the dashboard ---------- */}
          <div className="rep-detail">
            <div className="rep-dhead">
              <h2>{title}</h2>
              <div className="rep-dhead-right">
                <span className="rep-dsum">
                  {summary.paidOrders} paid · {formatCents(summary.revenueCents)}
                </span>
                <a
                  className="rep-export"
                  href={`/api/reports/export?day=${isAll ? "all" : selectedDay}`}
                  target="_blank"
                  rel="noopener"
                >
                  Export text ↗
                </a>
              </div>
            </div>

            {/* headline figures — kept as a quiet strip, not big stat cards */}
            <div className="rep-kpis">
              <div className="kpi">
                <span className="k-val mono">{formatCents(summary.revenueCents)}</span>
                <span className="k-lbl">Revenue</span>
              </div>
              <div className="kpi">
                <span className="k-val mono">{summary.paidOrders}</span>
                <span className="k-lbl">Orders</span>
              </div>
              <div className="kpi">
                <span className="k-val mono">{formatCents(avgCents)}</span>
                <span className="k-lbl">Avg ticket</span>
              </div>
              <div className="kpi">
                <span className="k-val mono">{summary.itemsSold}</span>
                <span className="k-lbl">Items sold</span>
              </div>
            </div>

            {/* the signature: hour-by-hour shape of the trading day */}
            <section className="rep-block">
              <div className="rep-bhead">
                <h3 className="rep-h3">The Trading Day</h3>
                <span className="rep-cap">
                  {isAll ? "by hour, across all days" : "revenue by hour"}
                </span>
              </div>
              {bars.length === 0 ? (
                <p className="novar">No sales in this period.</p>
              ) : (
                <div className="trade">
                  {bars.map((b) => {
                    const pct = Math.round((b.revenueCents / maxHourRev) * 100);
                    return (
                      <div
                        className="trade-col"
                        key={b.hour}
                        title={`${hourLabel(b.hour)} · ${b.orders} order${b.orders === 1 ? "" : "s"} · ${formatCents(b.revenueCents)}`}
                      >
                        <span className="trade-bar-wrap">
                          <i
                            className={b.revenueCents === 0 ? "trade-bar zero" : "trade-bar"}
                            style={{ height: `${pct}%` }}
                          />
                        </span>
                        <span className="trade-hr">{hourLabel(b.hour)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* cash reconciliation + fulfilment, side by side */}
            <div className="rep-two">
              <section className="rep-block">
                <h3 className="rep-h3">Payments</h3>
                <div className="cash-line big">
                  <span>Expected in drawer</span>
                  <span className="mono">{formatCents(summary.cashCents)}</span>
                </div>
                <div className="cash-line">
                  <span>Cash tendered</span>
                  <span className="mono">{formatCents(summary.tenderedCents)}</span>
                </div>
                <div className="cash-line">
                  <span>Change given</span>
                  <span className="mono">− {formatCents(summary.changeCents)}</span>
                </div>
                <div className="cash-line">
                  <span>DuitNow QR (in the bank)</span>
                  <span className="mono">{formatCents(summary.duitnowCents)}</span>
                </div>
              </section>

              <section className="rep-block">
                <h3 className="rep-h3">Fulfilment</h3>
                <div className="cash-line">
                  <span>Dine-in</span>
                  <span className="mono">{summary.dineInCount}</span>
                </div>
                <div className="cash-line">
                  <span>Takeaway</span>
                  <span className="mono">{summary.takeawayCount}</span>
                </div>
                <div className="ff-bar" aria-hidden>
                  <i className="ff-dine" style={{ width: `${dineInPct}%` }} />
                  <i className="ff-take" style={{ width: `${100 - dineInPct}%` }} />
                </div>
              </section>
            </div>

            {/* the per-day order log — every paid order, tap one to reprint.
                Omitted for All-time (a full history is too much there). */}
            {!isAll && (
            <section className="rep-block">
              <div className="rep-bhead">
                <h3 className="rep-h3">Orders</h3>
                <span className="rep-cap">
                  {dayOrders.length} order{dayOrders.length === 1 ? "" : "s"} · tap
                  to reprint or delete
                </span>
              </div>
              {dayOrders.length === 0 ? (
                <p className="novar">No paid orders for this period.</p>
              ) : (
                <div className="rep-orders">
                  {dayOrders.map((o) => (
                    <Link key={o.id} href={`/order/${o.id}`} className="ord-row">
                      <span className="ord-num mono">#{o.dailyNumber}</span>
                      <span className="ord-time mono">
                        {(isAll ? dateTimeFmt : timeFmt).format(o.createdAt)}
                      </span>
                      <span className="ord-fulfil">
                        {formatFulfilment(o.tableLabel)}
                        {o.paymentMethod === "duitnow" && " · DuitNow"}
                      </span>
                      <span className="ord-items">
                        {o.itemCount} item{o.itemCount === 1 ? "" : "s"}
                      </span>
                      <span className="ord-total mono">
                        {formatCents(o.totalCents)}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
            )}

            {/* item + variation breakdown, busiest first, with share bars */}
            <section className="rep-block">
              <h3 className="rep-h3">Best sellers</h3>
              {breakdown.length === 0 ? (
                <p className="novar">No lines for this period.</p>
              ) : (
                <div className="rep-items">
                  {breakdown.map((row, i) => {
                    const vr = variationLabel(row.options);
                    const pct = Math.round((row.quantity / topQty) * 100);
                    return (
                      <div className="rep-item" key={`${row.itemName}-${vr}-${i}`}>
                        <span className="ri-qty mono">{row.quantity}×</span>
                        <span className="ri-name">
                          {row.itemName}
                          {vr && <span className="ri-vr"> · {vr}</span>}
                        </span>
                        <span className="ri-rev mono">
                          {formatCents(row.revenueCents)}
                        </span>
                        <span className="ri-share" aria-hidden>
                          <i style={{ width: `${pct}%` }} />
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
