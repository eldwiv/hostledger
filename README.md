# HostLedger (working name)

Profit tracking for short-term rental owners: properties, bookings, one-off and recurring charges, cleaners,
estimated monthly profit and estimated tax per property, plus a portfolio dashboard.

"HostLedger" is a neutral placeholder name. Rename it in `index.html`, `src/components/AppShell.tsx` (`Wordmark`) and `src/App.tsx` (`TITLES`).

## Pages

| URL (on GitHub Pages) | File | What it is |
|---|---|---|
| `/hostledger/` | `index.html` | Marketing front page (static HTML) |
| `/hostledger/try/` | `try/index.html` | Sign-up landing page for ads and shared links (static HTML) |
| `/hostledger/app` | `app.html` | The web app (React). Deep links like `/app/bookings` are served by `404.html`, a copy of `app.html`. |

The two marketing pages share `src/marketing/site.css` and a small script, `src/marketing/site.js` (sticky header, mobile menu, footer year,
fade-ins). They work without JavaScript and respect reduced motion. Every sign-up button links to `https://eldwiv.github.io/hostledger/app`.
Marketing copy rules: price written as "500 per month" with no currency, trial as "free one-week trial", only the five listed features,
no testimonials or statistics. The dashboard and invoice visuals on these pages are illustrations with example figures, not screenshots.

## Stack

Vite + React 18 + TypeScript, React Router, Recharts, plain CSS with design tokens (`src/styles.css`), Vitest, ESLint.
It builds to a static site in `dist/`, so it can be hosted on any static host (it needs an SPA fallback to `index.html`).

## Data

By default there is no backend. The whole workspace is one JSON document in the browser's `localStorage` (`hostledger:v1`),
loaded through an async API (`src/data/storage.ts`) so loading and error states are real. Data starts empty.
"Load demo data" adds sample records tagged `source: 'demo'`; they show a **Demo** badge and a banner, and "Clear demo data" removes them.

- No direct Airbnb or Booking.com API connection exists. Their calendar exports (iCal) work through nightly sync or file import.
- iCal **file** import (upload or paste `.ics`) puts events in a review queue; they become bookings when accepted.
- **Nightly iCal sync** (below) does the same automatically every night.
- No exchange-rate source: amounts are never converted; the currency selector sets the single workspace currency label.
- Tax is an estimate: a user-set flat rate (default 0%) on gross revenue or on profit. Not tax advice.

## Host accounts (Phase 0, behind a feature flag)

Off by default. With the build variable `VITE_ACCOUNTS_ENABLED=true`, hosts sign up and sign in (email and password,
email must be confirmed) and the workspace is saved to their account in Supabase instead of this browser.
The same `loadDb` / `saveDb` / `migrate` calls are used; only the store behind them changes.

- Schema and Row Level Security: `supabase/migrations/`. Tests: `npm run test:db` (needs a local Postgres 15+).
- The calendar-sync passphrase never leaves the device. It is stripped before every save, and the database rejects
  any workspace that contains one.
- Settings → **Import my data** reads `hostledger-export.json` (or the copy this browser kept) into the account.
  The browser copy stays until the host confirms the import worked.
- Setup, the launch checklist and assumptions: [`docs/accounts.md`](docs/accounts.md).

## Features added in round 2

- **Double-booking warnings.** `findConflicts` / `allConflicts` (`src/lib/bookings.ts`) flag confirmed bookings on the same property whose nights overlap.
  Stays are `[check-in, check-out)`, so a checkout and a check-in on the same day are not a conflict. Shown in the booking form
  (a warning; saving is still allowed), as a **Conflicts** notice and row badges on Bookings, and as "Overlaps a booking" on Synced bookings.
- **Property statement.** Properties → Statement opens `/app/properties/:id/statement?from=YYYY-MM-DD&to=YYYY-MM-DD` (both inclusive).
  It shows revenue by booking, charges by category, estimated tax, net result and occupancy (`propertyStatement` in `src/lib/statement.ts`).
  "Print / Save as PDF" uses print styles that hide the app chrome. Demo properties are labelled as demo data on the statement.
- **Utility cost per night.** Charge categories now include **Electricity** and **Water** (plus the existing **Utilities**).
  Insights shows, per property, utility charges ÷ booked nights (`utilityCostPerNight`); portfolio-wide charges are left out.
- **Payment method and reference.** Bookings have optional `paymentMethod` (M-Pesa, card, bank transfer, platform payout, cash)
  and `paymentRef` (saved upper-case). The Bookings search matches guest name or reference, ignoring case and spaces.
  Bookings saved before these fields existed load unchanged (`migrate` in `src/data/storage.ts` is tested).
- **Insights month comparisons** (busiest, quietest, highest rate) leave out the current, unfinished month (`completedMonths`).
- **Landing page pricing** text: free one-week trial, then KES 500 per month. Text only: no trial or billing is enforced.

## Booking payments

