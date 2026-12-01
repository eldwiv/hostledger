# Hostledger (working name)

Profit tracking for short-term rental owners: properties, bookings, one-off and recurring charges, cleaners,
estimated monthly profit and estimated tax per property, plus a portfolio dashboard.

"Hostledger" is a neutral placeholder name. Rename it in `index.html`, `src/components/AppShell.tsx` (`Wordmark`) and `src/App.tsx` (`TITLES`).

## Stack

Vite + React 18 + TypeScript, React Router, Recharts, plain CSS with design tokens (`src/styles.css`), Vitest, ESLint.
It builds to a static site in `dist/`, so it can be hosted on any static host (it needs an SPA fallback to `index.html`).

## Data

There is no backend. The whole workspace is one JSON document in the browser's `localStorage` (`hostledger:v1`),
loaded through an async API (`src/data/storage.ts`) so loading and error states are real. Data starts empty.
"Load demo data" adds sample records tagged `source: 'demo'`; they show a **Demo** badge and a banner, and "Clear demo data" removes them.

- No Airbnb or Booking.com sync exists. The Synced bookings page shows them as **Not connected**.
- iCal **file** import (upload or paste `.ics`) is real: events go into a review queue and become bookings when accepted.
- No exchange-rate source: amounts are never converted; the currency selector sets the single workspace currency label.
- Tax is an estimate: a user-set flat rate (default 0%) on gross revenue or on profit. Not tax advice.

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
| Cash on hand | Received stays (checkout passed, or payout marked received) − charges marked paid |
| Receivable | Confirmed bookings not yet received |
| Payables | Unpaid charges + estimated tax due (year-to-date estimate − "Tax payment" charges this year) |
| Overdue | Unpaid charges past their due date |
| Projected net position | Cash + receivable − payables |

## Scripts

```bash
npm install
npm run dev        # http://localhost:5173
npm run lint
npm run typecheck
npm test
npm run build      # outputs dist/
npm run check      # all of the above
```

To check the error state, open `/app?simulateError=once` (fails one load; Retry recovers) or use Settings → Testing.
