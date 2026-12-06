---
title: Count contact clicks and favorites per listing
linear: HOS-2187
statusSource: linear
---

## Approved decisions (owner, 2026-12-06)

The owner approved the recommended option for every open decision:

1. Stats gated by `VIEW_ADVANCED_STATS`, no new keys.
2. Favorites: current total plus period activity, rolling 1/7/30 Argentine days.
3. HOS-920 ships together, counting the outbound link, never the dialog open.
4. Provider total in a new stats tab, the 4 channels summed; dependency on HOS-448 noted.

The "Decisions needed" section below is kept as the record of the options considered.

# Count contact clicks and favorites per listing

Also covers HOS-920, subject to the scope decision below.

## Context

- The analytics catalog's `contact_owner_*` events are form-related (`packages/analytics/src/catalog.ts:18-20`). Venue contact tracking already exists separately: HOS-2256 allows venue phone, map, website, Instagram, ticket and WhatsApp in `POST /api/v1/public/interactions` (`packages/schemas/src/entities/entityInteraction/entityInteraction.schema.ts:20-49`), with a client tracker on the venue detail page (`apps/web/src/pages/[lang]/comer-y-salir/[slug].astro:727-735`). HOS-2261 already exposes owner-only venue stats behind `view_advanced_stats` and shows the channel breakdown (`apps/api/src/routes/venue/protected/stats.ts:18-56`, gated by the route capability `view_advanced_stats`, `apps/web/src/components/venue/VenueListingStatsPanel.client.tsx:39-47`). Preserve those paths and their history.
- Views use `entity_views` and `entity_view_monthly_rollups`; the interaction pipeline already mirrors that design in `entity_interactions` and `entity_interaction_monthly_rollups`, with rollup before 120-day purge (`packages/db/src/schemas/entity-view/entity_view.dbschema.ts:27`, `packages/db/src/schemas/entity-view/entity_view_monthly_rollup.dbschema.ts:61`, `packages/db/src/schemas/entity-interaction/entity_interaction_monthly_rollup.dbschema.ts:4-32`, `apps/api/src/cron/jobs/entity-views-purge.job.ts:26-29`, `:87-94`). `EntityViewService` already joins venue views and interaction counts (`packages/service-core/src/services/entityView/entityView.service.ts:1162-1225`).
- MCP `get_listing_stats` supports the three verticals but currently returns favorites only for accommodations, as a current count rather than a period metric (`apps/api/src/mcp/tools/listing/get-listing-stats.ts:272`, `:287-342`). `UserBookmarkService` already provides a count by entity (`packages/service-core/src/services/userBookmark/userBookmark.service.ts:359-383`).
- HOS-920: `TradeCard` uses `ProviderContactButton`; opening its dialog and following its resolved contact link are distinct actions, neither currently tracked there (`apps/web/src/components/host/host-trades/TradeCard.tsx:189-195`, `apps/web/src/components/host/host-trades/ProviderContactButton.tsx:22-48`, `apps/web/src/components/host/host-trades/resolve-provider-contact.ts:41-54`).

## Goal

As a listing owner, see how often people tapped each contact channel or saved my accommodation, venue or experience, for the same period in the panel and in MCP. A directory provider sees only their own total contact attempts.

## Scope / Out of scope

- In: WhatsApp, phone and website everywhere those links exist; retain the existing venue-only channels; new favorite activity and current favorite counts in all three verticals. Clicks are attempts, not proof of contact.
- Out: adding contact channels where unavailable, new PostHog events, collecting destinations or messages, exposing visitor identities, cross-listing reports, or reconstructing missing history.

## Decisions needed

### Decision needed — Stats entitlement

- Existing `VIEW_ADVANCED_STATS`: consistent with venue clicks and MCP favorites; owners on a basic stats plan will not see these totals.
- Existing `VIEW_BASIC_STATS`: broader access; devalues advanced stats and changes the current venue gate.
- **Recommendation:** advanced; capture independently of the owner's entitlement. No new entitlement or limit key (`packages/schemas/src/catalog/key-enums.ts:9-10`, `apps/api/src/mcp/tools/listing/stats-entitlement.ts:49-66`).

