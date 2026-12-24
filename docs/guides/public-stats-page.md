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
