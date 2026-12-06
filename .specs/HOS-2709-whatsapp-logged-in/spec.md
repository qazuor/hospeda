---
title: Show listing WhatsApp to signed-in tourists
linear: HOS-2709
statusSource: linear
---

## Approved decisions (owner, 2026-12-06)

The owner approved the recommended option for every open decision:

1. Venues with a number and undefined visibility are enabled; count the rows before deploy.
2. Old `CAN_CONTACT_WHATSAPP_*` keys removed from marketed plans; definitions kept.
3. Numbers already loaded on accommodations and experiences: notify owners first, then activate.

The "Decisions needed" section below is kept as the record of the options considered.

# Show listing WhatsApp to signed-in tourists

## Context

- Accommodation (HOS-19): the protected number read checks publication and the viewer's effective WhatsApp display/direct grants, and returns `number`, `entitled` and `direct`; public data has an owner-derived `hasWhatsapp` flag (`apps/api/src/routes/accommodation/protected/getWhatsApp.ts:25-40`, `:89-120`, `apps/api/src/utils/entitlement-filter.ts:32-42`, `:165-166`).
- Venue (HOS-2256/HOS-2557): the visibility enum allows `PUBLIC` / `LOGGED_IN_ONLY`; public mode serializes the number while the logged-in mode uses a protected endpoint. Saving a first number defaults to `PUBLIC`, and seed data-migration 0190 previously backfilled that default (`packages/db/src/migrations/0234_hos2256_venue_whatsapp_visibility.sql:1-2`, `packages/service-core/src/services/venue/venue.whatsapp.ts:49-99`, `apps/api/src/routes/venue/protected/getWhatsapp.ts:49-57`, `packages/seed/src/data-migrations/0190-hos-2557-venue-whatsapp-public-default.ts:69-79`).
- Experience: public `contactInfo` explicitly excludes WhatsApp, while its protected schema already uses the broader stored contact shape (`packages/schemas/src/entities/experience/experience.access.schema.ts:54-91`, `:401-404`).
- Tourist benefits are derived from catalog rows; comparison has separate display/direct rows and the benefits builder prefers direct when both are present (`apps/web/src/components/billing/plan-comparison-rows.ts:149-159`, `apps/web/src/lib/billing/tourist-plan-benefits.ts:87-97`).

## Goal

Implement the 29 November 2026 owner decision: any signed-in tourist, free or VIP, can use the configured owner WhatsApp on a public accommodation, venue or experience. Anonymous visitors never receive the number. VIP loses the exclusive benefit and venues lose the public option.

## Scope / Out of scope

- In: dedicated protected contact reads, shared client contact UX, owner editing, former public venue data migration and catalog-driven plan guide/VIP copy.
- Out: changes to phone/email policy or inquiry forms, replacing VIP perks, and new WhatsApp settings or paid gates.

## Decisions needed

### Decision needed — Existing venues with a number and unset visibility

- Treat a valid configured number as enabled for signed-in visitors: one consistent rule; previously hidden numbers on anomalous unset rows become available after login.
- Keep existing unset rows hidden until owners re-save: avoids newly exposing those rows; creates a venue-only exception and delays consistent behavior.
- **Recommendation:** use the common rule, count such rows before deploy and notify affected owners if any exist. Removing the configured WhatsApp number is how owners opt out in all three verticals. Former `PUBLIC` rows migrate regardless.

### Decision needed — Lifecycle of legacy WhatsApp catalog keys

- Remove the benefit from new/currently marketed versions and benefits projections, retain historical definitions for compatibility: preserves historical snapshots but requires guarding against stale marketing claims.
- Retire definitions immediately across all versions: simpler end state; risks breaking catalog consumers and historic subscriptions and requires an audit/migration beyond this release.
- **Recommendation:** stop using both keys to authorize contact immediately and remove both perks from marketed versions, keeping historic definitions until consumers can be retired. No new keys. Existing definitions are `CAN_CONTACT_WHATSAPP_DISPLAY` and `CAN_CONTACT_WHATSAPP_DIRECT` (`packages/schemas/src/catalog/key-enums.ts:20-21`).

### Decision needed — Numbers already stored on accommodations and experiences

- Show them to signed-in tourists from deploy day: one rule, no owner action; accommodation owners entered the number expecting only VIP tourists to see it, and experience owners may have entered one that was never shown (HOS-363), so exposure grows overnight.
- Notify owners first (email/in-app notice, with a few days before the switch): fair warning; delays the rollout and needs a notification.
- **Recommendation:** notify owners, then switch; count affected listings per vertical before deploy. Owners opt out by removing the number.

## Design

