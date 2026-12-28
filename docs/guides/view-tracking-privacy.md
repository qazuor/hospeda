# View Tracking — Privacy Model

> First-party server-side view counting introduced in SPEC-159. Complements Umami
> (product analytics/funnels; replaced PostHog in HOS-2119) with a durable per-entity count stored in our own DB.

## What is tracked

`POST /api/v1/public/views` records a **view event** every time a web detail page
fires `navigator.sendBeacon` for an accommodation, post, or event. The raw rows live
in the `entity_views` table (`entityType`, `entityId`, `visitorHash`, `isAuthenticated`,
`viewedAt`).

## Visitor identity — no raw IPs stored

| Visitor type | Identity stored |
|---|---|
| Authenticated (session cookie present) | `user:<uuid>` — stable, exact dedup |
| Anonymous | cookieless `visitorHash` (see below) |

### Anonymous `visitorHash` computation

Computed **server-side only** — the client never sends or receives the hash.

```
visitorHash = SHA-256( HMAC(dailySalt, date) + truncatedIp + userAgent )
```

- `dailySalt` rotates every UTC day, making the hash non-reversible and
  non-cross-day-linkable. A visitor on Monday and Tuesday produces two different hashes.
- `truncatedIp`: IPv4 `/24` prefix (e.g., `1.2.3.x`); IPv6 `/64` prefix. The full IP
  never reaches the hash and is never logged or stored.
- Raw IPs are **never written to the database** or to any log sink.

### Why no consent banner is required

The hash is pseudonymous (no durable client storage, no cookie, no cross-site linkage).
It expires with the daily salt. This satisfies the "pseudonymous telemetry" exemption
under the consent model already in place (`respect_dnt`, consent-gated analytics
tracking). No `hospeda_vid` cookie is set.

## Unique-visitor counts are approximate

Unique counts = `COUNT(DISTINCT visitorHash)` over the requested window. Known
limitations:

- A visitor on two devices or IPs counts as two unique visitors.
- Multiple clients sharing NAT may appear as fewer uniques than they are.
- Counts are a dashboard KPI, not a billing metric. The approximation is acceptable
  and consistent with the product analytics baseline.

## Bot filtering

The capture endpoint rejects requests whose `User-Agent` matches a bot denylist
(`bot|crawl|spider|preview|curl|wget`). Rejected requests receive a fake **202** so
crawlers get no signal. The `sendBeacon`-only write path (no GET, no form) is itself
a structural filter against naive crawlers.

## Retention

A nightly cron purges `entity_views`, `partner_logo_clicks`, `entity_interactions` and
`entity_favorite_activity` rows older than **120 days** (`WHERE <time column> < now() - interval
'120 days'`). This is the GDPR-lite data-minimization control. The widest panel window is 90 days,
which leaves 30 days of margin for a nightly run that did not happen (owner decision, 2026-11-16,
HOS-2256). The horizon was 95 days before that, so hashes now live 25 days longer. A daily rollup job
writes the monthly totals so the numbers outlive the fingerprints. No manual action is required; the
cron records each run via `recordCronRun`.

### Interaction rollups are final, or they are not trusted (HOS-2187)

The daily rollup also writes the CURRENT month, a month-to-date snapshot. A rollup counts as
**finalized** only when it was written after its month closed (`finalized_at` is set); a snapshot
has `finalized_at = NULL`. Readers (the provider contact total) and the purge use finalized rollups
ONLY: a month with just a snapshot is read from its raw rows and its raw rows are not purged, so the
switch at midnight on the 1st cannot turn yesterday's partial number into the permanent one.

Closing the loop, in order, every run:

1. **Catch-up.** The rollup cron finalizes ANY closed month that still has raw rows without a
   finalized rollup, not only the current and previous ones, so a cron that was down for days
   cannot leave history behind. A finalized month is never rewritten from partly purged raw rows.
2. **Rolled-up purge.** Rows older than 120 days are deleted when their (entity, kind, month) has a
   finalized rollup.
3. **Ceiling.** The purge job makes one last attempt to finalize every closed month, then deletes
   whatever is still older than 120 days even with no finalized rollup. The 120-day ceiling on
   `visitor_hash` wins over completeness. When that deletes rows it logs an error with Sentry capture
   (`Retention ceiling deleted entity_interactions rows that had no finalized rollup`), because those
   taps are gone from every total and somebody should look at why the rollup did not run.

## Listing interactions (HOS-2256)

The venue page also records what a visitor taps (phone, map, website, Instagram, ticket, WhatsApp)
in `entity_interactions`, through `POST /api/v1/public/interactions`. Same rules as views: no
cookie, no consent banner, daily salt, same bot filter, no raw IP. Two differences, on purpose:

- **A logged-in visitor is hashed like an anonymous one** (truncated IP + user agent), never as
  `user:<uuid>`. "Tapped this venue's phone" would otherwise identify a person with a contact
  intention. The table has no `is_authenticated` column.
- **The owner's own taps are dropped.** The endpoint reads the session only for that comparison.

Limit: copying a number without tapping it, or opening a link from the context menu, is not counted.

