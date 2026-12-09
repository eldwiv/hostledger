/**
 * Nightly iCal sync job (run by .github/workflows/deploy.yml after the site build).
 *
 * Reads two secrets from the environment:
 *   ICAL_FEEDS       JSON array: [{"key":"unit-a","channel":"airbnb","url":"https://..."}]
 *   SYNC_PASSPHRASE  at least 16 characters; the same passphrase is entered in the app's Settings.
 * Writes an encrypted feed to dist/sync/feed.json. Never prints URLs or calendar contents.
 * If secrets are missing it skips without failing, so the site still deploys.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { localToday } from '../src/lib/dates';
import { encryptFeed, eventsFromIcal, FEED_PATH, MIN_PASSPHRASE, parseFeedConfig, type FeedEvent, type FeedStatus } from '../src/lib/syncFeed';

const MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 20_000;

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; rental-calendar-sync)', Accept: 'text/calendar,*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('Calendar too large');
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Response is not an iCal calendar');
  return text;
}

async function main() {
  const feedsJson = process.env.ICAL_FEEDS?.trim();
  const passphrase = process.env.SYNC_PASSPHRASE ?? '';
  const outDir = process.argv[2] ?? 'dist';
  if (!feedsJson || !passphrase) {
    console.log('::notice::iCal sync skipped: ICAL_FEEDS and SYNC_PASSPHRASE secrets are not both set.');
    return;
  }
  if (passphrase.length < MIN_PASSPHRASE) {
    console.log(`::warning::iCal sync skipped: SYNC_PASSPHRASE must be at least ${MIN_PASSPHRASE} characters.`);
    return;
  }
  let configs;
  try {
    configs = parseFeedConfig(feedsJson);
  } catch (e) {
    console.log(`::warning::iCal sync skipped: ${(e as Error).message}`);
    return;
  }
  const today = localToday();
  const statuses: FeedStatus[] = [];
  const events: FeedEvent[] = [];
  for (const cfg of configs) {
    const channel = cfg.channel ?? 'unknown';
    try {
      const evs = await eventsFromIcal(cfg, await fetchText(cfg.url), today);
      events.push(...evs);
      statuses.push({ key: cfg.key, channel, ok: true, eventCount: evs.length });
      console.log(`feed "${cfg.key}" (${channel}): ${evs.length} event(s)`);
    } catch (e) {
      const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'Timed out' : e.message) : 'Failed';
      statuses.push({ key: cfg.key, channel, ok: false, error: msg, eventCount: 0 });
      console.log(`::warning::feed "${cfg.key}" (${channel}) failed: ${msg}`);
    }
  }
  const encrypted = await encryptFeed({ generatedAt: new Date().toISOString(), feeds: statuses, events }, passphrase);
  const file = join(outDir, FEED_PATH);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(encrypted));
  console.log(`Wrote encrypted feed: ${events.length} event(s) from ${statuses.filter((s) => s.ok).length}/${statuses.length} feed(s).`);
}

main().catch((e) => {
  console.log(`::warning::iCal sync failed: ${(e as Error).message}`);
});
