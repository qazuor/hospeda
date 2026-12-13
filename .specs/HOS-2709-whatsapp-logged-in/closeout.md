---
title: HOS-2709 closeout and rollout gates
linear: HOS-2709
statusSource: linear
---

# HOS-2709 rollout gates (owner checklist)

These steps are operational and are NOT implemented in code. Run them in order. No
notification code was written: the owner notice is sent by hand.

Context: any signed-in account reads a listing's WhatsApp number from a per-user
protected endpoint; anonymous visitors never do. Owners opt out by removing the
number. The migrations that ship with this change are `0204` (venue visibility
column), `0205` (Tourist VIP version without the WhatsApp perk) and `0206` (a
curated example FAQ without a phone number).

## 1. Count the affected listings (before deploy, read only)

Run against the target environment with `hops psql --target=<staging|prod>` (the hops
on the VPS, over ssh). Record the counts on the Linear issue, without the numbers
themselves.

```sql
-- Venues whose number is now readable by signed-in accounts, by what they had chosen.
SELECT coalesce(whatsapp_visibility::text, 'UNSET') AS choice, count(*) AS venues
FROM venues
WHERE deleted_at IS NULL
  AND publication_status = 'PUBLISHED'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> ''
GROUP BY 1
ORDER BY 1;

-- Venues whose stored mode is PUBLIC (any status, with or without a number).
SELECT count(*) AS public_mode_venues
FROM venues
WHERE deleted_at IS NULL AND whatsapp_visibility = 'PUBLIC';

-- Venues that actually exposed a number to guests: published, PUBLIC, number set.
SELECT count(*) AS former_public_venues_exposed
FROM venues
WHERE deleted_at IS NULL
  AND publication_status = 'PUBLISHED'
  AND whatsapp_visibility = 'PUBLIC'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> '';

-- Accommodations with a number: it was gated to VIP tourists and is now open to any account.
SELECT count(*) AS accommodations
FROM accommodations
WHERE deleted_at IS NULL
  AND publication_status = 'PUBLISHED'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> '';

-- Experiences with a number: it was never shown (HOS-363) and now will be.
SELECT count(*) AS experiences
FROM experiences
WHERE deleted_at IS NULL
  AND publication_status = 'PUBLISHED'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> '';

-- Owners to notify (distinct, per vertical).
SELECT 'venue' AS vertical, count(DISTINCT owner_id) AS owners
FROM venues
WHERE deleted_at IS NULL AND publication_status = 'PUBLISHED'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> ''
UNION ALL
SELECT 'accommodation', count(DISTINCT owner_id)
FROM accommodations
WHERE deleted_at IS NULL AND publication_status = 'PUBLISHED'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> ''
UNION ALL
SELECT 'experience', count(DISTINCT owner_id)
FROM experiences
WHERE deleted_at IS NULL AND publication_status = 'PUBLISHED'
  AND coalesce(btrim(contact_info->>'whatsapp'), '') <> '';
```

Note: an empty `hops psql` output is a swallowed error, not "zero rows". Check that
each statement printed a header.

- [ ] Counts recorded on the issue (venues by choice, former PUBLIC, accommodations,
      experiences, owners per vertical).

## 2. Notify owners, then activate

The owner decision is to notify first and switch after a few days.

- [ ] Send the notice to the owners counted above (email or in-app, by hand). Say
      that any signed-in account will see the WhatsApp number on their listing, that
      guests will not, and that removing the number from the listing editor turns it off.
- [ ] Wait the agreed days.
- [ ] Only then deploy the API and web to the target environment.

## 3. Deploy order

- [ ] Deploy API first (or together with web). The serializers and readers strip the
      structured WhatsApp fields before the data migrations matter.
- [ ] Free text is NOT covered by the serializers: run data migration `0206` (the La
      Parrilla FAQ) and purge the public caches BEFORE signing off guest privacy.
- [ ] Run, in this order: `db:migrate`, `db:apply-extras`, `db:seed:migrate`
      (applies `0204`, `0205`, `0206`).
- [ ] Confirm the ledger shows the three migrations applied, and the count query
      "Venues stored as PUBLIC" above returns 0.

## 4. Purge caches (privacy gate)

Old public API, HTML and edge variants may still carry a former PUBLIC venue number.

- [ ] Purge the public API response cache and the Cloudflare edge cache for the venue
      detail and list URLs (`/comer-y-salir/*` and the public venue API paths).
- [ ] Purge the plan catalog and plan guide caches so the VIP copy converges
      (`/planes/turistas/*`, `/funcionalidades/viajeros/*`, the plan catalog API).
- [ ] From a logged-out client, fetch a formerly PUBLIC venue page and its public API
      payload and confirm neither contains the number (HTML, JSON-LD, props).
- [ ] Rollback rule: a rollback must keep number stripping. Never restore PUBLIC
      venue values.

## 5. Smoke

- [ ] Local: guest, free and VIP accounts on a published listing of each vertical.
- [ ] Staging: sign-out race, edit and clear the number, localized plan guide, mobile dock.
- [ ] Prod: after deploy and purge, sample a formerly PUBLIC venue as a guest, and
      confirm a free account gets the link in each vertical.

## Free text typed by owners

A listing owner can still type a phone number into free text (description, FAQ
answers). That cannot be policed in general and is not blocked by this change. Only
the curated example FAQ was cleaned (`0206`).
