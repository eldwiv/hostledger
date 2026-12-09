# Per-client calendar sync: design

Status: **proposal, awaiting approval** (Phase 1). Nothing here is built yet.

## 1. Where we are today (verified in the repo)

- **Frontend:** static site (React 18 + TypeScript + Vite) deployed to GitHub Pages by `.github/workflows/deploy.yml`.
- **No backend, no accounts.** Each workspace is one JSON document in `localStorage` under `hostledger:v1` (`src/data/storage.ts`).
- **Nightly sync** runs in the same deploy workflow.
  - A `cron: '17 0 * * *'` schedule triggers a full build and deploy.
  - Its "Sync calendars" step runs `scripts/sync-ical.ts`.
  - That script reads the `ICAL_FEEDS` and `SYNC_PASSPHRASE` repository secrets. It fetches each URL with a 20 s timeout and a 5 MB cap, and requires `BEGIN:VCALENDAR`.
  - It writes one AES-GCM-encrypted `dist/sync/feed.json` for the whole site. One passphrase and one list of calendars means one operator.
- **Browser side:** the browser decrypts the feed with the passphrase saved in Settings. `mergeFeed` (`src/lib/syncFeed.ts`) adds new stays to the review queue (`db.synced`), matched by `Property.syncKey`.
- **Reusable code:**
  - `parseIcal` (`src/lib/ical.ts`).
  - `eventsFromIcal` (`src/lib/syncFeed.ts`): hashed UIDs, descriptions dropped, summary cut to 60 characters, block hint, 60-day cutoff.
  - `mergeFeed` (same file): de-duplication by property + UID, removal of pending events that vanished from a feed that synced OK.
- **Text the client sees that has to go:**
  - `src/pages/Settings.tsx`: "A scheduled GitHub Action…", "Setup steps are in the README", "the same as the SYNC_PASSPHRASE secret".
  - `src/pages/Properties.tsx`: the Sync key hint mentions "the ICAL_FEEDS secret".
  - `src/pages/SyncedBookings.tsx`: hard-coded "Airbnb API / Booking.com API: Not connected" cards.
- **No subscription enforcement exists anywhere.** The trial and the KES 500 fee appear only as text on the landing page (`index.html`).

## 2. Recommendation in one paragraph

Add a small API on **Cloudflare Workers with a D1 (SQLite) database**, on the $5/month Workers Paid plan.

