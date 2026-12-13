---
title: Emit trial.reopened to integrations and key trial.ended per cycle
linear: HOS-2983
statusSource: linear
created: 2026-12-11
type: feature
areas:
  - api
  - billing
  - db
smoke:
  - staging
---

# Emit `trial.reopened` to integrations and key `trial.ended` per cycle

## 1. Summary

HOS-2966 added transition T9: an admin reopens an expired trial (`TRIAL_EXPIRED →
TRIAL_ACTIVE`). The outbound integration outbox of HOS-2780 cannot see it, so a consumer
such as the CRM thinks the trial "ended once and never came back". This spec:

- adds a new integration event, `trial.reopened`;
- makes the `trial.ended` natural key unique per trial cycle, so the second expiry of a
  reopened trial is no longer dropped as a duplicate.

The owner chose this on 2026-12-11 (option 1 on HOS-2983).

## 2. Problem

`packages/service-core/src/services/integration/translators/translate-trial-fact.ts` has
two gaps:

1. **The reopen is never emitted.** On an UPDATE, line 47 returns `[]` whenever the
   previous status is not `TRIAL_ACTIVE`. T9 starts from `TRIAL_EXPIRED`, so it produces
   no event.
2. **The second expiry is dropped.** `trial.ended` uses the natural key
   `trial.ended:${trialId}` (line 56). `integration_event.natural_key` is unique
   (`integration_event_natural_key_unique`), and `insert-integration-events.ts:249`
   inserts with `onConflictDoNothing`. A reopened trial that expires again builds the same
   key as its first expiry, so the second `trial.ended` is silently discarded.

From the outside, the reopened trial stays ended forever. Any listing republished by the
reopen looks to the CRM like it was republished with no trial.

## 3. Goals

- G-1: A reopen (T9) emits exactly one `trial.reopened` event.
- G-2: Every cycle of a trial (first run, or a run after a reopen) that ends emits its own
  `trial.ended`.
- G-3: Live translation and backfill both stay idempotent. Replaying the same fact never
  emits twice.

## 4. Non-goals

- No change to `trial.started` or `trial.extended`. `trial.extended` already keys per
  `endsAt`.
- No new contract version. Adding a type is additive (`integration-event-types.ts`
  header), and the `trial.ended` payload does not change.
- No backfill of historical reopens. The only reopens so far were done by SQL in prod
  (2026-12-10), and prod has no integration outbox yet (see §5).
- No change to the trial machine, the admin action or the summary (all HOS-2966).

## 5. Current baseline

- The catalog is `INTEGRATION_EVENT_TYPES` in
  `packages/schemas/src/integration/integration-event-types.ts`, 17 types. Two DB CHECK
  constraints are generated from it:
  - `integration_event_type_check`
    (`packages/db/src/schemas/integration/integration-event.dbschema.ts:81`);
  - the `integration_client.event_types <@ ARRAY[...]` check
    (`integration-client.dbschema.ts:91`).

  Adding a type therefore needs a generated migration.
- Payload schemas are mapped in `integration-event-data-schemas.ts`. The shape this spec
  copies is `trial-extended.data.schema.ts`.
- The wire contract is `.specs/HOS-2780-integraciones-salientes/docs/contract-v1.md`
  (events 3 to 5). It has one example JSON per type in `docs/examples/`, and
  `packages/schemas/test/integration-events/integration-examples.test.ts` checks them.
  The natural-key table is in `.specs/HOS-2780-integraciones-salientes/spec.md:783`.
- Where the outbox lives today, measured 2026-12-11:
  - **prod:** `to_regclass('public.integration_event')` is null. The outbox is not
    deployed, so no consumer has seen a trial key yet.
  - **staging:** the outbox holds 16 `trial.started`, 16 `trial.ended` and 1
    `trial.extended`, with one integration client.

## 6. Proposed design

### 6.1 `trial.reopened`

The translator emits it on an UPDATE where:

- the previous status is `TRIAL_EXPIRED`;
- the new status is `TRIAL_ACTIVE`;
- both `ends_at` values are present.

This is exactly T9. No other transition leaves `TRIAL_EXPIRED`.

```ts
{
  type: 'trial.reopened',
  occurredAt: fact.capturedAt,              // the row stores no reopen instant
  subject,                                   // vertical never null, as every trial.*
  naturalKey: `trial.reopened:${trialId}:${endsAt.toISOString()}`,
  data: { trialId, endsAt, previousEndsAt }  // previousEndsAt = the expired cycle's end
}
```

- The payload mirrors `trial.extended` on purpose: a consumer reads both the same way.
- The key carries the new `endsAt`. Two reopens of the same trial get two keys, and a
  replay of the same fact gets the same key.
- A partner trial emits nothing, the same as every `trial.*` today.

