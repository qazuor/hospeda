---
title: Admin action to reopen an expired trial with N days
linear: HOS-2966
statusSource: linear
created: 2026-12-10
type: feature
areas:
  - api
  - admin
  - billing
  - db
---

# Admin action to reopen an expired trial with N days

## 1. Summary

Give an admin a supported way to grant N more days to someone whose trial already
expired (`TRIAL_EXPIRED`). Today that only works by hand-written SQL in production.
The spec adds one admin-only transition to the trial machine (`TRIAL_EXPIRED →
TRIAL_ACTIVE`), an API route that runs it in one transaction, a new audit event,
and a single **"Dar días"** button in the user's trial card in the admin.

## 2. Problem

There is no supported path to give days to an expired trial:

- `POST /api/v1/admin/trials/extend` only moves `TRIAL_ACTIVE` trials whose `ends_at`
  is in the future. An expired trial answers `409 TRIAL_ENDED`.
- The temporary courtesy grant requires an active monthly principal subscription.
- `permanent_grant` has no end date.
- The admin has no button at all to extend a trial. The extend endpoint is called by hand.

**Real case (2026-12-10).** Two accommodations that attended the launch presentation
(Amanecer de Quintas, Isla de los Pájaros) had their 30-day trial expire before the
60-day bonus was applied. It was resolved in production in two steps:

1. SQL: `trial.status` back to `TRIAL_ACTIVE` with `ends_at = started_at + N days`
   (aligned to whole days to dodge HOS-2965), and the pending `trial_win_back_*`
   rows in `email_outbox` cancelled (`last_error = 'cancelled:trial-reopened'`).
2. `POST /admin/trials/extend` with 59 days, which rescheduled `PRE_EXPIRY`, wrote
   `trial.extended`, and through the coverage notice republished the listings and sent
   `verticals.listing-restitution`.

It was rehearsed first on staging (Sendero Tranquilo). The procedure is recorded in
engram (`billing/trial/reopen-expired-procedure`). This spec replaces it.

## 3. Goals

- G-1: An admin can reopen an expired trial with N days in one transaction, inside the
  trial machine, with mandatory reason and audit.
- G-2: The reopen withdraws the `RECOVERY` campaign and schedules `PRE_EXPIRY` against
  the new end date.
- G-3: Coverage returns through the existing after-commit path, so listings unpublished
  by billing are republished automatically and the restitution email goes out.
- G-4: The audit trail distinguishes a reopen from an extension.
- G-5: The admin user page offers one "Dar días" action that extends an active trial or
  reopens an expired one.

## 4. Non-goals

