---
title: Experiences with more than one destination
linear: HOS-2640
statusSource: linear
created: 2026-12-20
type: feature
areas:
  - db
  - api
  - web
  - admin
smokeGates:
  - status-needs-smoke-staging
---

# Experiences with more than one destination

## Owner decisions (verbatim source: Linear comments)

- **D16 (19/12)**: many-to-many table with a primary flag. The primary destination is the
  experience's base ("sede"): detail page, breadcrumb and JSON-LD use it. The experience
  appears in the listing of EVERY one of its destinations. Creation still asks for ONE
  destination, which becomes the primary. Additional destinations are added from the
  owner editor. Existing experiences keep their current `destinationId` as primary.
- **20/12**: fixed cap of **5 destinations in total** (primary + up to 4 additional). Same
  for every plan. Not gated by billing, not sold separately.

## Data model

New table `r_experience_destination` (mould: `r_destination_point_of_interest`):

| column | type | notes |
|---|---|---|
| `experience_id` | uuid, FK `experiences.id` ON DELETE CASCADE | PK part |
| `destination_id` | uuid, FK `destinations.id` ON DELETE CASCADE | PK part |
| `is_primary` | boolean NOT NULL default false | at most one true per experience |
| `created_at` | timestamptz NOT NULL default now() | |

Indexes: PK `(experience_id, destination_id)`; `(destination_id)`; partial unique
`(experience_id) WHERE is_primary` (one primary per experience).

`experiences.destination_id` is **kept** as the denormalized primary (expand/contract:
it is NOT dropped in this release). Every existing reader (detail, breadcrumb, JSON-LD,
cards, discovery, sitemaps, admin) keeps reading it unchanged. It is the source of truth
for "which one is primary".

### Keeping the two in step (carril decision)

- **Migration SQL (carril 1)** creates the table and backfills one primary row per
  existing experience (`INSERT ... SELECT id, destination_id, true FROM experiences`).
  This is a structural backfill derived from the same release's own table, so it belongs in
  the SQL migration and not in a seed data-migration (no seed data changes, so the seed
  dual-write rule does not apply).
- **Extras (carril 2)** `069-hos2640-experience-destination.constraints.sql`, idempotent:
  - trigger `AFTER INSERT OR UPDATE OF destination_id ON experiences` mirrors the primary
    into the join table (demotes/removes the old primary row, promotes or inserts the new
    one). Any write path (service, seed, raw SQL) therefore stays consistent;
  - trigger `BEFORE INSERT ON r_experience_destination` enforces the **cap of 5 rows per
    experience** (locks the experience row to serialize concurrent inserts);
  - an idempotent reconcile `INSERT ... ON CONFLICT DO NOTHING` for rows created between
    the migration and the extras run.
- **Zod and service** enforce the same cap with a friendly error (the DB constraint is the
  backstop).

When the owner changes the primary (`destinationId`), the old primary is dropped from the
set (same as today: the experience moves). If the new primary was already an additional
one it is promoted, not duplicated.

## API contract

- Write field `additionalDestinationIds: string[]` (UUIDs, 0 to 4, no duplicates, must not
  contain the primary) accepted by owner update (`PATCH /protected/experiences/:id`), admin
  create/update. `undefined` leaves the set alone, `[]` clears all additional ones, a list
  replaces the additional set. Owner create does not accept it (D16: added from the editor).
  Violations answer 400 `VALIDATION_ERROR`; a destination that does not exist answers 400.
- Read field `additionalDestinations: {id, name, slug}[]` on the protected and admin
  single-experience reads (the editor needs it). The public detail does not expose it: the
  ficha stays the primary's.
- **Listing by destination** includes primary AND additional rows:
  `GET /public/experiences?destinationId=`, `GET /public/experiences/destination/:id`
  (and so the web destination page, AI search, map), plus the discovery queries
  (top-rated and similar-in-destination). The filter is an `EXISTS` over the join table
  built in `@repo/db` (`buildExperienceDestinationCondition`).
- The admin list `destinationId` filter keeps matching the PRIMARY destination only (it is a
  management view over the base; the public listings are the ones D16 widens).
- Sitemap and search reindex: experience URLs are per experience, not per destination, so
  the sitemap needs no change. The destination-listing cache is purged by the existing
  entity-change revalidation of the experience (and of the destinations it touches).
- No new route is needed: the additional set rides on the existing update routes, so
  route manifest and API-call registry are unchanged.

## Out of scope

- Dropping `experiences.destination_id` (contract step, a later release).
- Per-plan limits, billing, add-ons.
- Venues and accommodations.
- Showing additional destinations on the public ficha.

## Owner editor (web) and admin

- Web: new section "Destinos adicionales" in the experience editor listing (vanilla CSS /
  CSS Modules, i18n es/en/pt): shows the primary read-only with a hint, a list of the
  additional ones with remove buttons, and an add control (select of destinations not yet
  chosen) disabled at 5 total. Saves through the existing section PATCH.
- Admin: the experience edit form gets a multi-select for additional destinations.

## Acceptance criteria

1. Table, indexes, backfill and extras exist; `db:generate` produces nothing new.
2. Existing experiences have exactly one primary row equal to `destination_id`.
3. A 6th destination is rejected by Zod, by the service and by the DB trigger.
4. Public lists by destination include experiences whose additional destination matches.
5. Detail, breadcrumb and JSON-LD still use the primary.
6. Changing the primary through the owner PATCH keeps the join table consistent.
7. Owner editor adds and removes additional destinations; admin edit form too.