### Why the User-Agent stays in the fingerprint (HOS-2187)

The interaction hash is the views hash (`computeVisitorHash`): daily HMAC salt, truncated IP
(/24 or /64) and User-Agent, SHA-256 of the three, never stored raw and never reusable across days.
The User-Agent stays, and it is a tradeoff, not a free choice:

- **For keeping it:** without it, every visitor behind one /24 (a mobile carrier, a hotel, a campus
  NAT) is the same visitor, so their taps collapse into one per 30-minute bucket and the owner's
  numbers undercount badly. It also keeps interactions on the same convention as views, so the two
  stay comparable and there is no second fingerprint to audit.
- **Against it:** the User-Agent adds entropy, so the hash singles out a device more precisely than
  the truncated IP alone would, and an interaction is a stronger signal than a page view (it shows
  contact intent). The mitigations are the ones the views hash already relies on: the User-Agent is
  only an input of a salted one-way hash that rotates every UTC day, it is never stored or logged,
  and the hash is deleted with its row at 120 days. That limits the exposure; it does not remove it.

If the undercount behind shared networks is judged acceptable, dropping the User-Agent from this
hash alone is a one-line change in `routes/interactions/capture.ts`, at the cost of diverging from
views.

### Accommodations, experiences, favorites and providers (HOS-2187, HOS-920)

The same beacon now also records phone, website and WhatsApp taps on accommodation and experience
pages (the valid kind per vertical is closed in `INTERACTION_KINDS_BY_ENTITY_TYPE`). The server
refuses a tap on a channel the listing does not publish, and an anonymous tap on a signed-in-only
WhatsApp link. On a complex or hotel it also records which unit group was opened, or which one a
WhatsApp tap came from (`unit_group_id`, HOS-4128): the id of a listing's group, nothing about the
visitor. Two more things are recorded, both server-side and pseudonymous:

- **Favorite activity** (`entity_favorite_activity`): one row per successful save of a listing,
  written in the same transaction as the bookmark. The row holds `account_key =
  HMAC(secret, 'favorite-account:' || user_id)`, never the user id, so distinct accounts can be
  counted without naming anyone. Un-saving writes nothing, so "people who saved it this week"
  survives an undo. Monthly rollups keep calendar-month distinct counts only; a month's distinct
  count is never summed to answer a rolling window.
- **Provider contact attempts** (`entity_interactions`, `HOST_TRADE` + `PROVIDER_CONTACT_CLICK`):
  a signed-in directory viewer following an outbound contact link of a provider, written by the
  protected `POST /host-trades/{id}/contact-click`. The `visitor_hash` is an account key
  (`provider-contact-account` purpose), so the same viewer dedups within a 30-minute bucket and the
  favorite and contact keys cannot be joined. Only the provider who owns the listing reads the
  total, and it survives rollup and purge.

## Measurement mode (HOS-3216)

The platform has one switch, `analytics.trackingMode`, with two values:

- `consent` (default): Umami (pageviews, events, identify) only runs for visitors who accepted the `analytics` cookie category.
- `all`: Umami measures every visit, whatever the visitor chose, and `identify` links a signed-in visitor to the internal account id (never the email). There is no opt-out in this mode.

How it works:

- A SUPER_ADMIN changes it from the admin panel, Platform > Critical settings > "Measurement mode" (permission `analytics.trackingMode.manage`). An absent or invalid row means `consent`.
- The web reads it from `GET /api/v1/public/tracking-mode` (cached 30 s at the edge, 120 s in the browser). It fails closed: any error, timeout (2 s) or unknown value resolves to `consent`.
- The single web decision is `isAnalyticsAllowed()` in `apps/web/src/lib/analytics/tracking-mode.ts`: own `analytics` consent OR mode `all`. A guard (`analytics-permission.guard.test.ts`) keeps every other module from reading the consent directly.
- Pages never read the mode (they stay session-blind). The cookie banner and the cookies and privacy pages swap their wording in the browser: the server renders text true in both modes.

What does not change in `all`: session replays and heatmaps (the recorder) still require the visitor's consent; Cloudflare Web Analytics is unchanged; crash reporting and marketing categories stay consent-gated.

Every URL and referrer sent to Umami (pageview, event, identify) goes through `sanitizeTrackedUrl` via the tracker's `data-before-send` hook, which removes credential and PII query params and the URL fragment.

## What this is NOT

- Not a replacement for Umami. The existing `accommodation_viewed` analytics event
  continues firing unchanged (now to Umami, HOS-2119). Umami is the source of truth
  for product analytics and funnels; `entity_views` stays the source of the owner
  view/click counts and powers the dashboard KPI widgets (SPEC-155). Owner stats
  combine both (hybrid, see [ADR-037](../decisions/ADR-037-umami-over-posthog.md)).
- Not a billing metric. Never use view counts to gate entitlements or charge users.

## Related

- API routes: `apps/api/docs/route-architecture.md` § View Tracking Routes
- Analytics (Umami): [docs/analytics/README.md](../analytics/README.md)
- DB schema deviation: `packages/db/CLAUDE.md` § Lean append-only tables
- Cron system: `apps/api/docs/cron-system.md`
