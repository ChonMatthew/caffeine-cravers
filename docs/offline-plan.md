# Offline plan — keep selling when the internet drops

Status: **Phases 0 and 1 built** (2026-12-22), Phases 2 and 3 not started. Phase 0's
test page still has to be run on the real iPad. Builds on PR #2 (order
delete, DuitNow, pay later), so merge that first.

## Goal

If the internet drops while the stall is trading, the operator can still take
an order, take payment and print. Orders upload by themselves once it's back.

| Works offline | Needs internet |
|---|---|
| Build, edit and delete orders | Catalog changes |
| Cash and DuitNow payment | Reports and export |
| Barista ticket, bill, customer copy | Orders older than 24 hours |
| Recent (orders from this iPad) | Login, Lock, switching shop |

Printing is Bluetooth from the iPad to the printer, so it never needed the
internet. For DuitNow the customer uses their own data, and the operator still
needs a phone with signal to see the money arrive.

## What happened before Phase 1

- **Place Order or Confirm payment while offline** shows "Something went
  wrong". The cart survives a failed Place Order. (Tested with simulated
  network failure.)
- **Tapping a menu link while offline** makes Next fall back to a full page
  load, which fails and closes the till. (Read from the Next 16.2.12 source,
  `fetch-server-response.js`.)
- The order, payment and Recent screens are all rendered by the server, so none
  of them can open offline.

## The main risk: Bluefy

There are two different things to solve:

1. **Internet drops while the app is open.** Solvable in any browser.
2. **The app is opened or reloaded with no internet.** The browser has to keep a
   copy of the app, which needs a *service worker*.

Bluefy probably can't do the second. iOS apps generally get service workers only
if they qualify as a default browser, and one developer's notes say Bluefy
doesn't ([source](https://github.com/blue-notes-robot/cosmiq5-web/pull/4)). That
is a single source that names no iOS or Bluefy version, so test it on the real
iPad before deciding anything about Phase 3.

If it's confirmed, Bluefy can sell through a dropout **only while the page stays
open**. A reload, a crash or iPadOS closing the tab ends it until the internet
returns. Orders already saved on the iPad should survive that; Phase 0 checks.

## Phases

Each phase is its own branch and is useful by itself.

### Phase 0 — Test on the real iPad (page built, results pending)

A temporary `/offline-test` page, in the style of `/print-test`. It answers:

- Does Bluefy have service workers, and does the page reopen in airplane mode?
- Does saved data survive force-quitting Bluefy, and an iPad restart?
- Does printing work in airplane mode with Bluetooth back on?
- Does the page survive 30 minutes in the background?

### Phase 1 — Stop losing the till (built)

- Offline banner on every screen, driven by failed requests as well as the
  browser's own signal (Wi-Fi with no internet still reports "online").
- While offline, block links and the Lock button instead of letting them kill
  the page.
- Place Order and Confirm payment show "No internet, try again" and keep the
  order on screen.

This doesn't let them sell offline, but it removes the crash. It lives in
`src/lib/connectivity.ts` and the guard in `pos-shell.tsx`. Not covered: the
browser's own refresh and back buttons, which a page can't block.

### Phase 2 — Sell offline

**Every order is saved on the iPad first, then uploaded**, online or offline.
Offline needs on-device versions of the order, payment and Recent screens
anyway. Using them all the time means one set of screens instead of two, and the
offline path gets used on every sale instead of only on a bad day.

- **Storage:** `localStorage`, one entry per order, keyed by shop and
  idempotency key. It's written before anything prints. Uploaded orders are kept
  for 24 hours to feed Recent; orders not yet uploaded are never cleared.
- **Screens:** place, edit, pay and print become states inside the client-side
  order screen, not separate server routes. Today's server pages stay for older
  orders opened from Report.
- **Menu:** the last loaded menu is saved on the iPad. It must also carry each
  item's `station`, which the order screen doesn't receive today and ticket
  splitting needs.
- **Upload:** one new Server Action, `syncOrder`, sends the whole order and is
  safe to repeat, because `idempotency_key` already prevents duplicates. Orders
  go oldest first, one at a time.
- **Conflicts:** a deleted order stays deleted, and a paid order can't become
  unpaid or change its lines.
- **Visible status:** "3 orders waiting to upload" stays on screen until it
  clears. Lock is disabled while anything is waiting, so one shop's orders can't
  be stranded behind the other shop's login.
- **Expired login:** `syncOrder` returns "please log in" instead of redirecting,
  so an expired session can't pull the operator off a sale.

**Numbers on tickets.** The iPad needs the Ref # and order number before the
server has seen the order. It counts on from the last numbers it knew. On upload
the server accepts the number if it's the next one for that shop. If it isn't
(only possible if another device also took orders), the server assigns the next
free number and the iPad says "BT-12 was saved as BT-14". An order deleted
before upload is still uploaded as deleted, so there are no gaps.

**Times.** The order keeps the iPad's time, or late uploads would land on the
wrong day. The server rejects times in the future or more than 7 days old.

No database migration is expected.

### Phase 3 — Open the app with no internet

Depends on Phase 0:

- **Bluefy supports it:** add a service worker that caches the till.
- **Bluefy doesn't:** choose one of these.
  1. **Accept the limit.** Keep the page open; use a phone hotspot if it closes.
  2. **Android tablet with Chrome.** Chrome supports both Web Bluetooth and
     service workers, so the same app works. The printer needs testing on it.
  3. **Wrap the till as an iPad app.** Most work, plus a paid Apple developer
     account and an app to maintain.

Start with option 1, and only spend on 2 or 3 if it causes trouble in practice.

## Decisions needed before Phase 2

These change rules that `CLAUDE.md` marks as settled:

1. **Prices.** Today the server recalculates every price from the menu. An
   offline sale has already been paid, so the server must record the price that
   was charged, even if the menu changed since. *Recommended: accept the iPad's
   item prices and have the server recalculate the total from them.* Whoever
   holds the PIN can already edit menu prices, so this gives away little.
2. **One iPad takes orders.** Numbering relies on it. The laptop can still view
   reports and delete orders. *Recommended: make it a stated rule.*
3. **Unpaid orders after 24 hours.** They vanish from Recent today. With pay
   later and offline together that's easier to hit. *Recommended: keep unpaid
   orders in Recent until they're paid or deleted.*

## Considered and rejected

- **Next's `experimental.useOffline`** (in newer 16.x releases): it holds a
  request until the internet returns, so the operator would still be stuck
  waiting mid-sale. It's also marked experimental.
- **An offline-only fallback beside today's screens:** two versions of the
  order, payment and Recent screens, with the rarely used one failing on the day
  it matters.
- **A sync service or an on-device database:** too much for one iPad and a few
  hundred small orders.

## Testing

- **Unit tests** (pure functions): next number, conflict rules, waiting count,
  and rebuilding an order from the saved menu.
- **By hand on the iPad:** airplane mode before Place Order, between placing and
  paying, and during an upload; force-quit with orders waiting; trade past
  midnight offline; then check that Report matches the paper tickets.

## Risks that remain

- If the iPad is lost, broken or wiped before upload, those orders are gone. The
  printed tickets are the only backup.
- Whether iPadOS ever clears Bluefy's saved data by itself is unconfirmed.
  Frequent uploads keep the exposure short.
- A new version deployed while the till has been open for days can break uploads
  until the page is reloaded. The app must ask for that reload only while online.
