---
title: Export accommodation availability as iCal
linear: HOS-2588
statusSource: linear
---

## Approved decisions (owner, 2026-12-06)

The owner approved the recommended option for every open decision:

1. Entitlement: `CAN_SYNC_EXTERNAL_CALENDAR` (same as import, Profesional and Premium).
2. Export only manual blocks (no imported dates, to avoid echoes).
3. Store only the token digest; a lost URL is regenerated.
4. Generate the feed on every poll, with ETag.

The "Decisions needed" section below is kept as the record of the options considered.

# Export accommodation availability as iCal

## Context

- Import already supports Airbnb and Booking iCal and Google Calendar connections (`apps/api/src/routes/accommodation/protected/calendarConnectIcal.ts:65-100`, `apps/api/src/routes/accommodation/protected/calendarConnectGoogle.ts:83-104`). Connect/sync is owner-scoped and gated by `CAN_SYNC_EXTERNAL_CALENDAR`; the production catalog grants it on the two accommodation tiers above Básico (`packages/db/src/migrations/0144_production_plan_catalog.sql:3-5`, `:32-34`, `:111`, `:143`). The calendar editor exposes an external-sync launcher (`apps/web/src/components/host/editor/CalendarSyncLauncher.client.tsx:3-12`, `:61-69`).
- Occupancy stores one date per accommodation and source, with source-scoped uniqueness (`packages/db/src/schemas/accommodation/accommodationOccupancy.dbschema.ts:25-42`, `:65-70`). The source enum distinguishes manual blocks from Google, Airbnb, Booking and other imports (`packages/schemas/src/enums/occupancy-source.enum.ts:9-22`). The protected calendar router registers import operations but no export management (`apps/api/src/routes/accommodation/protected/index.ts:154-182`).

## Goal

An eligible owner can subscribe an external calendar to a secret URL for one accommodation so blocks entered in Hospeda propagate when the external service polls it.

## Scope / Out of scope

- In: one active HTTPS feed per accommodation; create, copy at issuance, regenerate and revoke; generic busy dates only.
- Out: pushing changes to external providers, per-provider feeds, booking details, payment/reservation workflows, and changes to the import pipeline.

## Decisions needed

### Decision needed — Export entitlement

- Reuse `CAN_SYNC_EXTERNAL_CALENDAR`: aligns with import and current catalog; export and import cannot be sold separately.
- Reuse `CAN_USE_CALENDAR`: reaches manual-calendar owners; makes outbound sync available more broadly than inbound sync.
- **Recommendation:** match import. Use effective accommodation coverage and capability, not hardcoded plan slugs (`CLAUDE.md:246-254`, `:271-283`).

### Decision needed — Exported blocks

- Manual only: prevents direct re-export of imported dates; an external reservation will not propagate through Hospeda to a different platform.
- Manual plus imported: consolidates busy dates; a platform can receive its own blocks back, or two integrations can keep an obsolete block alive.
- **Recommendation:** manual only. Describe this explicitly in copy and test round trips; cross-platform relay requires provenance and loop suppression beyond this phase.

### Decision needed — Secret lifecycle and recovery

- Digest-only storage, reveal on create/rotate: minimizes exposure at rest; owners who lose the URL must rotate and reconnect consumers.
- Recoverable encrypted token, reveal to owner on demand: preserves subscriptions when a copy is lost; requires encryption/key management and expands the exposure surface.
- **Recommendation:** digest-only, with an explicit rotation warning and a separate revoke action.

### Decision needed — Freshness and caching

- Generate from current occupancy on each poll, private revalidation with ETag: immediate origin freshness and revocation; incurs a DB read per poll.
- Short server-side snapshot (e.g. five minutes) after authorization: reduces read/render load; can delay updates and requires invalidation.
- **Recommendation:** generate on poll. No shared cache; make provider polling delay explicit rather than promising an end-to-end sync interval.

## Design

