# Public stats page (HOS-3217)

`/{lang}/estadisticas/` shows platform figures (visitors, origin, listings, inquiries) to
prospective advertisers. It is **unlisted**: `noindex,nofollow`, out of the sitemap, not linked from
the site, no Umami tag, `Referrer-Policy: no-referrer`. It is not `Disallow`ed in `robots.txt`
(a crawler must be able to read the `noindex`).

## How the numbers get there

1. The cron `public-stats-snapshot` (02:50 Buenos Aires, before the 03:30 `entity-views-purge`)
   composes **28 rows per day**: 4 scopes (`all`, `accommodation`, `venue`, `experience`) x 7
   preset ranges (`yesterday`, `last7d`, `last30d`, `thisMonth`, `lastMonth`, `last12m`,
   `thisYear`), relative to the last full market day (`America/Argentina/Buenos_Aires`).
2. Umami is asked for each range window directly (never summing daily rows: unique visitors do not
   add up). The DB supplies listings, inquiries, contact clicks, reviews and the top lists.
3. The 28 rows are written in ONE transaction. If Umami fails after 2 retries, **nothing** is
   written, the previous snapshot stays in force and the cron run is reported failed.
4. After a successful write, rows older than 35 days are purged.
5. The public endpoint `GET /api/v1/public/stats-snapshot?range=` reads the latest stored rows and
   applies the admin config **at read time**. Raw exact values are always what is stored.

Windows up to 100 days read the raw telemetry tables; longer ones align to whole calendar months
and use finalized monthly rollups where they exist (marked `granularity: "month"`).

## Admin control

`Platform > General settings > Public stats` (permission `ANALYTICS_TRACKING_MODE_MANAGE`), stored in
`platform_settings` key `analytics.publicStats`:

- per metric: **visible** and **minimum**; a metric with no entry is hidden (fail closed);
- **hide below minimum** (compared with the already rounded value) and **round values**
  (two significant figures, floored; under 100 stays exact);
- a live **preview** of the unsaved config (same policy function as the public endpoint);
- the date of the latest snapshot, with a warning when it is more than 2 days old.

A change reaches the public page within about a minute (30 s edge + 30 s browser). The endpoint
is excluded from the server-side response cache (`NO_CACHE_ENDPOINTS`) because it shares the
`/api/v1/public/stats` prefix, which is cached, and the cache matches by `startsWith`.

## When there is no snapshot

The endpoint answers `200 { snapshotDate: null, scopes: {} }` and the page shows its empty state.
This is the state before the first cron run, and after a long Umami outage (the page keeps the
last good snapshot, so it does not empty by itself within the 35-day retention).

Checking: admin page shows the date; `hops logs api` for `Public stats snapshot`; run the cron from
the admin cron screen with **dry run** to compose without writing.

## Smoke checklist (staging, needs real Umami)

These were NOT measured before merging (the Umami credentials were not available to the author).
The code is defensive about each one; confirm them on staging:

1. Per-vertical filter: `path=c./<segment>/` (see `.specs/HOS-3217-public-stats-page/docs/umami-measurements.md`).
2. Region value format (`AR-X` expected) and that provinces resolve to names.
3. Referrer breakdown present (channels are classified in code from it).
4. Series shape (`pageviews` + `sessions`) and that the bucket labels match the range.
5. That `/presentacion/<vertical>/` pages do not inflate the vertical visitor counts.
6. A manual run of the cron writes 28 rows; a forced Umami failure writes none.

## Detailed mode: personal links (HOS-3217 F2)

An admin with `ANALYTICS_TRACKING_MODE_MANAGE` issues a personal link per prospective
client from **Plataforma > Métricas > Enlaces** (`/plataforma/estadisticas-publicas/enlaces`).

- **Issuing.** Label (the client), validity 7, 30 (default), 90 or 180 days, and the page
  language. The full link is shown once, with a copy button. Only the SHA-256 of the token
  and its last 4 characters are stored, so a lost link cannot be recovered: issue a new one.
- **The link** is `/{lang}/estadisticas/#acceso=<token>`. The token rides in the URL
  **fragment**, not the query: a fragment is never sent to the server, Cloudflare or a
  Referer, so it stays out of access logs. A `?acceso=` query is not a link and is ignored.
- **Opening.** A synchronous script in the page head takes the token out of the address bar
  and hands it to the island, which exchanges it for a session with
  `POST /api/v1/public/stats-access/session`. The token is stored nowhere (no
  `sessionStorage`, no cookie): reloading the tab needs the link again.
- **Detailed mode** shows exact values (no minimums, no rounding), extra breakdowns and a free
  date range of up to 366 days. Each query is `POST /api/v1/public/stats-access/query` and is
  computed live from Umami and the DB, with `Cache-Control: private, no-store`. A 60 s
  in-process cache and a concurrency limit of 2 protect Umami.
- **Refusals.** An unknown, expired or revoked token answers one identical 404 with the same
  work behind it. A bad body is 400, Umami down is 503, more than 20 requests a minute is 429.
- **Revoking** is immediate (`POST /api/v1/admin/public-stats/links/{id}/revoke`). The list
  shows the state, the first and last opening and the number of openings (counted at most
  once every 10 minutes).
- **The token never reaches** logs (the logger redacts `hst_...`), Sentry (breadcrumbs, spans
  and request URLs are scrubbed, and replay is off on this page) or Umami (the page loads no
  tag and the sanitizer drops `acceso`).
- **Pages list** in detailed mode only shows public sections (allowlist in
  `public-stats-paths.ts`); private routes, token-like segments and queries are dropped before
  ranking.