- NG-1: Self-service reopen, or any non-admin path. The HOS-1352 rule ("a consumed trial
  is never returned") stays intact for every other actor.
- NG-2: A new coverage source (a time-bound bonus without subscription). Considered and
  rejected (owner decision OD-1).
- NG-3: A business ceiling on days (owner decision OD-2).
- NG-4: A new permission (owner decision OD-4).
- NG-5: Reopening `TRIAL_CONVERTED` trials, or `PRE_TRIAL` (no row).
- NG-6: The bonus/marketing email to the owner. It keeps being sent from the admin direct
  email composer (`/direct-emails/new`).
- NG-7: Fixing HOS-2965 in the existing extend route. That bug has its own issue; this spec
  only makes sure the new route does not repeat it.
- NG-8: Clearing `coverage_loss` on reopen (see R-3).

## 5. Current baseline

All references are against `origin/staging` on 2026-12-10.

**Trial machine.**

- States: `PRE_TRIAL` (no row), `TRIAL_ACTIVE`, `TRIAL_CONVERTED`, `TRIAL_EXPIRED`
  (`packages/schemas/src/enums/trial-status.enum.ts`).
- Transitions are declared in the corpus `scripts/guards/transition-tables.json` (T1–T8),
  with classes in `scripts/guards/transition-classes.json`. Each row is anchored to a
  `TRANS:V:Tn` row in `.specs/HOS-1352-billing-verticals-redesign/spec-consolidada/04-catalogos.md`.
- The only transition out of `TRIAL_EXPIRED` is T5 (to `TRIAL_CONVERTED`).
  `04-catalogos.md:245-291` states that nothing returns to `TRIAL_ACTIVE` from
  `TRIAL_EXPIRED`, that extension enters only through T4 ("nunca después"), and that the
  "recovery campaign fired, then trial extended" crossing does not exist.
- Guards that read the corpus:
  - `check-clock-transitions-never-grant` (G-R3-B): a `clock` row must not enter
    `TRIAL_ACTIVE` or write `trial.ends_at`. An `event` row must not word its event in
    terms of time.
  - `check-transition-guards-disjoint` (G-R4): rows that share (machine, from, event) need
    disjoint guards. Also validates anchoring.
  - `check-verticals-machines-vocabulary` (G-R4-B): no billing state words in the
    machine vocabulary.

**Admin extension (the pattern to copy).**
`extendTrialByAdmin` (`packages/verticals/src/trial/trial-extension.ts:150-244`):

1. Validates input (UUIDs, integer `days >= 1`, non-empty reason) before the lock.
2. Step 3 via `resolveAdministrativeActionStep` (`ACC_11`, `TRIAL_EXTEND`, no self-account,
   no system actor). Returns `FORBIDDEN` before any read.
3. `runLocked`: `findTrialForUpdate` → `moveEndsAt` → `scheduleExpiryCampaign`
   (withdraws first, then schedules `PRE_EXPIRY` milestones) → `recordAdminExtension`
   (`domain_event` `trial.extended`).
4. `runAfterCommit({ change: 'CHANGED' })`: `emitCoverageChanged` + effective-set
   invalidation.
5. `totalDays = (endsAt - startedAt) / DAY_MS`, not rounded (HOS-2965).

**Expiry.** `expireTrial` (`trial-expiry.ts:25-74`) calls `markExpired` (status and
`deadlines_version` only; `ends_at` is left as it was; also
`recordCoverageLossIfUncovered`) and `scheduleRecoveryCampaign` (`RECOVERY`,
`trial_win_back_*`). Then `runAfterCommit({ change: 'REMOVED' })`.

**Outbox.** The transaction port `cancelCampaign({ userId, vertical, campaign })` exists
(`trial-machine-types.ts:45`, implemented in
`apps/api/src/utils/trial/trial-campaign-outbox.ts:222-230`). It wraps
`withdrawScheduledEmails` and has its reason hardcoded to `trial-converted`.

**API.** `apps/api/src/routes/trial/admin/extend.ts` uses `createAdminRoute`,
`POST /extend`, `PermissionEnum.TRIAL_EXTEND`, with schemas in
`packages/schemas/src/api/billing/trial-admin-extend.schema.ts`. It is mounted at
`/api/v1/admin/trials` (`apps/api/src/routes/index.ts`).

**Audit.** `domain_event.event_type` carries a CHECK with a closed list of values
(latest snapshot `0164`). `trial.extended` is in it; no reopen value is.
`listing-notices.service.ts:157-186` reads `trial.extended` to count "support" days for
the trial summary.

**Admin UI.** `apps/admin/src/routes/_authed/access/users/$id.tsx:86` renders the
read-only `UserTrialSummaryCard` (gated by `BILLING_SUBSCRIPTION_INSPECT`). It reads
`GET /api/v1/admin/users/:id/trial-summary`. Nothing in the admin calls
`/admin/trials/*`.

**Republication.** `emitCoverageChanged` → `subscribeListingCoverageRecalculation` →
`recalculateCoverage` restores `UNPUBLISHED_BY_BILLING` listings within the publish
limit and enqueues `verticals.listing-restitution`. No new publication code is needed.

**Data.** `trial` is unique per `(user_id, vertical)` for life and cannot be deleted
(trigger). `ck_trial_active_complete` requires plan, the three floor ids, `started_at`,
`ends_at` and `deadlines_version` for `TRIAL_ACTIVE`. Expiry keeps all of them, so a
reopened row satisfies the check without restoring anything.

## 6. Proposed design

### 6.1 Owner decisions (2026-12-10)

| Id | Decision |
|---|---|
| OD-1 | Model the reopen as a new admin-only transition `TRIAL_EXPIRED → TRIAL_ACTIVE` in the trial machine, not as a new coverage source. It is an explicit, audited exception to the HOS-1352 rule. |
| OD-2 | No business ceiling on days. Only an input sanity bound: `1 <= days <= 365`. |
| OD-3 | New audit event `trial.reopened` (needs a migration for the `event_type` CHECK). |
| OD-4 | Reuse `PermissionEnum.TRIAL_EXTEND`. No new permission. |
| OD-5 | One "Dar días" button in the user trial card: extend when active, reopen when expired. |

### 6.2 Transition T9

Add to the corpus and the catalog:

- Id `T9`, machine trial, `from: TRIAL_EXPIRED`, `to: TRIAL_ACTIVE`.
- Event `trial_reopen_requested_by_admin`, a new name (it does not share an event with T4,
  so G-R4 has nothing to compare against).
- Class `event`. Its event wording must not mention time (G-R3-B).
- Guard: administrative action authorised (`ACC_11` step 3). No billing state words (G-R4-B).
- Effects: sets `ends_at = now + days`, withdraws `RECOVERY`, schedules `PRE_EXPIRY`,
  writes `trial.reopened`, emits coverage `CHANGED` after commit.

The catalog text at `04-catalogos.md:245-291` is edited in the same PR. The three
sentences that say the path does not exist become "it exists only as T9, an
administrative act with permission, reason and audit". The PR also records it in the
HOS-1352 decisions file (`01-decisiones-vigentes.md`) as a new decision that cites
HOS-2966.

### 6.3 Machine function `reopenTrialByAdmin`

Lives in `packages/verticals/src/trial/trial-reopen.ts` (new file), next to
`trial-extension.ts`, with the same shape:

1. Validate input before the lock: UUIDs, `days` integer in `[1, 365]`, reason trimmed
   and non-empty. A failure throws `InvalidTrialMachineInputError`.
2. Step 3: `resolveAdministrativeActionStep` with `ACC_11` and `TRIAL_EXTEND`. A failure
   returns `FORBIDDEN` before any read.
3. `runLocked`:
   1. `findTrialForUpdate`. A null result returns `NO_TRIAL`.
   2. Status not `TRIAL_EXPIRED` returns `NOT_EXPIRED`, with the current status in the result.
   3. `endsAt = clock.now() + days * DAY_MS`. `started_at` is unchanged.
   4. New port `reopen({ trialId, endsAt })`: sets `status = 'TRIAL_ACTIVE'`, `ends_at`
      and `updated_at`.
   5. `cancelCampaign({ userId, vertical, campaign: 'RECOVERY', reason: 'trial-reopened' })`.
      The port gains an optional `reason`. Its default stays `trial-converted`, so the
      conversion caller is unchanged.
   6. `scheduleExpiryCampaign` with `computePreExpiryMilestones({ endsAt })` and the row's
      `deadlinesVersion` (falling back to `TRIAL_DEADLINES_VERSION`, as extension does).
   7. New port `recordAdminReopen`: `domain_event` with `eventType: 'trial.reopened'`,
      `entityType: 'trial'`, `actorType: 'admin'`, `reason`, and these `changes`:
      `status` (old `TRIAL_EXPIRED`, new `TRIAL_ACTIVE`), `endsAt` (old, new), `days`,
      and `origin: 'SUPER_ADMIN'`.
4. After commit: `runAfterCommit({ change: 'CHANGED' })`.
5. Returns `{ previousEndsAt, endsAt, totalDays }`, where
   `totalDays = Math.round((endsAt - startedAt) / DAY_MS)`. It is rounded on purpose:
   `ends_at` is `now + N` and is not aligned to whole days from `started_at`. The value
   is informative only.

### 6.4 Trial summary

`listing-notices.service.ts` (the `trial.extended` reader) also reads `trial.reopened`
and reports its days under a new origin, `REOPEN`. Both the summary response schema and
`UserTrialSummaryCard` learn the new origin. Labels come from `@repo/i18n`: es
"Reapertura", en "Reopen", pt "Reabertura".

## 7. Data model / contracts

- **Migration (structural carril):** add `trial.reopened` to the `domain_event.event_type`
  CHECK through `pnpm db:generate`. The CHECK is Drizzle-managed: every new event type so
  far dropped and recreated `domain_event_event_type_check` in a numbered migration (for
  example `0207_hos1484_partner_resolve_application.sql`). Record the migration on the
  Linear issue.
- **No change** to the `trial` table, its constraints or the outbox.
- **Schemas** (`packages/schemas/src/api/billing/trial-admin-reopen.schema.ts`, new):
  - `AdminReopenTrialRequestSchema = strictObject({ userId: uuid, vertical, days: int 1..365, reason: trim 1..1000 })`.
  - `AdminReopenTrialResponseSchema = { previousEndsAt: iso, endsAt: iso, totalDays: int }`.
- **Route:** `POST /api/v1/admin/trials/reopen`, in a new `apps/api/src/routes/trial/admin/reopen.ts`,
  with `createAdminRoute`, `requiredPermissions: [PermissionEnum.TRIAL_EXTEND]`,
  status 200, and added to the existing `adminTrialRoutes` router. Error mapping
  (`apps/api/docs/error-contract.md` order):
  - 401 / 403 from the factory.
  - 400 `VALIDATION_ERROR` for bad input (`InvalidTrialMachineInputError` included).
  - 403 for `FORBIDDEN` from step 3 (self-account, system actor).
  - 404 `NOT_FOUND` for `NO_TRIAL`.
  - 409 `CONFLICT` with `error.details.reason: TRIAL_NOT_EXPIRED` and
    `error.details.status` (the current status) for `NOT_EXPIRED`. This follows the
    `CONFLICT` + `details.reason` row of the error contract (`CYCLE_END_PENDING`).
    Add the new reason to that table in the same PR.
- **Summary contract:** add `REOPEN` to the trial summary origin enum.

## 8. UX / UI behavior

In `UserTrialSummaryCard`, per vertical:

- A **"Dar días"** button, visible only with `TRIAL_EXTEND` (on top of the card's own
  `BILLING_SUBSCRIPTION_INSPECT`), and only for `TRIAL_ACTIVE` and `TRIAL_EXPIRED`.
  It is hidden for `TRIAL_CONVERTED` and when there is no trial.
- It opens a dialog with:
  - days: number, 1–365, required;
  - reason: textarea, required, up to 1000 characters;
  - a summary line computed in the client:
    - active: "Se extiende la prueba: vence el <fecha actual> → <fecha nueva>";
    - expired: "Se reabre la prueba vencida: queda activa hasta <hoy + N>. Las fichas
      dadas de baja por falta de plan se vuelven a publicar y el dueño recibe el aviso
      de republicación."
- Confirm calls `/admin/trials/extend` (active) or `/admin/trials/reopen` (expired).
  It uses a TanStack Form with Zod `safeParse` and TanStack Query, and invalidates the
  trial summary query on success.
- The result shows a toast with the new end date. Errors show the API message
  (a 409 means the state changed meanwhile, so the dialog asks to reload).
- All strings come from `@repo/i18n` (es/en/pt).

## 9. Acceptance criteria

- AC-1: Reopening a `TRIAL_EXPIRED` trial with N days leaves it `TRIAL_ACTIVE` with
  `ends_at = now + N days` (with an injected clock) and `started_at` unchanged, in a
  single transaction.
- AC-2: The reopen withdraws every pending `RECOVERY` email for that user and vertical.
  Rows whose only vertical was this one end `failed` with `last_error = 'cancelled:trial-reopened'`.
  Rows shared with another vertical only lose this vertical from `payload.verticals`.
- AC-3: The reopen schedules the `PRE_EXPIRY` milestones (`trial_ending_*`) against the
  new `ends_at`.
- AC-4: The reopen writes exactly one `domain_event` `trial.reopened` with actor, reason,
  old and new status, old and new `endsAt`, and days. The migration accepts the new value.
- AC-5: After commit, coverage `CHANGED` is emitted and the effective set is invalidated.
  An `UNPUBLISHED_BY_BILLING` listing of that user and vertical comes back `PUBLISHED`,
  and one `verticals.listing-restitution` email is enqueued. This is an integration test
  that goes through the listener.
- AC-6: `TRIAL_ACTIVE` and `TRIAL_CONVERTED` answer 409 `CONFLICT` (`details.reason: TRIAL_NOT_EXPIRED`) and change nothing.
  A missing trial answers 404. A missing `TRIAL_EXTEND` answers 403. Self-account answers 403.
  `days` of 0 or 366, a non-integer, or an empty reason answer 400.
- AC-7: `totalDays` in the response is an integer even when `ends_at - started_at` is not
  a whole number of days (regression for the HOS-2965 shape on the new route).
- AC-8: Corpus row T9 exists with class `event`, and its catalog anchor exists.
  `check-clock-transitions-never-grant`, `check-transition-guards-disjoint` and
  `check-verticals-machines-vocabulary` pass. A mutation that marks T9 as `clock` makes
  G-R3-B fail.
- AC-9: The trial summary reports reopened days under origin `REOPEN`, not as support days.
- AC-10: The admin card shows "Dar días" only to `TRIAL_EXTEND` holders on active or
  expired trials. It calls the right endpoint per status and refreshes the summary on success.
- AC-11: After the reopened trial expires again through the clock (T3), `RECOVERY` is
  scheduled again and coverage is lost again. The cycle works twice.
- AC-12: Staging smoke: reopen a real expired trial from the admin button, then check the
  trial row, the outbox (`RECOVERY` cancelled, `PRE_EXPIRY` pending), the listing
  `PUBLISHED`, the public API 200 and the restitution email.

## 10. Risks

- R-1: **The HOS-1352 rule is weakened.** Mitigation: T9 is reachable only through step 3
  with `TRIAL_EXTEND`, a mandatory reason and a distinct audit event. No user path reaches it.
- R-2: **Unbounded days** (OD-2). Mitigation: the 365-day input bound, plus audit.
- R-3: **A stale `coverage_loss.lost_at` survives the reopen.** That row feeds
  retention (PB9, `retention-stopped.ts`) and is upserted with `GREATEST`, so the next
  loss overwrites it.
  - The implementation must confirm that nothing archives or deletes a covered listing
    based on `lost_at` while the reopened trial is active. If something does, clear or
    ignore the row on reopen and update NG-8.
- R-4: **Guard corpus drift.** The corpus, its classes and the catalog row must change
  together. Run `pnpm check:guards` before the PR.
- R-5: **Billing smoke gate.** The change touches admin billing ops, so the issue carries
  `status-needs-smoke-staging` (AC-12) and the PR references the staging section of
  `docs/billing/smoke-checklist.md`.

## 11. Open questions

None open. OD-1 to OD-5 were closed by the owner on 2026-12-10.

## 12. Implementation notes

- Branch from `staging`. Suggested split into atomic commits: (1) schemas + migration,
  (2) corpus/catalog/decision record, (3) machine function + ports + unit tests,
  (4) route + integration tests, (5) summary origin, (6) admin UI.
- Ports go in `apps/api/src/utils/trial/trial-machine-ports.ts`: `reopen` and
  `recordAdminReopen`, plus the optional `reason` on `cancelCampaign` in
  `trial-campaign-outbox.ts`.
- Use the injected clock (`@repo/test-clock` in tests). Never `new Date()` in the machine.
- A new event value or origin value may trip frozen inventories in other packages.
  Search the guards for `trial.extended` and update every frozen list in the same PR.
- After this ships, retire the engram procedure `billing/trial/reopen-expired-procedure`
  (mark it superseded by this route).

## 13. Linear

Canonical tracking:
HOS-2966. Related: HOS-2965 (the extend route's 500 on a non-integer `totalDays`).