### 6.2 `trial.ended` keyed per cycle

The key becomes `trial.ended:${trialId}:${cycleEnd}`, where `cycleEnd` is the ISO
`ends_at` of the cycle that ended: the row's `ends_at`, or `old.ends_at` if the new one is
null.

- A reopen always moves `ends_at` later (T9 sets `now + N days`, N ≥ 1, and the old end is
  in the past), so the two cycles get different keys.
- Expired and converted outcomes use the same rule. A conversion after a reopen keys on
  the reopened cycle's end.
- If both `ends_at` values are null, which does not happen for an active trial, the key
  falls back to `fact.capturedAt`, so it is never empty.

### 6.3 Contract and docs

- `contract-v1.md` gains event 5b, **`trial.reopened`**: `{ trialId; endsAt;
  previousEndsAt }`. A line says that each trial cycle emits its own `trial.ended`.
- The natural-key table in the HOS-2780 spec is updated for `trial.reopened` and the new
  `trial.ended` form.
- A new `docs/examples/trial.reopened.json` is added, and `trial.ended.json` is updated to
  the new key.
- The catalog endpoint (`build-integration-catalog.ts`) lists the type automatically,
  because it reads the tuple.

## 7. Data model / contracts

- `INTEGRATION_EVENT_TYPES` gets `'trial.reopened'`, right after `'trial.extended'`.
- A new `TrialReopenedDataSchema` (strict) is added and registered in
  `integration-event-data-schemas.ts`.
- One migration is generated with `pnpm db:generate --name hos2983_trial_reopened_integration_event`.
  It regenerates both CHECK constraints, with no data change.
- Existing clients subscribed to an explicit list of event types do not get
  `trial.reopened` until they opt in. That is the normal rule for an additive type.

## 8. UX / UI behavior

None. The admin integrations screens list event types from the catalog, so the new type
appears there without code.

## 9. Acceptance criteria

- AC-1: `TRIAL_EXPIRED → TRIAL_ACTIVE` with both `ends_at` values present emits one
  `trial.reopened`. Its `data` is `{ trialId, endsAt, previousEndsAt }` and its key is
  `trial.reopened:<trialId>:<endsAt>`.
- AC-2: A partner reopen emits nothing. An UPDATE from `TRIAL_EXPIRED` to any status other
  than `TRIAL_ACTIVE` emits nothing.
- AC-3: `trial.ended` keys as `trial.ended:<trialId>:<cycle ends_at>`, for both
  `expired` and `converted`.
- AC-4: Regression. Translating, in order, an expiry, a reopen and a second expiry of the
  same trial, through `insertIntegrationEvents` against a real DB, writes two
  `trial.ended` rows and one `trial.reopened` row. Replaying the same three facts writes
  none.
- AC-5: `trial.reopened` passes envelope validation: its payload schema is strict and its
  `subject.vertical` is never null. The example JSON validates in
  `integration-examples.test.ts`.
- AC-6: The migration adds `trial.reopened` to both CHECK constraints, and
  `db:generate` shows no drift afterwards.
- AC-7: Staging smoke. After the deploy, reopen an expired trial from the admin. The
  feed (`GET /api/v1/integrations/events`) for a client subscribed to `trial.*` shows the
  `trial.reopened` event with the right `trialId`, `endsAt` and `previousEndsAt`.

## 10. Risks

- **R-1: A staging backfill rerun duplicates past expiries.** The 16 staging
  `trial.ended` rows carry the old key form. Re-running the backfill would write each one
  again under the new key. Mitigation: prod has no outbox, so prod starts clean on the new
  form. On staging, a rerun is a manual act and its duplicates are test data; the PR says
  so.
- **R-2: A consumer keyed on `naturalKey`.** The natural key is in the envelope. No
  consumer reads trial keys yet: prod has no outbox, and the only staging client is the
  CRM under construction. Changing the form now costs nothing; after go-live it would.
- **R-3: Frozen catalog lists.** Adding a type can trip tests that freeze the catalog
  count or list. Mitigation: search `scripts/__tests__` and the package tests for the
  17-type list, and recount (never add one blindly).

## 11. Open questions

None. The owner decided option 1 on 2026-12-11.

## 12. Implementation notes

- TDD on `translate-trial-fact.test.ts` first (AC-1 to AC-3), then the DB regression for
  AC-4 under `packages/service-core/test/integration/services/`.
- Build `@repo/schemas` before the db and service-core typechecks. A stale build of a
  package makes a new export arrive as `undefined`.
- Labels: `status-needs-smoke-staging` (AC-7). The PR is not billing core. The PR to
  `staging` carries `Closes HOS-2983`.

## 13. Linear

HOS-2983. It is related to HOS-2966 (T9) and HOS-2780 (the outbox).