- **Protected:** keep `GET /api/v1/protected/accommodations/{id}/whatsapp` and `/api/v1/protected/venues/{id}/whatsapp`; add `/api/v1/protected/experiences/{id}/whatsapp`. Use one service policy: authenticated account, publicly visible non-deleted listing, valid normalized configured number. No role, VIP or owner plan checks beyond normal public listing eligibility (`CLAUDE.md:271-289`). Anonymous gets `401`; nonpublic/missing gets `404`; published with no number returns `{ number: null }`. Use `private, no-store` on successes and errors; no shared cache or number in logs. If existing accommodation client needs its response flags during rollout, derive them from the new rule temporarily, never from entitlements. Rate-limit reads. No new admin route; preserve normal editor permission boundaries.
- **Public:** no WhatsApp recipient in any public detail/list response, derived link, serialized island prop, HTML, SEO/JSON-LD or shared cache. Allow only `hasWhatsapp` or a number-free compatibility marker. Audit raw contact and social projections, plus explicit WhatsApp links/numbers in curated public copy; remove known duplicates presented as WhatsApp without changing phone/email policy. Remove the venue public serializer branch irrespective of stored mode; schema variants may remain readable for historic compatibility but must not be emitted.
- **Web:** use a shared contact client island/hook for inline contact, panel and mobile dock: resolve session after hydration and fetch from the protected endpoint, passing only listing ID/vertical and the safe availability flag at SSR. Guests see a sign-in affordance when configured, never a number; signed-in users see the direct link once verified. Clear state on sign-out/listing change, fail closed and drop stale responses. Keep existing venue click tracking on actual outbound taps and coordinate HOS-2187 for the other two verticals. Maintain the session-blind guard (`CLAUDE.md:307-310`).
- **Editor/data:** keep `contactInfo.whatsapp`; allow experience owners to set/clear it via the owned editor path and never expose it in the experience public schema. Remove venue visibility selector in web/admin; during compatibility normalize legacy write attempts to `LOGGED_IN_ONLY` if number present, never accept them as public. Add a numbered idempotent data migration with `meta.requiresColumns` that updates all `PUBLIC` venues to `LOGGED_IN_ONLY` and normalizes configured unset rows if selected. Leave the column/enum in Phase 1; any later removal is an N+1 structural contract under `packages/db/src/migrations/` (`CLAUDE.md:779`). Update current baseline writer/default and affected deterministic fixtures (including curated copies where changed) in the same PR; fresh and live converge via the new data migration, never by editing applied migrations (`CLAUDE.md:780`).
- **Catalog and copy:** update plan-guide comparisons, tourist VIP highlights and localized summaries to remove exclusivity, using the effective published catalog rather than new hardcoded plan/label conditions. Apply current plan-version publishing flow to affected entries; keep historical versions parseable. Use the code key registry and current baseline plus numbered migration for any affected live seed data (`CLAUDE.md:246-254`, `:779-780`). Explain the common sign-in rule as general contact help, outside paid benefits. No env var planned.
- **Rollout:** deploy fail-closed serializers/readers and writers before or alongside the numbered migration. Purge old public API, HTML and edge cache variants plus plan-catalog/copy caches; verify a warmed former-public venue as guest. Rollback must keep number stripping and must not restore public venue values.

## Acceptance criteria

1. A free and a VIP account each get the same valid number/link for configured published listings of all three verticals. Guests get no number/link; unconfigured or non-public listings cannot yield a number.
2. For a warmed former-public venue, anonymous and authenticated public payloads, HTML, JSON-LD and client props contain no WhatsApp recipient. Only the protected response reveals it, and that response is `private, no-store`.
3. On sign-out or listing change the client removes the old link, even if an earlier fetch completes afterwards. The inline UI, contact panel and mobile dock implement the same rule.
4. Fresh and upgraded databases converge: no `PUBLIC` venue remains after migration, rerunning is safe, legacy writes cannot restore public mode, and removing a number removes the CTA. The experience owner can set/clear the number without public leakage.
5. Current plan guide, comparison and VIP benefits do not advertise direct WhatsApp as a paid perk in any supported locale. Other channels and inquiry forms behave as before.

## Test plan

- Route/service matrix: guest/free/VIP × three verticals × published, absent number, archived/deleted; assert response bodies and caching on success and errors. Guard detail/list projections, HTML and structured data with a distinctive fixture number.
- Data: disposable upgraded and fresh DBs; include public, logged-in, unset, absent-number rows and stale legacy writer; verify idempotence, migration counts and catalog targets. Browser: warmed-cache guest/free/VIP and sign-out race, all three placement surfaces, unchanged phone/email/forms; run session-blind guard and catalog-driven copy tests.

## Risks

- Edge or old app workers may still serve historical public numbers; privacy-safe rollback, cache purge and warm-origin/edge checks are release gates. Previously downloaded copies cannot be retracted.
- Legacy consumers may expect the public venue number or accommodation VIP flags. Keep compatible shape only where it cannot disclose a number, and check release ordering of API/web.

## Smoke needed

- **Local:** fresh and migrated venue rows; three-vertical guest/free/VIP matrix with both cold and warmed responses.
- **Staging:** rehearse old public cache + purge, client sign-out, edit/clear and localized plan guide on preview and real mobile dock.
- **Prod:** after deploy/migration and purge, sample formerly public test venues from a logged-out edge path and verify free-account contact in each vertical; verify public catalog/copy convergence and zero remaining `PUBLIC` rows without recording numbers.

## Estimate

- Shared policy and protected endpoints — 1 day.
- Public serializers, cache regression and leak guards — 1 day.
- Shared client contact and all placements — 1 day.
- Owner editor/write compatibility — 1 day.
- Venue baseline and data migration (next free number in `packages/seed/src/data-migrations/`) — 0.75 day.
- Catalog publishing, localized plan copy and tests — 1 day.
- Environment smoke and rollback rehearsal — 0.75 day.