- **Data model:** add singular `accommodation_calendar_export` (accommodation FK/unique key, unique token digest, issuance/rotation audit timestamps). Generate a high-entropy opaque token on the server; store only its digest. Create only on demand; rotate atomically. Bind to current owner or revoke on ownership transfer; always refuse deleted/archived listings and inactive coverage. Listing publication itself is not a prerequisite for this private owner workflow. Structural carril (`packages/db/src/migrations/`); no extras or seeded data to change (`CLAUDE.md:779-780`).
- **Protected:** `GET /api/v1/protected/accommodations/{id}/calendar-sync/export` (status only; same `calendar-sync` prefix as the import routes), `POST` at the same path (issue or rotate, returns full URL once), `DELETE` (idempotent revoke). Require ownership and `ACCOMMODATION_OCCUPANCY_MANAGE`; issue/rotate also require the live entitlement (declare it through `listingAccess` with `sectionTraits: ['externalSync']`, exactly as `connect-ical` does, so the trait key `CAN_SYNC_EXTERNAL_CALENDAR` stays the single gate), but status and revoke remain available after downgrade. All responses `private, no-store`. No admin route in Phase 1.
- **Public tier, secret required:** `GET /api/v1/public/calendar-exports/{token}.ics` (verify early that Hono matches a literal `.ics` suffix after a path param; if not, take the token with the suffix and strip it in the handler). Look up by digest; check listing eligibility and effective entitlement before responding, including before any `304`. Missing/invalid/revoked/ineligible all return the same non-cacheable `404`; transient backend errors are not empty successful feeds. Rate-limit without logging the token; redact the path in app, edge, access logs and monitoring. Serve `text/calendar; charset=utf-8`, private revalidation (`private, no-cache`), opaque content ETag and no indexing; explicitly bypass shared caches.
- **Feed:** RFC 5545 `VCALENDAR` with generic all-day `VEVENT`s for manual blocked dates from today through the next 365 calendar days (today inclusive, using the accommodation calendar's local date convention). Use one deterministic opaque UID per listing/date, stable timestamps while unchanged, and exclusive next-day `DTEND`. Example: blocking March 5 occupies March 5 only, ending March 6. Removing a date removes its event; an empty calendar is valid. No owner, guest, booking or source metadata.
- **Web:** add Export to the owner calendar client island next to import. Show status, copy-on-issue, revoke and confirmed regeneration. Keep URL out of HTML, island props and analytics; show generic instructions for Airbnb, Booking and Google. All `src/pages` stay session-blind (`CLAUDE.md:307-310`).
- **Configuration:** no new env var planned. If required during implementation, use registry, consumer schema, `.env.example`, docs, registry check and environment configuration/redeploy (`CLAUDE.md:703-719`); record rollout in Linear (`.specs/README.md:86-91`).

## Acceptance criteria

1. An entitled owner gets one copyable `.ics` URL per accommodation. Another owner cannot manage it; an ineligible owner cannot issue one.
2. A calendar client without a Hospeda session can fetch a valid URL, see manual dates only, and parse the exclusive end date. No contact or reservation data appears.
3. Unchanged valid requests can revalidate to `304`; adding or removing a block changes the next origin response without an import job.
4. Revocation, regeneration, ownership transfer and loss of coverage invalidate access on the next request, including conditional requests with an old ETag. Regeneration leaves exactly one valid URL.
5. Anonymous listing payloads, HTML and representative request logs contain no export token. An empty eligible feed is valid; invalid feeds never masquerade as empty eligible feeds.

## Test plan

- Unit: RFC serialization, stable UID/ETag, empty/deleted date, leap day and local date boundary; manual and imported rows for the same night.
- Integration: token state and concurrent rotation, owner/permission/coverage matrix, conditional GET after revocation, cache headers and redaction. Web: calendar island copy and confirm flow; run session-blind guard.

## Risks

- Anyone with the URL can read the blocks until revoked; clients may retain previously fetched data. External polling or event-removal behavior can lag and is not a booking guarantee.
- Importing a subscribed copy back into Hospeda can still leave an imported block after manual deletion. Document avoiding that topology; verify behavior in staging.

## Smoke needed

- **Local:** generate, parse, change and revoke a feed on a seeded test listing.
- **Staging:** subscribe test calendars in Airbnb, Booking and Google; verify add/remove on the next observed poll, with no double block or leaked token in logs. Record observed cadence separately from the origin contract.
- **Prod:** check a designated test feed and invalid token through the live edge; verify shared-cache bypass and sanitized telemetry. Never publish a real owner URL in evidence.

## Estimate

- Export record, digest lifecycle and migration — 0.5 day.
- Occupancy query and iCal serializer — 0.75 day.
- Route gates, conditional reads, redaction and integration tests — 1 day.
- Owner island, localized copy and browser checks — 0.75 day.
- Provider smoke and rollout checks — 0.5 day hands-on, plus polling wait.