- **Sign-in:** email one-time code (sign-in emails sent through Resend's free tier).
- **Calendar links:** stored server-side, encrypted with AES-GCM under a key held as a Worker secret, and only ever returned masked.
- **Fetching:** a cron trigger every 15 minutes syncs whichever links are due (each link every 3 hours), with SSRF checks on every request and redirect. A rate-limited "Sync now" button covers urgent cases.
- **What the browser pulls:** only dates plus a short summary per event. It merges them into the existing local review queue using today's `mergeFeed` rules.
- **What stays local:** bookings, money and every other workspace record stay in `localStorage`, exactly as now. The server knows only the account, the property IDs that have calendars, the links and the imported dates.

Cost is a flat **$5/month from 10 up to 1,000 clients**. Supabase is the runner-up (§6).

## 3. Accounts

**Minimum needed:** the server has to know which client owns which calendar links and events. Nothing else.

- **Sign-in method:** email plus a 6-digit one-time code. There are no passwords to store, leak or reset.
  - The code is valid for 10 minutes and allows 5 attempts.
  - Only a SHA-256 hash of the code is stored.
- **Session:** a random 256-bit token returned to the browser and stored in `localStorage`. The server stores only its hash.
  - It is sent as `Authorization: Bearer …`.
  - Cookies are not an option: the app is on `eldwiv.github.io` and the API would be on a different site (`*.workers.dev` or a custom domain). Browsers increasingly block cookies across sites.
  - Sessions expire after 60 days without use. "Sign out" deletes the session server-side.
- **Signing in is optional.** Everything except server sync keeps working signed out, as it does today. Signing in is needed only for "Add calendar" and the sync status.
- **What happens to existing `localStorage` data:** nothing moves. The workspace stays local, so there is no migration of bookings or money.
  - When a signed-in user adds a calendar to a property, the browser registers that property's existing local `id` (and its name, for display) with the server. Events come back tagged with that ID and drop straight into that property's review queue.
  - The existing `syncKey` / passphrase path keeps working in parallel until it is removed (§10).
- **Second browser or device:** a client who signs in on another browser sees their links and sync status there too. Their bookings do not follow, because those are local.
  - The review queue fills on whichever browser pulls first. Because UIDs are hashed per link, an event accepted on one device can still appear as pending on the other.
  - Section 11 asks whether you want cloud backup of the whole workspace later, which is the real fix.

## 4. Storage

| What | Where | Notes |
|---|---|---|
| Account, sessions, sign-in codes | D1 | Code and session values stored only as hashes. |
| Calendar link URL | D1, column `url_enc` | AES-256-GCM with a random 96-bit IV per row, under `CALENDAR_KEY` (a Worker secret, never in the repo). |
| Masked URL for display | D1, column `url_masked` | Computed once at save: scheme, host and the last 4 characters, e.g. `https://www.airbnb.com/…a1b2`. The API never returns more than this. |
| Duplicate detection | D1, column `url_hmac` | HMAC-SHA256 of the normalised URL under `URL_HMAC_KEY`, unique per account, so the same link can't be added twice. |
| Sync status | D1 `sync_run` rows plus the last-run summary on the link | Time, OK or failed, event count, a short error code. |
| Imported events | D1 `imported_event` | Property, link, hashed UID, check-in, check-out, summary (60 characters max, the same rule as today), block hint. Kept for 60 days after check-out, then pruned. |
| Bookings, payments, invoices and everything else | Browser `localStorage` | Unchanged. |

D1 is also encrypted at rest by Cloudflare. The application-level encryption means a database export, a backup or a wrong `SELECT` still never shows a usable URL.

**Logging rule:** the Worker never logs URLs, hosts with query strings, response bodies or event summaries. Errors are stored and shown as fixed codes with plain wording. For example:

- `TIMEOUT` (Timed out)
- `HTTP_404`
- `NOT_ICAL` (Link didn't return a calendar)
- `TOO_LARGE`
- `BLOCKED_ADDRESS` (Link points to a private address)
- `REDIRECT_BLOCKED`

## 5. Fetching

### Schedule
- **Scheduled sync:** a cron trigger runs every 15 minutes. Each run picks up to N links whose `next_sync_at` has passed, oldest first, and fetches them with limited concurrency (6 at a time).
- **Interval:** each link is due every **3 hours**, which is 8 times a day. That is a big step up from nightly, at no extra cost on this plan.
  - The review queue is manual anyway, so faster than this adds little.
  - Links that fail back off: 3 h, then 6 h, then 12 h, then 24 h. They reset on success or on Sync now.
- **Sync now:** limited to once per link every 10 minutes and 10 per account per hour. Both limits are enforced in D1, and the API returns `429` with a "try again at" time.
- **Sign-in code requests:** limited to 5 per email per hour and 20 per IP per hour.
- **Trial and billing hook:** the job skips accounts whose `paid_until` has passed (§11, open question).

### Per-request limits (same as today's script)
- 20 s total timeout.
- 5 MB maximum. The body is read as a stream and aborted past 5 MB, instead of reading everything first as `scripts/sync-ical.ts` does now.
- The body must contain `BEGIN:VCALENDAR`.
- Request headers: `Accept: text/calendar`, plus a neutral User-Agent.

### Validation when a link is added
1. The URL must parse.
2. The scheme must be `https:`.
3. No username or password in the URL.
4. The port must be absent or 443.
5. The host must be a DNS name, not an IP literal, and not `localhost`, `*.local`, `*.internal` or a single-label name.
6. The server then fetches it once with the full SSRF checks below.
7. The link is saved only if that fetch returns a calendar. We don't guess at Airbnb or Booking.com link formats: any https iCal URL that returns a calendar is accepted.

### SSRF protection (on every fetch, including each redirect hop)
- **Resolve and check the IP:** resolve the host through DNS-over-HTTPS (A and AAAA records) and reject the fetch if any answer is in a blocked range:
  - IPv4: `0.0.0.0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`.
  - IPv6: `::/128`, `::1/128`, `::ffff:0:0/96` (checked against the mapped IPv4), `64:ff9b::/96`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `2001:db8::/32`.
- **Redirects:** `redirect: 'manual'`. Follow at most 3 hops, and run every `Location` back through the scheme, host and IP checks. An https-to-http redirect is rejected.
- **DNS rebinding:** there is a gap between our DNS check and the platform's own lookup. On Cloudflare Workers, outbound `fetch` leaves from Cloudflare's network, which has no route to our private network (we have none). That makes rebinding a low-impact risk here, but the checks stay as defence in depth. I'm confident about the checks themselves; I have not verified exactly how Workers resolves internally.

### What happens to fetched data
`eventsFromIcal` runs as-is on the server, then:

- Events are upserted by (link, hashed UID).
- Events that vanished from a successful fetch are marked `cancelled`. The browser drops them if they are still pending, the same rule `mergeFeed` applies today.
- If the calendar body hash is unchanged since the last run, no event rows are written. This keeps database writes small.

## 6. Hosting options

### Assumptions behind the cost numbers
- Each client has about 3 units with 2 links each, so 6 links per client.
- 8 fetches per link per day.
- Each fetch is about 50 KB and 10 ms of CPU.
- The app checks the API about 20 times per client per day.

| | 10 clients | 100 clients | 1,000 clients |
|---|---|---|---|
| Fetches per month | ~14k | ~144k | ~1.44M |
| API calls from the app per month | ~6k | ~60k | ~600k |

### Revenue for scale
Clients × KES 500: KES 5,000, KES 50,000 or KES 500,000 a month. That is roughly $39, $390 or $3,900 at about 129 KES/USD (exchange rate approximate).

### Option A: Cloudflare Workers + D1 + Cron Triggers (recommended)
- **Price:** the Workers Paid plan has a minimum charge of $5/month per account.
  - It includes 10M requests and 30M CPU-ms per month.
  - D1 on Paid includes 25 billion row reads, 50M row writes and 5 GB of storage per month.
  - Paid accounts get 250 cron triggers, and a cron with an interval under an hour gets 30 s of CPU.
- **Free plan:** 100k requests a day, 5 cron triggers, and D1 at 5M reads and 100k writes a day. When a D1 daily limit is hit, queries fail until the reset. That is fine for building and testing, not for paying clients.
- **Cost:** $5, $5 and $5 at 10, 100 and 1,000 clients. Even at 1,000 clients we use about 20% of the included requests.
- **Sign-in emails:** through Resend. The free plan covers 3,000 emails a month, capped at 100 a day. If more than 100 sign-ins a day ever happen, the paid plan is about $20/month.
- **Fit with the frontend:** good. The static site stays on GitHub Pages unchanged, and the Worker is a separate deploy.
- **Main downside:** we write the sign-in and session code ourselves (small, but it is security code), and enforce client separation in code rather than in the database.

### Option B: Supabase (Postgres + Auth + Edge Functions + pg_cron)
- **Free plan:**
  - 500 MB database and 2 active projects.
  - 500k Edge Function invocations, with no overage option.
  - 5 GB egress.
  - No automatic backups.
  - Projects are **paused after a week of insufficient activity**.
- **Pro plan:** $25/month. It includes 2M function invocations (then $2 per million), daily backups kept 7 days, a spend cap on by default, and no pausing.
- **Cost:** $25, $25 and $25 at 10, 100 and 1,000 clients. Free works for a pilot, but pausing and the lack of backups make it unsuitable once people pay.
- **Strengths:**
  - Ready-made Auth (email codes or magic links).
  - Row-level security, so client separation is enforced by the database itself.
  - Scheduled jobs from inside Postgres via pg_cron.
- **Downsides:**
  - 5× the cost. At 10 clients, $25 is about 64% of revenue.
  - Supabase's built-in email sender is meant for testing, so production still needs a custom SMTP provider (Resend again). I'm moderately confident on this; check it at build time.

### Option C: Firebase (Auth + Firestore + Cloud Functions on the Blaze plan)
- **Plan:** scheduled Cloud Functions need the pay-as-you-go Blaze plan (card on file).
  - Firestore's free quota resets daily, at about 50k reads and 20k writes per day.
  - Cloud Functions' free tier resets monthly (Google lists 2M invocations).
  - I could not confirm current pricing for scheduled jobs (Cloud Scheduler) or Firestore overages.
- **Cost:** about $0 at 10 and 100 clients. At 1,000 clients, sync-run and event writes pass 20k a day, so expect a few dollars a month. **Low confidence**; this needs a closer look if chosen.
- **Fit:** good SDK for a static app, and Firebase Auth email-link sign-in is included.
- **Downsides:**
  - Unpredictable pay-as-you-go billing with no hard cap by default.
  - Firestore's document model is a weaker fit for the de-duplication and "due" queries.
  - The most vendor lock-in of the three.

### Why A
- It is the cheapest at every scale: one client's fee covers it.
- Its limits are predictable.
- It needs no change to the GitHub Pages deploy.
- The only thing we give up versus Supabase is ready-made Auth and database-level row security. Both are small and well-understood to build, and §9 adds tests that make client separation a hard rule.
- If you would rather not own any sign-in code, pick B and accept $25/month.

## 7. Data model (D1 / SQLite)

```sql
client(
  id TEXT PK,
  email TEXT UNIQUE NOT NULL,
  created_at, paid_until NULL,
  status TEXT  -- 'trial' | 'active' | 'lapsed'
)
login_code(email, code_hash, expires_at, attempts)
session(token_hash PK, client_id FK, created_at, last_used_at)

property(
  client_id FK, id TEXT,  -- the browser's existing local property id
  name TEXT,
  PRIMARY KEY (client_id, id)
)

calendar_link(
  id TEXT PK, client_id FK, property_id,
  channel TEXT CHECK (channel IN ('airbnb','booking','direct','other')),
  url_enc BLOB, url_iv BLOB, url_masked TEXT, url_hmac TEXT,
  created_at, next_sync_at, fail_count INT,
  last_sync_at, last_ok BOOL, last_error_code TEXT, last_event_count INT, last_body_hash TEXT,
  UNIQUE (client_id, url_hmac),
  FOREIGN KEY (client_id, property_id) REFERENCES property
)

sync_run(
  id PK, link_id FK, client_id FK,
  started_at, finished_at,
  trigger TEXT,  -- 'schedule' | 'manual' | 'validate'
  ok BOOL, error_code TEXT, event_count INT
)  -- keep the last 50 per link

imported_event(
  client_id FK, link_id FK, property_id,
  uid_hash TEXT,  -- the existing hashed UID
  check_in DATE, check_out DATE,
  summary TEXT,  -- max 60 characters
  maybe_block BOOL, channel TEXT,
  first_seen_at, last_seen_at, cancelled_at NULL,
  PRIMARY KEY (link_id, uid_hash)
)
```

**Client separation:** every query is written with `client_id = ?` taken from the session, never from the request body or URL. Every row carries `client_id`, so even link and event IDs from another client return "not found".

### API surface (all JSON)
- **Sign-in and session:**
  - `POST /auth/code {email}`
  - `POST /auth/verify {email, code}` returns a session token
  - `POST /auth/signout`
- **Calendar links:**
  - `GET /links` returns masked links with status
  - `POST /links {propertyId, propertyName, channel, url}` validates by fetching, then saves
  - `DELETE /links/:id`
  - `POST /links/:id/sync` (Sync now)
  - `POST /sync` (Sync now for all of the client's links, rate-limited)
- **Events:** `GET /events?since=ISO` returns events (dates, summary, channel, propertyId, cancelled flag).
  - The browser maps these into today's `SyncedEvent` and merges them with `mergeFeed` logic, unchanged except that it matches on `propertyId` instead of `syncKey`.
  - The accepted channel comes from the link, which meets the Phase 2 requirement.

## 8. Optional: export feed (described only, not proposed for Phase 2)

Goal: a per-unit `.ics` link that Airbnb or Booking.com can import, so dates booked elsewhere get blocked there.

What it would take:
- **The server would need the booked dates.** Today bookings exist only in the browser, so the app would have to push each property's confirmed date ranges (dates only, no names or amounts) to the server whenever bookings change. That is a new sync direction, and the browser must be open for changes to propagate.
- **An unguessable per-property token URL**, `GET /ics/{token}.ics`. It would be unauthenticated, because the platforms can't sign in. Tokens can be revoked and rotated, and the response carries no guest data, only `SUMMARY:Blocked`.
- **Caching and limits:** small cached responses, rate-limited per token.
- **Risks:**
  - Stale or wrong blocks could cost real bookings, or fail to prevent a double booking.
  - We don't control how often each platform re-reads an imported calendar. I haven't verified their refresh intervals, so it shouldn't be promised.
  - The help text would have to say clearly that it is best-effort.

**Recommendation:** only consider this after cloud backup of the workspace exists, so the server holds bookings without depending on an open browser tab.

## 9. Testing plan for Phase 2
- **Unit tests:**
  - URL validation: scheme, credentials, port, IP literals, special names.
  - IP range checks for every blocked range, including IPv4-mapped IPv6.
  - Redirect re-validation.
  - Size and time caps.
  - Error codes contain no URL text.
- **Client separation:** a test harness (Miniflare or a local D1) with two clients. Client B gets 404 or empty results when listing, deleting, syncing or reading events for client A's link and property IDs, even with guessed IDs.
- **Merge and duplicates:**
  - The same event twice adds nothing.
  - Dismissed or accepted events don't return.
  - Cancelled pending events are removed.
  - Adding the same link twice is rejected.
  - The same event in two links is treated as two events, because UIDs are per link, as today.
- **End to end:** a local `.ics` file served over local HTTPS (a self-signed certificate trusted only in the test process). Steps: add calendar, Sync now, review queue fills, accept, booking created with the link's channel. No real client calendars.
- **Existing checks keep passing:** `npm run lint`, `npm run typecheck` and `npm test`, the Pages build, and the existing browser suites.

## 10. Migration off the GitHub-secrets sync
1. **Phase 2 ships alongside it.** `scripts/sync-ical.ts`, the workflow step, the Settings passphrase panel and the Sync key field all keep working.
   - The client-facing text in those places is rewritten so it no longer mentions GitHub, the README, ICAL_FEEDS or SYNC_PASSPHRASE.
   - That panel is hidden unless a passphrase is already saved in the browser, so only the current operator sees it.
2. **The operator signs in,** adds their own links through "Add calendar", and confirms events arrive for a few days.
3. **Removal PR:**
   - Delete the "Sync calendars" step and the `schedule:` trigger from `deploy.yml`. Deploys then happen only on push or manual run.
   - Delete `scripts/sync-ical.ts`.
   - Delete `encryptFeed`, `decryptFeed`, `FEED_PATH`, `parseFeedConfig` and `MIN_PASSPHRASE`. `eventsFromIcal` moves to shared code used by the Worker.
   - Delete the passphrase panel and the `syncKey` field. Old `syncKey` values are simply ignored on load.
   - Delete the `ICAL_FEEDS` and `SYNC_PASSPHRASE` repository secrets in GitHub settings.
   - The old `sync/feed.json` disappears on the next deploy, because each Pages deploy replaces the whole artifact.

## 11. Risks and open questions for you
1. **Hosting choice:** A (Cloudflare, $5, we own the sign-in code) or B (Supabase, $25, ready-made Auth and row-level security)? I recommend A.
2. **Billing enforcement:** nothing enforces the trial or the KES 500 fee today. Should sync stop when `paid_until` passes? Who sets `paid_until` (you, manually, for now)? M-Pesa billing is out of scope unless you say otherwise.
3. **Multi-device:** accept that the review queue and bookings stay per browser for now, or plan cloud backup of the whole workspace next? This also unlocks the export feed.
4. **Domain:** use the default `*.workers.dev` URL, or put the API on a domain you own? A custom domain needs a domain on Cloudflare DNS.
5. **Sync interval:** every 3 hours is proposed. Hourly would also fit the $5 plan if you want it.
6. **Email sender:** Resend's free tier needs a domain you can verify for good deliverability. Do you have one?
7. **Data you hold:** you would now store client emails and calendar URLs, which are effectively passwords to their calendars. Kenya's Data Protection Act may mean registering as a data controller or processor and publishing a privacy notice. That's a legal question for you or an adviser, not something I can confirm.
8. **Key loss:** if `CALENDAR_KEY` is lost, every saved link is unreadable and clients must re-add them. Keep it in a password manager. Rotating it requires a re-encryption script (part of Phase 2).
9. **Summaries:** event summaries are kept, cut to 60 characters, as today. Some calendars put guest names there. Should we drop summaries entirely server-side and keep only the "looks like a block" flag?

## Sources (pricing checked 9 Dec 2026; verify again before signing up)
- Cloudflare Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Cloudflare Workers limits (cron triggers, CPU per cron): https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- Supabase pricing: https://supabase.com/pricing
- Supabase free project pausing: https://supabase.com/docs/guides/platform/free-project-pausing
- Supabase Edge Functions pricing: https://supabase.com/docs/guides/functions/pricing
- Firebase pricing plans: https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- Resend pricing and limits: https://resend.com/docs/knowledge-base/account-quotas-and-limits