Each booking keeps a list of **payments** (amount, date, method, reference, type: Deposit, Balance, Full payment, Platform payout, Refund).
**Paid so far**, **Balance due** and the **payment status** (Unpaid / Deposit paid / Payout expected (Payment expected for direct) /
Paid in full) are always calculated from that list (`src/lib/bookingPayments.ts`, tested) and never stored. A cancelled booking owes nothing more.

- **Future-dated payments** count as **Expected** until their date, then as Received, everywhere (status, Received, Expected, invoices).
- **Direct and "Referral (Agent)" bookings** get a **Deposit received** section (pre-filled from Settings → Bookings → Default deposit %,
  empty by default) with the balance shown live. Paying the whole total in one go is recorded as a **Full payment**.
  **Record balance payment** (bookings list and calendar) pre-fills what's still owed; record less for a part payment.
  The channel stored as `other` is labelled "Referral (Agent)" everywhere (it was "Other", then "Direct (other)"); stored data is unchanged.
- **Airbnb and Booking.com** bookings skip the deposit and get one **Platform payout** for the full total, **expected** the day after
  check-in. An expected payout doesn't count as Received until you **Mark received** (list or calendar): the date is pre-filled with
  today and can be changed (not to a future date).
- **Cancelling** a booking that has received payments asks whether to **keep** them as income or **refund** them (records a Refund).
  Cancelling a platform booking with an expected payout asks **how much payout was received**: 0 clears the expected payout, any other
  amount is recorded as a received Platform payout.
- **Receipt numbers** are permanent: each payment gets one `RCT-####` number when it's received, and every invoice that shows that payment
  (including a reissued one) uses the same number.
- **Invoices created from a booking** (from this version on) follow its received payments: stay total, deposits, balances and payouts with
  date, reference and receipt number. When the booking is cancelled: a **draft** invoice is deleted; an issued one is **voided** if a refund
  was made (reason gives the refund amount and date) or nothing was paid; if money was kept it's **closed as "Cancelled, deposit retained"**
  (nothing more due, not voided). Issued totals stay fixed: if the booking's total changes, the booking shows "Invoice total differs" with
  **Reissue invoice** (voids the old one and starts a new one). Other invoices keep their own payments.
- **Reports:** the Dashboard shows Received and Expected (balances owed plus payments not yet received) and bases profit on Received.
  Properties, Insights and property statements show Received profit with Booked alongside; Taxes is unchanged. Insights counts
  "Referral (Agent)" bookings with Direct.
- **Old data:** on first load, each booking saved before payments existed gets one payment for its full total, dated at check-in: a
  Full payment (direct), or a Platform payout that is received if the stay has started or the old payout flag was set, otherwise
  expected. Cancelled bookings get none. Direct bookings whose check-in is still ahead appear once in **Review migrated future bookings**
  on the Bookings page: enter what the guest actually paid (0 for nothing) and confirm, or dismiss the list to keep them as recorded.
  The old `payoutReceived`, `paymentMethod` and `paymentRef` fields stay on the stored records.

## Booking calendar

Bookings → **Calendar** (the default view every time the page loads; switch to List with the Calendar | List toggle, for that visit only) shows one unit at a time for a month.
It reads the same records as the list (`db.bookings`, plus imports still awaiting review in `db.synced`), so adding, editing or deleting in
either view shows up in the other immediately. Logic is in `src/lib/calendar.ts` (pure, tested); the view is `src/components/BookingCalendar.tsx`.

- Each day is a night: a stay covers check-in up to, not including, check-out, so a same-day turnover is not a conflict.
- Booked nights are grey with the date struck through; the guest name and the booking's stored amount (total for the stay) appear where
  the stay starts, at each week row and at the start of the month. No payment method or reference is shown.
- Overlapping stays on the same unit get a red “!” and a notice, and both are listed; nothing is hidden. Units never mix.
- Imports still awaiting review (from an iCal file or the nightly iCal sync) show in dashed amber with no amount, linking to Synced bookings.
  Cancelled bookings don't occupy dates.
- Click a free day to add a booking from that date (the existing booking form, prefilled with the unit and date); click a booked day to edit or delete.
  Arrow keys move between days, Page Up/Down change month.

## Invoices (first slice)

Finances → **Invoices**: draft, issue, send, download, record payments with receipts, overdue flag, void with reason, list and search.
Rules live in `src/lib/invoices.ts` (pure, tested); PDFs come from a small built-in writer (`src/lib/pdf.ts`, `src/lib/invoicePdf.ts`).

- **Lifecycle.** Draft (editable, autosaved, no number) → Issued (numbered `INV-0001`…, content and business details locked) → Void (kept, with a required reason).
  Corrections: void with a reason, then create a new invoice. Drafts can be deleted; issued invoices can't.