### Decision needed — Favorite definition and reporting windows

- Current saves plus distinct users who successfully saved in the selected window: keeps the existing snapshot and gives useful trends; needs a server-side activity record and a coverage date.
- Current saves only, filtered by bookmark creation date: simpler; un-saves erase history and re-saves can be misdated.
- **Recommendation:** snapshot plus period activity. Use rolling 1/7/30 Argentina calendar days including today; preserve existing venue/MCP 90-day support. A save later undone still counts as activity; it no longer counts in the snapshot.

### Decision needed — HOS-920 delivery and counting point

- Deliver with this feature via the shared interaction storage and rollup, counting the outbound anchor: reuses dedup and measures a contact attempt; does not count dialog views or manual copying.
- Follow-up with the same primitives: keeps listing rollout smaller; providers wait for their total and a separate integration pass.
- **Recommendation:** deliver together, with a protected producer for the directory; count outbound links, including the equivalent action on provider detail, never just opening the dialog.

### Decision needed — Provider stats placement and channels (HOS-920)

- New "Estadisticas" tab in the existing provider panel `/mi-cuenta/proveedor` (today Ficha, Usos, Valoraciones, QR): discoverable once the panel is; HOS-448 says the panel is not in any menu, so the number stays hard to find until that is fixed.
- Show it only in the provider's own card/profile header: smaller, but no new tab.
- Provider contact may be phone, WhatsApp, web or email (`resolve-provider-contact.ts`): count all four as "contact attempts", or only phone/WhatsApp/web as in the listing scope.
- **Recommendation:** new tab, count all four channels as one total, and note the HOS-448 dependency in the issue.

## Design

- **Data:** widen `TRACKABLE_INTERACTION_ENTITY_TYPES` (today `[VENUE]` only, `entityInteraction.schema.ts:15`) and `INTERACTION_KINDS_BY_ENTITY_TYPE` for `ACCOMMODATION` and `EXPERIENCE`, and use existing click kinds. `EntityInteractionService.capture` is venue-specific today (venue lookup and owner-self-tap drop, `packages/service-core/src/services/entityInteraction/entityInteraction.service.ts:139`) and the web beacon hardcodes `entityType: 'VENUE'` (`apps/web/src/lib/analytics/interaction-capture.ts:23`); both must become per-vertical (publicly-visible check and owner lookup for each vertical). Add server-only favorite activity and, if in scope, a provider-contact kind scoped to `HOST_TRADE` (existing entity type, `packages/schemas/src/enums/entity-type.enum.ts:52`). These are event kinds, not catalog keys. Widen the existing kind enum and add any ordinary indexes in the structural carril; adjust event-id constraints only if needed in the extras carril (`packages/db/src/migrations/extras/059-hos2256-entity-interaction-event-id.constraints.sql:1`, `CLAUDE.md:779-780`). No data backfill, seed change or env var planned.
- **Public capture:** extend `POST /api/v1/public/interactions`; never accept favorites or provider counts here. Validate listing is publicly visible and channel is offered; require a signed-in viewer for a signed-in-only WhatsApp link (coordinate HOS-2709). Keep existing bot filter, server-derived visitor hash (IP + user agent, never the user id) and rate limits (`apps/api/src/routes/interactions/capture.ts:52-124`); aggregate one count per listing/channel/visitor/30-minute bucket, as in `packages/db/src/models/entity-interaction/entity-interaction.model.ts:229-236`. Preserve event validation for venue tickets. Record neither destination nor raw IP in metric rows.
- **Favorite write:** use the existing protected bookmark mutation for all three entity types. Record only successful transitions to saved, transactionally, including restores; duplicate requests or moving collections do not count. Use a server-derived pseudonymous account key, dedupe each account/listing within each displayed period, and keep current distinct active saves from the bookmark read model. Raw activity lasts 120 days; month rollups can retain calendar-month distinct counts but must never be summed to answer a rolling distinct window.
- **Protected reads:** extend venue `GET /api/v1/protected/venues/{id}/stats` additively, and add matching `/{id}/stats` under protected accommodations and experiences. One shared owner-scoped metrics reader feeds the panel and MCP, using effective advanced stats for the listing vertical. Return period totals per channel, daily breakdown, favorite activity and current saves plus measurement start; zeros only for observed periods. Keep existing fields/default windows; add MCP `1d` and an additive engagement block. Omit gated data explicitly; foreign listings remain not found. No admin routes or public reads.
- **HOS-920:** proposed protected `POST /api/v1/protected/host-trades/{id}/contact-click` accepts eligible directory viewers only; check active provider, exclude self-clicks, dedupe a server-derived account key per provider per 30-minute bucket, and rate-limit. Proposed protected `GET /api/v1/protected/host-trades/mine/contact-stats` returns only lifetime-to-date accepted taps since rollout, bound to `ownerUserId` (`packages/db/src/schemas/host-trade/host_trade.dbschema.ts:88`). Sum finalized monthly aggregates and only the raw range not covered by them; ensure rollup succeeds before purging covered rows.
- **Web:** reuse `interaction-capture.ts:30-45` under `apps/web/src/lib/analytics/` and mark contact anchors in shared detail, panel and mobile dock surfaces; emit once per actual activation, including keyboard. Use `sendBeacon` or nonblocking keepalive POST with auth/CSRF as appropriate; never wait for analytics, change the destination, or redirect for tracking. Capture via client code; owner/provider charts fetch private uncached data in client islands (`CLAUDE.md:307-310`).