- **Money** is stored as integer minor units (e.g. cents) in the invoice's own currency, never floats. Amounts are not converted.
- **Payments** (date, amount, method, reference, note) can be partial; each gets a receipt number (`RCT-0001`…) and a downloadable receipt PDF
  showing the balance after it. Overpayment is refused in this slice. A payment recorded by mistake can be removed with a reason; its number isn't reused.
- **Status** is derived, never stored: Unpaid, Partially paid, Paid, Overdue (balance left after the due date; due today is not overdue), Draft, Void.
  Delivery is tracked separately: Not sent, Sent, Delivery failed. The sidebar shows the number of overdue invoices.
- **Sending.** There is no email server. Send opens your email app (`mailto:`), WhatsApp (`wa.me`, needs a phone number with country code) or the
  device share sheet (with the PDF, where the browser supports it), then asks you to confirm it went out. Delivery is never assumed; you can mark it failed.
- **Search** matches invoice number, customer name, email, phone, payment references and receipt numbers.
- **From a booking:** Bookings → Invoice pre-fills the guest and the stay. Invoices are documents; they don't change revenue figures on the dashboard.
- **Settings → Invoices:** business name and details, default payment instructions, number prefix and next number, payment terms.
- Not in this slice: tax lines, credit notes, refunds and overpayment credit, automatic reminders, recurring invoices, online payment.
  What an invoice must legally contain (tax numbers, sequential numbering, e-invoicing) depends on where you operate.

## Metrics

All formulas live in `src/lib/metrics.ts` (pure, tested in `src/lib/metrics.test.ts`). Ratios return `null`
when the denominator is 0 and render as "-".

| Metric | Formula |
|---|---|
| Gross revenue | Confirmed booking amounts, spread evenly per night, for nights inside the period |
| Net profit | Gross revenue − operating charges − estimated tax |
| Occupancy | Booked nights ÷ available nights (available = days the property is listed in the period) |
| ADR | Gross revenue ÷ booked nights |
| RevPAR | Gross revenue ÷ available nights |
| Upcoming check-ins | Confirmed arrivals in the next 30 days |
| Received (period, Dashboard) | Booking payments received in the period (not expected, not future-dated), minus refunds |
| Net profit (Dashboard) | Received − charges − estimated tax on what was received |
| Cash on hand | Booking payments received to date, minus refunds and charges marked paid |
| Expected | Balances still owed on confirmed bookings, plus payments not yet received (expected payouts, future-dated payments) |
| Payables | Unpaid charges + estimated tax due (year-to-date estimate − "Tax payment" charges this year) |
| Overdue | Unpaid charges past their due date |
| Projected net position | Cash on hand + expected − payables |

## Nightly iCal sync

The GitHub Actions workflow (`.github/workflows/deploy.yml`) runs on every push **and nightly at 00:17 UTC (03:17 Nairobi)**.
After building the site, `scripts/sync-ical.ts` fetches each calendar URL, keeps only check-in/check-out dates,
a short summary and the channel (descriptions with reservation codes or phone digits are dropped, UIDs are hashed),
encrypts the result (AES-GCM-256, key from PBKDF2-SHA256 with 310,000 iterations) and publishes it as `sync/feed.json`.
The repo and site are public, so **the feed is never published unencrypted**. The app decrypts it in the browser with
your passphrase and adds new stays to Synced bookings for review; nothing becomes a booking until you accept it (and add the amount).

Setup:

1. In the repo: Settings → Secrets and variables → Actions → New repository secret:
   - `ICAL_FEEDS`: a JSON array, one entry per calendar. Several calendars can share a key (e.g. Airbnb + Booking.com for one unit):
     ```json
     [
       { "key": "unit-a", "channel": "airbnb", "url": "https://www.airbnb.com/calendar/ical/....ics?s=..." },
       { "key": "unit-a", "channel": "booking", "url": "https://ical.booking.com/v1/export?t=..." }
     ]
     ```
     `channel` is one of `airbnb`, `booking`, `direct`, `other`. Treat the URLs as secrets: anyone with one can read that calendar.
   - `SYNC_PASSPHRASE`: at least 16 characters (a long random phrase).
2. Actions → "Deploy to GitHub Pages" → Run workflow (or wait for the night run).
3. In the app: set each property's **Sync key** to its `key`, then Settings → Calendar sync → enter the same passphrase.
   The app checks the feed whenever it opens, and on "Check now".

Notes: summaries like "Not available" or "Closed" are flagged "Looks like a block". Booking.com may label real reservations this
way, so review rather than dismiss automatically. GitHub disables scheduled workflows in public repos after 60 days with no
repository activity; re-enable it from the Actions tab if that happens. Events that ended more than 60 days ago are not included.

## Scripts

```bash
npm install
npm run dev        # http://localhost:5173
npm run lint
npm run typecheck
npm test
npm run test:db    # database migration + Row Level Security tests (local Postgres 15+)
npm run build      # outputs dist/
npm run check      # all of the above
```

To check the error state, open `/app?simulateError=once` (fails one load; Retry recovers) or use Settings → Testing.