## Acceptance criteria

1. One tap on each offered contact channel on each vertical opens the original target and registers one eligible event. Existing venue data and map/Instagram/ticket tracking remain intact; repeat taps in one bucket count once per channel.
2. Invalid target/kind pairs, bots, fabricated favorite requests and unsigned taps for signed-in-only WhatsApp do not increase totals. An offline beacon does not prevent navigation.
3. A successful save increases activity and the active snapshot; a duplicate or collection move does not. Removing it reduces the snapshot but preserves period activity. One account that re-saves within the same period counts once.
4. For equivalent windows, the owning user's panel and MCP show matching listing, channel and favorite totals across all three verticals. Other users see none; missing entitlement and pre-tracking days are distinguishable from zero.
5. If HOS-920 ships here, repeated provider taps within a bucket count once for an eligible viewer; self-clicks and dialog opens count zero. Only the provider owner sees the total, which survives rollup and purge without a jump or drop.

## Test plan

- Unit/integration: channel matrix, bot and ownership refusals, fixed timestamps around half-hour and Argentina-day boundaries, multi-period favorite dedup, duplicate or rolled-back bookmark writes, rollup/purge idempotence. Extend venue route/model tests and MCP stats/cross-user tests.
- Browser: contact actions in the desktop and mobile dock, beacon failure, favorite undo, panel/period parity, directory dialog versus outbound link and session-blind guard.

## Risks

- Anonymous counts are estimates; privacy tools, bot filtering and dedup can undercount. Label contact attempts and measurement start. Never change historical venue counts merely to normalize new telemetry.
- Instrumenting both the delegated tracker and an anchor handler can double-write. Use one emitter per surface and verify raw writes as well as deduped totals.

## Smoke needed

- **Local:** known click/favorite fixtures for three verticals and provider; compare raw rows, panel and MCP.
- **Staging:** real-device navigation under slow network; owner vs non-owner and plan matrix; verify rollup boundary and provider total.
- **Prod:** designated fixtures only; compare one known tap per vertical, check venue totals remain available and monitor capture errors/volume.

## Estimate

- Interaction schemas, capture gates and DB changes — 1 day.
- Client capture in listing surfaces (3 verticals, desktop and mobile dock) and venue regression — 1.5 days (the 1 day in the draft was tight).
- Bookmark activity, snapshot and boundary tests — 1 day.
- Shared stats reader and protected endpoints — 1 day.
- Owner panel and MCP parity — 1 day each.
- HOS-920 capture/rollup — 1 day; provider panel (new stats tab in `/mi-cuenta/proveedor`, HOS-920 says none exists today) and test — 1 day.
- Cross-vertical smoke and rollout checks — 0.5 day.
