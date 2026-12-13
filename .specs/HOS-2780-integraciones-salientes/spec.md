---
title: "Outbound integrations: business-event outbox, pull feed and signed webhooks for clients such as the CRM"
linear: HOS-2780
statusSource: linear
created: 2026-12-04
type: feature
smoke:
  - staging
smokeLabels:
  - status-needs-smoke-staging
areas:
  - api
  - db
  - billing
  - admin
---

# Outbound integrations (v1)

## 1. Summary

Hospeda publishes business facts (users, listings, trials, subscriptions,
credited payments, refunds, plan changes, catalog changes) to **integration
clients** that subscribe to them.

- **Capture:** one generic database trigger records every relevant row
  change in a capture table (`integration_fact`), in the same transaction as
  the change. It holds no business logic.
- **Translation:** a cron relay, every minute, reads the facts whose
  transactions have finished, in commit-safe order. Pure TypeScript
  translators turn them into the contract's events, which are written to
  `integration_event` with a final `seq`.
- **Delivery:** the same relay fans each event out to the subscribed clients
  and pushes it to their webhook, HMAC-signed, with retries. Clients can also
  pull the events from a feed and read the current plan catalog.

The first client is the Hospeda CRM (`crm`). Nothing in the design is
CRM-specific: a new consumer is a new `integration_client` row with its own
event types, secret and key.

The external contract (envelope, headers, signature, feed, catalog, the 12
event types and their `data`) is the owner's document **"Spec 113 — Contrato
de integración Hospeda → CRM (v1)"**, reproduced in `docs/contract-v1.md` of
this folder. This spec does not restate it; it says how Hospeda fulfils it.
The wire contract is unchanged except one additive event type (D-6), two
additive `direction` values of `subscription.plan_changed` (D-11, D-15), four
nullable payment fields for payments without a covered period (D-12), and
one chargeback event per charged-back payment instead of per mark (D-13).
Internally, `seq` is assigned after commit, not at insert (7.2).

## 2. Owner decisions

| # | Date | Decision |
|---|---|---|
| D-1 | 2026-12-04 | `seq` is assigned after commit by the relay, in commit-safe order (OQ-2, section 7.2). |
| D-2 | 2026-12-04 | **One capture mechanism, one logic language.** A single generic trigger captures row changes with no business logic; TypeScript translators build every event. Mixing TS emitters and per-event triggers was rejected ("two paths for the same kind of thing") (OQ-3, sections 7.3 and 7.4). |
| D-3 | 2026-12-04 | The relay runs **every minute**. An idle run is one query on an empty partial index; event-driven wake-up (`LISTEN/NOTIFY`) was not needed (section 7.1). |
| D-4 | 2026-12-04 | `kind: 'proration'`: investigate first, and if a prorated credit path exists add an explicit `covered_period.credit_kind` set by each insert site. Never infer it heuristically. Investigation found none, so v1 emits `period` only and billing is untouched (section 7.5, OQ-8). |
| D-5 | 2026-12-04 | New machine route tier `/api/v1/integrations/*`, documented as a fourth tier in `apps/api/docs/route-architecture.md` next to `/api/v1/ai/social/*` (OQ-1, section 7.9). |
| D-6 | 2026-12-04 | Chargebacks: `payment.refunded` (`kind: 'chargeback'`) when a `CONTRACARGO` mark opens, and a new event `payment.chargeback_reversed` when it is lifted as reversed in Hospeda's favour. Lifting a `CONTRACARGO` mark requires an explicit outcome (`UPHELD` / `REVERSED`), because a bare lift does not say whether the chargeback stood. Inferring reversal from the lift alone was rejected (OQ-4, section 7.13). |
| D-7 | 2026-12-05 | `payment.released` keeps reason `reimputed` in the schema, documented as unused in v1: manual reimputation never releases a credited period today (section 6.3). The contract does not change. |
| D-8 | 2026-12-05 | No coupling with HOS-2686. `integration_client` with `scopes` is the auth HOS-2686 can reuse (e.g. a future `email-templates:read` scope) if it picks "Hospeda as source"; no template scope is added now (YAGNI). |
| D-11 | 2026-12-05 | `subscription.plan_changed.data.direction` becomes `'upgrade' \| 'downgrade' \| 'cycle_change'` (additive, `version` stays 1). `cycle_change` = same plan (`from.planId === to.planId`), different cycle (`cycleMonths`), decided by the translator before `changeDirection`. When the plan changes, `direction` stays the verticals' `changeDirection` verdict (section 7.4, contract addendum). |
| D-12 | 2026-12-05 | A refund or `CONTRACARGO` chargeback of a payment that never had a covered period is **emitted**, not left failed: `payment.refunded` (both kinds) and `payment.chargeback_reversed` carry `creditId`, `subscriptionId`, `chainId` and `sequence` = `null` only when the thing they name does not exist (`subscriptionId` is kept whenever a subscription exists). `subject.userId` is always set. The CRM already accepts null for the four fields (CRM PR #415). Sections 7.4 and 7.13, contract addendum. |
| D-13 | 2026-12-05 | **One chargeback event per charged-back payment.** A second chargeback accumulated on an open `CONTRACARGO` mark emits its own `payment.refunded` (`kind: 'chargeback'`), and a `REVERSED` lift emits one `payment.chargeback_reversed` per payment of the mark. Source: `reconciliation_mark_payment` INSERT (captured from PR 3); the mark INSERT emits only for the one-time addon path, which hangs no payment. Keys become per (mark, payment) (sections 7.3, 7.13, 8.2, contract addendum). |
| D-14 | 2026-12-05 | **Two dates the CRM stores come from new columns, never from the capture instant.** `subscription.succeeded_at` (written by S18's `linkClosedPredecessor` in the same UPDATE as `succeeded_by_id`, CHECK `ck_subscription_succeeded_pair`, migration 0265) is the succession `subscription.plan_changed` `effectiveAt`, and so part of its natural key. `refund.executed_at` (written by RF3, RF4 and the remainder settlement in the statement that sets `EXECUTED`, CHECK `ck_refund_executed_at_pair`, migration 0266) is `payment.refunded.executedAt` (`kind: 'refund'`). Both are copied as capture keys, so the PR 5 backfill rebuilds the same values from the rows. A fact missing either is refused with a typed `IntegrationFactUndecidedError` (`SUCCESSION_WITHOUT_CLOSE_INSTANT`, `REFUND_WITHOUT_EXECUTION_INSTANT`). Rows written before the migrations carry an approximate date: `updated_at` for closed successions, `created_at` for executed refunds (sections 7.4, 7.11, 8.1, 8.2). Field shapes do not change. |
| D-15 | 2026-12-05 | `subscription.plan_changed.data.direction` gains `'plan_migration'` (additive, `version` stays 1; the CRM already accepts it). It marks a change applied by S38 from a plan migration Hospeda launched (`PRICE_INCREASE` / `RETIREMENT`), not requested by the subscriber. S38 records the queue row's `plan_migration_subscription_id` (read before its delete; null for a subscriber's change) as `{ field: 'plan_migration_subscription_id', new }` in its `subscription.scheduled_change_applied` event, and the translator returns `plan_migration` when the event of the change carries a non-null id, before `cycle_change` and `changeDirection`. Changes applied before this have no field and get the normal rules: no heuristic over `plan_migration_subscription` rows (there were no real sales yet). Successions and the seed's `reanchorSubscriptionsToVersion` are never `plan_migration` (section 7.4, contract addendum). |
| D-16 | 2026-12-05 | **The applied plan change is anchored to the fact's transaction.** S38 records `{ field: 'txid', new: pg_current_xact_id()::text }` in its `subscription.scheduled_change_applied` event, read in the same transaction, which equals the `integration_fact.txid` of the subscription UPDATE (savepoints included; never the row's `xmin`). `readAppliedChange` takes the fact's txid and returns the event onto the new pair whose recorded `txid` equals it, never "the latest event to the pair": a row going A→B, B→A, A→B made a late-translated fact read the wrong event, so two real changes shared one natural key and `ON CONFLICT DO NOTHING` dropped one. Events written before D-16 (no `txid`): exactly one onto the pair is used; several are refused with `IntegrationFactUndecidedError` (`APPLIED_CHANGE_AMBIGUOUS`), never resolved to the latest. An event recorded by another transaction is never picked; with no event at all the raw-SQL fallback stays (section 7.4). The PR 5 backfill sets each synthetic fact's txid to the event's recorded txid, so it resolves to the same event and writes the same key (section 7.11). |
| D-9 | 2026-12-05 | Pool timeouts (`statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`) stay out of this spec; evaluated in HOS-2781. HOS-2780 tolerates long transactions by design (7.2). |
| D-10 | 2026-12-05 | Each table's capture trigger is attached in the PR that ships its translator; PR 1 attaches none. Raw facts never wait for a missing translator (spec 7.12). Intermediate changes between PR deploys are not captured; the PR 5 backfill builds the initial state. |

## 3. Problem

Hospeda has no way to tell an external system what happened.

- `domain_event` is an append-only audit log with no relay, no consumer
  cursor and no per-consumer filtering.
- It lacks most facts the CRM needs: there is no event for a credited
  payment, a trial start or end, a refund, a subscription status change
  (subscription status is written from **52 call sites in 43 files**, see
  6.2) or a user change.
- The only machine-auth tier (`createApiKeyRoute`, `/api/v1/ai/social/*`)
  checks one static key from env. It cannot hold several clients or two live
  keys during a rotation.
- There is no outbound HMAC signing anywhere in the codebase.

## 4. Goals

- **G-1** Transactional capture: rollback means no fact and no event.
- **G-2** Commit-safe ordering: a reader by `after=seq` never skips an event
  that committed late.
- **G-3** Generic clients (`integration_client`) with subscribed types,
  signing secret and API key, both rotatable without downtime.
- **G-4** Push deliveries (`integration_delivery`) with the contract's retry
  policy, signed per attempt.
- **G-5** Pull feed and catalog endpoints authenticated per client.
- **G-6** All 12 v1 event types plus `catalog.changed`, from every code path
  that produces the fact, current or future.
- **G-7** Idempotent historical backfill per client.
- **G-8** Admin: clients, rotation, activation, failed/dead deliveries,
  requeue, audited.
- **G-9** Zod schemas for envelope and every `data` in `@repo/schemas`,
  enforced by a contract test, plus one synthetic example per type for the
  CRM's own contract tests.

## 5. Non-goals

- **NG-1** Commands from a client into Hospeda (next phase). The client
  model leaves room for key scopes (`scopes text[]`, only `events:read` and
  `catalog:read` exist in v1).
- **NG-2** Commission or earnings logic. The CRM does it.
- **NG-3** Changing billing behaviour. The capture trigger sits on billing
  tables without altering their writes. The one billing change is D-6: lifting
  a `CONTRACARGO` mark now records its outcome (7.13).
- **NG-4** Ordered delivery. Consumers order by `seq` and dedupe by `id`.
- **NG-5** Replacing `domain_event`. Both coexist; they answer different
  questions (audit vs. integration).
- **NG-6** Email templates for the CRM (HOS-2686). Coordination only (OQ-6).

## 6. Current baseline

Verified against `origin/staging` on 2026-12-04. Paths are relative to the
repo root.

### 6.1 Infrastructure to reuse

| Need | Existing piece |
|---|---|
| Outbox with lease and `FOR UPDATE SKIP LOCKED` | `email_outbox` + `emailOutboxModel.claim()` (`packages/db/src/models/email-outbox/email-outbox.model.ts`), sender job `apps/api/src/cron/jobs/email-outbox-sender.job.ts` (every minute) |
| Cron registration | `apps/api/src/cron/schedules.manifest.ts` + `registry.ts` + `jobs/index.ts` (a sync test keeps them aligned), `cron-lock.ts`, `record-run.ts` |
| Retention job | `apps/api/src/cron/jobs/provider-notification-retention.job.ts` |
| Secrets at rest | `apps/api/src/utils/secret-vault-crypto.ts` (`encryptSecret` / `decryptSecret`, AES-256-GCM, per-domain master key) |
| Constant-time key check | `apps/api/src/middlewares/api-key.ts` (HMAC both sides + `timingSafeEqual`) |
| Machine route factory | `createApiKeyRoute` in `apps/api/src/utils/route-factory-tiered.ts:659` |
| Admin route + audit | `createAdminRoute` + `requiredPermissions`; `auditLog` (`apps/api/src/utils/audit-logger.ts:474`) |
| New permission template | `MCP_ACTIVITY_VIEW` (HOS-2349): enum, seed role mapping, data migration `0183-hos2349-…`, admin `beforeLoad` + sidebar |
| Admin section template | `apps/admin/src/routes/_authed/platform/ops/mcp-activity.tsx` + `apps/admin/src/features/mcp-activity/` |
| Sellable catalog read | `readSellablePlanCatalog` (`apps/api/src/routes/plan-catalog/public/read-sellable-catalog.ts:24`) |
| Cycle → months | `BILLING_CYCLE_MONTHS` (`packages/schemas/src/catalog/plan-publication.schema.ts:26`) |
| Listing public URL | `buildListingPublicUrl` (`apps/api/src/services/listing-qr-sheet/qr-sheet-content.ts:146`); two more copies exist (brochure, certificate) |

### 6.2 Where each fact is produced today

This table is why the design captures at the database (D-2): several facts
have no single writer.

| Event | Table / column that changes | Writers today |
|---|---|---|
| `user.created` | `users` INSERT | Better Auth `user.create` hooks (`apps/api/src/lib/auth.ts:801,837`) |
| `user.updated` | `users` personal columns | `UserService.update`, Better Auth email change, admin edits; no single writer |
| `listing.created/updated` | `accommodations`, `venues`, `experiences`, `partners` | Per-vertical services; partners in `alliance-lead.partner-provisioning.ts`, `partner-direct-create.service.ts`, `routes/partners/admin/*`, `partner.service.ts` |
| `listing.status_changed` | `publication_status` on the 3 listing tables; partner visibility columns | `listingPublicationModel.setPublicationStatus` (`ports.ts:157`); partners have no publication status (6.4) |
| `trial.*` | `trial` INSERT, `status`, `ends_at` | `trial-machine-ports.ts`, `listing-publication/ports.ts:278`, `cutover-v6-trials.ts:231` |
| `subscription.created` | `subscription` INSERT | Several insert sites (checkout, successor, complement, manual) |
| `subscription.status_changed` | `subscription.status` | **52 `.update(subscriptions)` sites in 43 files**, no central function |
| `subscription.plan_changed` | `subscription.succeeded_by_id` (succession, S18 `succession-close-writes.ts`, `successor-cut-writes.ts`); `subscription.plan_version_id` / `billing_option_id` (queued change, S38 `apply-scheduled-change.service.ts:103`). The write path does not decide `direction` (7.4) | 3 sites |
| `payment.credited` | `covered_period` INSERT | `credit-payment.service.ts:196`, `register-manual-payment.service.ts:233`, `manual-payment-reimputation.ts:44`, `register-unallocated-manual-payment.service.ts:195` |
| `payment.released` | `covered_period.released_at` | `apply-executed-refund.service.ts:78`, `settle-external-refund.service.ts:238` |
| `payment.refunded` | `refund.status → EXECUTED` | Same two refund services |
| chargeback | reconciliation mark INSERT with reason `CONTRACARGO` | `reconciliation/chargeback/chargeback-detection.ts:24`. `payment.status = CHARGED_BACK` is declared and never written |
| `account.closed` | `users` lifecycle state → closed | `account-closure.service.ts` |
| `catalog.changed` | `billing_option.amount`; `plan_version.sellable/current`; `addon_product` INSERT and `retired_at` | `setCyclePrice`, `publishPlanVersion`, plan retirement, addon version publication and retirement |

### 6.3 Facts about the data that shape the design

- `covered_period` rows exist **only** for real money: a CHECK forces exactly
  one of `payment_id` / `manual_payment_id`. Courtesy grants, permanent grants
  and promos live in their own tables. So "no `payment.credited` for
  courtesies" holds by construction.
- `covered_period` has no `period_end`, no `kind` and no release reason.
- Manual reimputation (`register-late-manual-payment.service.ts`) never
  releases a covered period: the declared-unpaid installment has no row; the
  row is first inserted at the new period.
- Proration has no table or column. `succession_retained_payment` is a
  separate table with its own release reasons, not linked to
  `covered_period`.
- `users.contact_info` (jsonb: `mobilePhone`, `whatsapp`, `workPhone`,
  `homePhone`, …) and `users.location` (jsonb: `city`, `region`, …) hold the
  personal fields. Account closure overwrites them with a pseudonym
  (`buildAccountEmailPseudonym`, `ACCOUNT_CLOSURE_PERSONAL_FIELDS`).
- The main pg pool sets **no** `statement_timeout`, `lock_timeout` or
  `idle_in_transaction_session_timeout`. A transaction can stay open for an
  unbounded time, so a "skip the last 60 s" cursor is not safe here.

### 6.4 Partners

A partner is not a listing: it has no `publication_status`. Its visibility is
`presence_moderated`, `content_approved_at`, `revoked_at`, `deleted_at`, and
only gold partners have a public page (HOS-294). The contract still lists
partner as a listing vertical. Mapping in 8.6.

## 7. Proposed design

### 7.1 Components

```
domain transaction ──► AFTER trigger integration_capture()
                         └► integration_fact (txid, table, op, row_id, old, new)

cron integration-relay (every minute, pg_advisory_xact_lock)
  1. translate: facts with txid < snapshot xmin, ordered by (txid, id)
                → TS translators → integration_event (seq = nextval)
                → delete the translated facts
  2. fan-out:   one integration_delivery per active subscribed client
  3. deliver:   claim due deliveries (SKIP LOCKED), sign, POST, schedule retry

GET /api/v1/integrations/events   ◄── integration_event by seq
GET /api/v1/integrations/catalog  ◄── live read + ETag
```

New code lives in `packages/service-core/src/services/integration/`
(translators, relay steps, delivery, backfill, catalog) and
`apps/api/src/routes/integrations/` (feed, catalog, admin). Only the relay and
the backfill write `integration_event`; a static guard enforces it (AC-20).

The relay runs every minute (D-3). Each step is bounded (batch sizes in 7.5)
and an idle run costs one query on an empty partial index.

### 7.2 Commit-safe ordering (D-1)

An identity `seq` assigned at insert is unsafe: transaction A takes 9, B
takes 10, B commits, a reader serves 10 and advances, A commits and 9 is
never served. Without timeouts on the pool (6.3), "older than 60 s" does not
fix it.

- Each `integration_fact` row stores `txid xid8 DEFAULT
  pg_current_xact_id()`.
- The translate step runs under `pg_advisory_xact_lock` (one relay at a
  time, also across API replicas). It reads facts where `txid <
  pg_snapshot_xmin(pg_current_snapshot())`, ordered by `(txid, id)`.
- `txid < xmin` means the producing transaction is finished, so a visible
  fact is committed. Any fact that becomes visible later has `txid ≥` today's
  xmin and is translated in a later run.
- Events are inserted with `seq = nextval(...)` inside that locked
  transaction, and the lock is held until commit. So `seq` grows in commit
  order and no committed `seq` is ever filled in later. The backfill takes the
  same lock to insert its events.

The wire contract does not change. The cost is latency (≤ 1 relay cycle),
and a long-running transaction anywhere in the cluster holds the xmin back
and delays (never loses) events. The relay exports the age of the oldest
untranslated fact and warns past 10 minutes.

### 7.3 Capture: one generic trigger (D-2)

One plpgsql function, `integration_capture()`, attached to each **active**
captured table as two triggers: `AFTER INSERT`, and `AFTER UPDATE` with a
generated `WHEN (OLD.a IS DISTINCT FROM NEW.a OR ...)` over the watched columns
(only for tables that watch something), so plpgsql is not even invoked for an
UPDATE that changes no watched column. It contains **no business logic**:

- Trigger arguments name the columns to watch for that table.
- On UPDATE it returns early when none of the watched columns changed
  (`OLD.col IS DISTINCT FROM NEW.col`).
- It inserts one `integration_fact` with the table name, the operation, the
  row id, and `old` / `new` as jsonb **restricted to the watched columns plus
  the row's keys** (not the whole row).
- It never raises for business reasons, so it cannot fail a domain
  transaction except on infrastructure errors.
- Session flag `app.integration_capture = 'off'` skips capture. Only data
  migrations and seeds that rewrite history in bulk may set it; the backfill
  covers what they skip.

Captured tables and watched columns. This is the **target** list
(`INTEGRATION_CAPTURED_TABLES`). Per D-10 a table is attached only in the PR
that ships its translator (`INTEGRATION_ACTIVE_CAPTURE_TABLES`, equal to the
translator registry's tables): none in PR 1; users, listings, partners, trials,
the catalog tables in PR 2; the billing tables in PR 3. Changes made before a
table is attached are not captured; the PR 5 backfill builds the initial state.

| Table | Watched | Becomes |
|---|---|---|
| `users` | INSERT; `email`, `display_name`, `first_name`, `last_name`, `contact_info`, `location`, lifecycle state | `user.created`, `user.updated`, `account.closed` |
| `accommodations`, `venues`, `experiences` | INSERT; `name`, `slug`, contact and location columns, `destination_id`, `owner_id`, `publication_status` | `listing.created`, `listing.updated`, `listing.status_changed` |
| `partners` | INSERT; `name`, `slug`, `contact_info`, `owner_user_id`, `presence_moderated`, `content_approved_at`, `revoked_at`, `deleted_at` | `listing.*` (mapping 8.6) |
| `trial` | INSERT; `status`, `ends_at` | `trial.started`, `trial.extended`, `trial.reopened`, `trial.ended` |
| `subscription` | INSERT; `status`, `plan_version_id`, `billing_option_id`, `succeeded_by_id` (keys also copy `cancellation_reason`, `service_ends_at`, `succeeded_at`, `created_at`) | `subscription.created`, `subscription.status_changed`, `subscription.plan_changed` |
| `covered_period` | INSERT; `released_at` | `payment.credited`, `payment.released` |
| `refund` | `status` (keys also copy `executed_at`, D-14) | `payment.refunded` (`kind: 'refund'`) |
| `reconciliation_mark` | INSERT; `chargeback_outcome` | `payment.refunded` (`kind: 'chargeback'`) on INSERT of a `CONTRACARGO` mark on a one-time addon instance only (its payment is not hung, 7.13); one `payment.chargeback_reversed` per payment of the mark when `chargeback_outcome` becomes `REVERSED` (D-6, D-13, 7.13) |
| `reconciliation_mark_payment` | INSERT | `payment.refunded` (`kind: 'chargeback'`) when its mark is `CONTRACARGO`: one per charged-back payment, including a second chargeback accumulated on an open mark (D-13, 7.13) |
| `billing_option` | `amount`; INSERT | `catalog.changed` (`price_set`), and the price-history read in 7.4 |
| `plan_version` | `sellable`, `current` | `catalog.changed` (`plan_published` / `plan_retired`) |
| `addon_product` | INSERT; `retired_at` | `catalog.changed` (`addon_published` / `addon_retired`) |

The attachments live in one extras file
(`packages/db/src/migrations/extras/061-hos2780-integration-capture.trigger.sql`,
idempotent, `RAISE EXCEPTION` on a missing table or column per HOS-1794). Its
spec list carries every target table with an `active` flag: every table's
columns are validated on each apply (so PR 2/3 cannot ship a typo), only active
ones are attached (`integration_capture_attach()`), and any other table loses
its triggers (`integration_capture_detach()`), so a re-apply converges. Tests
check that the SQL list equals `INTEGRATION_CAPTURED_TABLES`, that its `active`
flags and `pg_trigger` equal `INTEGRATION_ACTIVE_CAPTURE_TABLES`, and that the
active set equals the translator registry's tables.

### 7.4 Translation: pure TypeScript

One translator per captured table:
`translate({ fact, read }) → IntegrationEventDraft[]`.

- `fact` is the captured row change. `read` is a narrow read port: plan
  catalog, chain lookup, listing URL, user-closed check, previous credits of
  a chain.
- Translators are pure given `read`, so every case is a unit test with a fake
  `read`. This fulfils the contract's "unit tests per emitter".
- A fact can yield zero events (a watched column changed to a value no event
  cares about, a `LAPIDA` subscription) or several (a subscription INSERT
  with a successor link).
- Every draft is validated against its Zod schema before insert. A draft
  that fails, or an envelope over 256 KiB, is stored with `quarantined_at`
  set and never delivered. It is visible in admin and logged as an error.

**Reading state that is not in the fact.** Some fields come from other rows
at translation time, for example the plan name and the list price of a
billing option. Translation runs up to one cycle after the commit, so a
change committed in between could leak in. The rule that keeps it exact:
facts are translated in commit order within the batch. Before reading a
`billing_option` amount for a fact, the translator checks the rest of the
batch for a later `billing_option` fact on the same option, and if one
exists uses that fact's `old` amount. Plan versions are immutable once
published, so names and entitlements need no such check.

**`subject.vertical`**: from the row (`subscription.vertical`,
`trial.vertical`, the listing table, partner = `partner`). It is never null
for `trial.*`, `subscription.*` and `payment.*`, with one exception (D-12): a
`payment.refunded` / `payment.chargeback_reversed` of a one-time addon
instance payment (`data.subscriptionId: null`) takes the instance's vertical
by the add-on analytics rules (`readAddonFactSnapshot`: the target
subscription's vertical for `VERTICAL_SUBSCRIPTION`, the listing's for
`LISTING`, the product's only compatible vertical for `USER` / `GLOBAL`), and
is `null` when none exists: a `USER` / `GLOBAL` product compatible with
several verticals (the purchase stores none of them) or a `LISTING` instance
whose listing can no longer be read. The envelope check
(`checkIntegrationEventSubject`) accepts that null only for those two types
with `data.subscriptionId: null`.

**`subscription.plan_changed.direction`** (D-11, D-15), decided in this order:

1. `plan_migration` when S38 applied the change from a plan migration: the
   `subscription.scheduled_change_applied` event of that change (the one
   `readAppliedChange` already reads for `effectiveAt`) records a non-null
   `plan_migration_subscription_id`. It wins over the two rules below, so a
   same-plan, same-cycle `PRICE_INCREASE` and a migration that also moves the
   cycle are both `plan_migration`. Events written before D-15 lack the field
   and fall through. A succession, and the seed's
   `reanchorSubscriptionsToVersion` (which writes no S38 event), never are.
2. `cycle_change` when `from.planId === to.planId` and `from.cycleMonths !==
   to.cycleMonths`, decided before `changeDirection` is consulted, so a
   cycle-only change never needs that dependency.
3. Otherwise the verticals' `changeDirection` verdict (`upgrade` /
   `downgrade`), the one billing routes by. A subscriber's same-plan,
   same-cycle move to another plan version carries that verdict.

**Which S38 event a plan change fact reads (D-16).** `readAppliedChange` gets
the fact's `txid` and only considers events whose `new` pair is the fact's new
pair. Among them it returns the one whose recorded `txid` equals the fact's
(S38 writes `pg_current_xact_id()::text` from the same transaction, which is
the value the capture trigger stores as `integration_fact.txid`, savepoints
included). Failing that, it falls back to events written before D-16, which
record no `txid`: exactly one is used, several are refused as
`IntegrationFactUndecidedError` (`APPLIED_CHANGE_AMBIGUOUS`, the fact stays
raw and failed). An event recorded by another transaction is never picked.
With no event at all (the seed's raw-SQL reanchor) the capture instant stays,
as below. "The latest event onto the pair" was right only while the fact was
translated before the row changed again: A→B, B→A, A→B made the first A→B
fact read the second event, both facts built the same
`subscription.plan_changed:<to>:<toPlanVersionId>:<effectiveAt>` key, and
one real change was dropped by `ON CONFLICT DO NOTHING`. The txid makes the
lookup independent of relay lag.

**Dates the CRM stores come from the row (D-14).** Every event field that is
part of a natural key, or a date the CRM stores, must be reproducible from
stored data, because the PR 5 backfill builds synthetic facts from current
rows. Two such fields used to be the fact's `capturedAt` and now read a
column copied as a capture key:

- a succession's `subscription.plan_changed` `effectiveAt` (and `occurredAt`,
  and the `<effectiveAt>` of its natural key) is the predecessor's
  `succeeded_at`, written by S18 with `succeeded_by_id`;
- `payment.refunded.executedAt` (`kind: 'refund'`) is the refund's
  `executed_at`, written by the statement that moved it to `EXECUTED`; so is
  its envelope `occurredAt`.

Two more follow the same rule with columns that already existed:

- `subscription.created` `occurredAt` is the row's `created_at` (copied as a
  capture key; an INSERT fact without it is refused,
  `SUBSCRIPTION_WITHOUT_CREATION_INSTANT`);
- `payment.chargeback_reversed` `reversedAt` / `occurredAt` is the mark's
  `lifted_at`, written in the lift's UPDATE with the outcome; a reversal fact
  without it is refused (`CHARGEBACK_REVERSAL_WITHOUT_LIFT_INSTANT`), no longer
  dated with the capture instant.

What still uses the capture instant, because no stored column holds it:
`subscription.status_changed` `occurredAt` (the subscription stores no
status-change instant; its natural key is per fact and the backfill writes
its own `…:backfill` key for the current status, 7.11), and the `occurredAt`
/ `effectiveAt` of an anchor move with no S38 event (the seed's
`reanchorSubscriptionsToVersion`, a raw SQL write), which the backfill cannot
see as a change at all.

Both D-14 columns are paired with their trigger by a CHECK, so a fact without them
cannot be produced; if one appears anyway, the translator refuses it with
`IntegrationFactUndecidedError` (`SUCCESSION_WITHOUT_CLOSE_INSTANT`,
`REFUND_WITHOUT_EXECUTION_INSTANT`) instead of falling back to `capturedAt`.
Successions closed and refunds executed before migrations 0265 / 0266 carry an
**approximate** date: the predecessor's `updated_at` and the refund's
`created_at` at migration time. The successor plan of a succession (`to`) is
read as of that same `succeeded_at` (`readAnchorAt`), not the capture instant,
so the backfill rebuilds the same `to`; the S38 `effectiveAt` already came from
the recorded scheduled change.

**Account closure**: when the user is closed at translation time, the
translator drops personal fields from any event for that user (7.12 covers past events).

**Known v1 limitations of the non-billing translators (PR 2).**

- *Read live, not captured.* A listing's `city` and `destinationName` come
  from its `destination_id` (the nearest CITY/TOWN ancestor), and a partner's
  `publicUrl` from the owner's effective `partner_public_page` entitlement
  (gold). Both are read at translation time, so they reflect committed state
  up to one relay cycle after the fact (R-6). Neither has a fact of its own: a
  destination renamed or re-parented, or a partner moving between gold and
  silver, emits nothing until the listing or partner row itself changes.
- *Place columns are not captured.* `location` (accommodations, venues) and
  `meeting_point` (experiences, free text) are not watched: no event field
  derives from them, and capturing them would only copy addresses into
  `integration_fact`.
- *A shortened trial emits nothing* (owner, 2026-12-05). The contract has no
  shortening event: when a trial's `endsAt` moves earlier, no event is
  emitted, and the CRM keeps the later date until `trial.ended`.

**Known v1 limitations of the billing translators (PR 3).**

- *A chargeback on a held page add-on charge emits nothing* (owner,
  2026-12-05). When a chargeback hits a one-time page add-on charge that an
  open page-charge mark already holds, `addon-payment-chargeback.ts` only
  notes it on that mark and returns `ALREADY_MARKED`. It opens no
  `CONTRACARGO` mark, so no `payment.refunded` (`kind: 'chargeback'`) is
  emitted. Accepted: the held charge was never credited (no covered period,
  no commission), so the CRM would treat the event as a no-op anyway.

### 7.5 `sequence` for `payment.credited`

Hospeda computes it because only Hospeda knows the chain.

- **Chain:** follow `succeeds_id` back to the root subscription; `chainId` is
  the root's id. A `COMPLEMENTO` is its own chain.
- **Rule:** `sequence` = the 1-based rank of this period's `period_start`
  among the distinct `period_start` values of the chain that have ever had a
  credited `covered_period` (released or not), counting only `kind =
  'period'`.
- Consequences, each covered by a test (AC-10):
  - The first annual payment is `sequence = 1`; any cycle length counts as
    one period.
  - A released and re-credited period keeps its `sequence` and gets a new
    `creditId` (new `covered_period.id`).
  - A pause adds no period, so it does not advance `sequence`.
  - A late manual payment reimputed to a new `period_start` (6.3) counts at
    its new position, once.
  - After a succession (upgrade), the successor continues the predecessor's
    count.
- **`kind`** (D-4): every credit is `period` in v1. Investigation on
  2026-12-04 found no prorated credit path:
  - The 4 `covered_period` insert sites credit either a full provider charge
    of the subscription (`credit-payment.service.ts:196`, `periodStart =
    chargeCreatedAt`) or a registered manual installment.
  - An upgrade creates a successor subscription whose first charge is
    scheduled at the end of the predecessor's paid window
    (`successor-window-credit.ts`, HOS-2223). There is no delta charge.
  - `proratedAmount` in `packages/schemas/src/api/billing/plan-change.schema.ts`
    has no producer outside schemas and i18n.
  - `succession_retained_payment` moves an existing payment, and it inserts no
    `covered_period`.

  `proration` stays in the schema, unused. A tripwire test pins the 4 insert
  sites (AC-11b). A fifth credit path fails it and forces a review: if that
  path credits a prorated charge, add `covered_period.credit_kind` as decided
  in D-4.
- `periodEnd = periodStart + cycleMonths` (from the period's billing option).

Concurrency is not an issue: one relay translates at a time (7.2), in commit
order.

### 7.6 Delivery

Copies the `email_outbox` pattern.

- Fan-out creates `integration_delivery (client_id, event_id)` UNIQUE for
  every active client whose `event_types` include the event type, for
  non-historical, non-quarantined events. A client activated later does not
  get old events by push; it uses the feed or the backfill.
- Claim: `UPDATE … WHERE id IN (SELECT … WHERE status IN ('pending','failed')
  AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT 100 FOR UPDATE
  SKIP LOCKED) RETURNING …`, with a lease (`locked_until`); expired leases are
  recovered. Translate batches are 1000 facts per run.
- Request: contract headers, body = the envelope, 10 s timeout. Each attempt
  is signed with its own timestamp. During a secret rotation the header
  carries `v1=<new>,v1=<old>`.
- Outcome: 2xx → `delivered`. 5xx, timeout, network error, 408, 429 →
  `failed`, retry. Other 4xx → `failed`, retry too (contract).
- Backoff from the first attempt: 1 min, 5 min, 30 min, 2 h, 6 h, then every
  12 h. When the next attempt would fall more than 7 days after the first,
  the delivery becomes `dead`.
- `last_error` stores a class and a short message (`timeout`, `http_503`,
  `dns`, …), never a response body (it may echo personal data).
- `webhook_url` must be `https://` outside development and must not resolve
  to a private range in production (AC-13).
- Kill switch `HOSPEDA_INTEGRATIONS_RELAY_ENABLED=false` stops fan-out and
  delivery; translation and the feed keep working.

### 7.7 Clients, keys and secrets

- **API key:** 32 random bytes, shown once on creation or rotation, stored as
  `HMAC-SHA256(pepper, key)` hex in `api_key_hash`. The pepper is derived from
  `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY`. Lookup is an indexed equality on the
  hash, and the found row is still compared in constant time. During rotation
  `previous_api_key_hash` is accepted until `previous_api_key_expires_at`.
- **Signing secret:** must be recoverable to sign, so it is encrypted with
  `encryptSecret` under `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY`, its own blast
  radius like AI and social. Rotation keeps `previous_signing_secret_enc`
  until `previous_signing_secret_expires_at`; while it is set, every attempt
  is double-signed.
- Rotation grace period: request parameter, default 24 h, max 7 days.
- Neither value is ever logged. Admin responses never return them except the
  one-time reveal on creation or rotation.

### 7.8 Feed auth middleware

New `integrationClientAuth` middleware (`apiKeyMiddleware` stays single-key):

1. No `x-hospeda-integration-key` → 401.
2. Hash the key, look up `api_key_hash = $1 OR (previous_api_key_hash = $1
   AND previous_api_key_expires_at > now())` → none → 401.
3. `active = false` → 403.
4. Required scope missing → 403.
5. Sets `c.var.integrationClient`; injects a SYSTEM actor whose id is the
   client's uuid.

Rate limit: the existing rate-limit middleware, keyed by client id, 120
requests/min.

### 7.9 Routes

A new machine tier, `/api/v1/integrations/*`, mounted next to
`/api/v1/ai/social/*` and added to `apps/api/docs/route-architecture.md`.
Approved by the owner (D-5). The same PR documents `/api/v1/ai/social/*`,
which is the existing undocumented key-authenticated tier.

| Method | Path | Auth |
|---|---|---|
| GET | `/api/v1/integrations/events` | client key, scope `events:read` |
| GET | `/api/v1/integrations/catalog` | client key, scope `catalog:read` |
| GET | `/api/v1/admin/integrations/clients` | `INTEGRATION_CLIENT_VIEW` |
| POST | `/api/v1/admin/integrations/clients` | `INTEGRATION_CLIENT_MANAGE` |
| PATCH | `/api/v1/admin/integrations/clients/:id` (name, url, types, active) | `INTEGRATION_CLIENT_MANAGE` |
| POST | `/api/v1/admin/integrations/clients/:id/rotate-key` | `INTEGRATION_CLIENT_MANAGE` |
| POST | `/api/v1/admin/integrations/clients/:id/rotate-secret` | `INTEGRATION_CLIENT_MANAGE` |
| GET | `/api/v1/admin/integrations/deliveries?clientId&status` (page/pageSize) | `INTEGRATION_CLIENT_VIEW` |
| POST | `/api/v1/admin/integrations/deliveries/requeue` (`{ ids }` or `{ clientId, status }`) | `INTEGRATION_CLIENT_MANAGE` |
| POST | `/api/v1/admin/integrations/clients/:id/backfill` (`{ dryRun? }`) | `INTEGRATION_CLIENT_MANAGE` |
| GET | `/api/v1/admin/integrations/events/quarantined` (page/pageSize) | `INTEGRATION_CLIENT_VIEW` |

The feed serves only non-quarantined events of the client's subscribed
types, with `seq > after` ascending. Every admin mutation calls `auditLog`.
Requeue resets `attempts`, sets `status = 'pending'` and `next_attempt_at =
now()`, and starts a new 7-day window.

### 7.10 Catalog endpoint

Reuses `readSellablePlanCatalog` for plans and adds sellable addon products
(`retired_at IS NULL`). `trialDays` per vertical comes from the trial-role
plan version, and is `null` when the vertical's activation event is `null`
(partner). Verticals without sellable plans appear with `plans: []`. `ETag`
is the SHA-256 of the canonical JSON body without `generatedAt`;
`If-None-Match` → 304.

### 7.11 Historical backfill

A service plus an admin route and a script
(`pnpm integrations:backfill --client=crm [--dry-run]`).

- It runs the **same translators** over synthetic facts built from current
  rows (INSERT facts for users, listings, trials, subscriptions, covered
  periods, executed refunds; plus the recorded history of
  `subscription.scheduled_change_applied` and successions). There is no
  second implementation of the payload logic.
- `historical = true`, `occurred_at` = the real fact time, inserted in
  `occurred_at` order under the relay lock, so they get increasing `seq`.
- Idempotency is the `natural_key` UNIQUE index (`ON CONFLICT DO NOTHING`).
  Live translation and backfill write the same key for the same fact, so they
  cannot duplicate in either order.
- Backfill events are **not** pushed: the client pulls them from the feed.
  The admin route reports how many were inserted and skipped.
- Dates are read from the rows, never from the backfill instant (D-14):
  a succession's `effectiveAt` is the predecessor's `succeeded_at` and a
  refund's `executedAt` its `executed_at`. For rows written before migrations
  0265 / 0266 those dates are approximate (`updated_at` / `created_at` at
  migration time); the backfill output and the CRM guide say so.
- The synthetic fact of each recorded S38 event carries that event's recorded
  `txid` as its own (D-16), so `readAppliedChange` resolves it to the event it
  was built from and the backfill writes the key the live relay wrote. Events
  written before D-16 carry no `txid`: a subscription with a single one onto a
  pair resolves to it; one with several onto the same pair is reported as
  `APPLIED_CHANGE_AMBIGUOUS` instead of guessed.
- Intermediate history that was never recorded (past subscription statuses
  between creation and now, past user field values) cannot be rebuilt and is
  not invented. The backfill output and the CRM guide say so.

### 7.12 Retention and account closure

- `integration_fact` rows are deleted in the same transaction that translates
  them. Raw personal data never outlives one relay cycle, except while the
  relay is stopped.
- Daily job `integration-event-retention` deletes events older than 400 days
  whose deliveries are all `delivered` or `dead`; deliveries go with them (FK
  cascade).
- `integration_event` is append-only by trigger: UPDATE and DELETE are
  rejected unless the session sets `app.integration_retention = 'on'`
  (retention job) or `app.integration_pseudonymise = 'on'` (account
  closure).
- **`account.closed`**: from that point the translators drop personal fields
  for that user (7.4). Past `user.*` and owner-personal `listing.*` fields
  of that user are overwritten with the account's pseudonym by the closure
  transaction, and the personal columns of that user's failed facts (kept raw
  until requeued) are scrubbed. The closure transaction takes the relay lock
  first, waiting for it, so a relay run in flight commits before the rewrite
  and is rewritten too. The CRM is told to delete what it stored.

### 7.13 Chargeback outcome (D-6)

Hospeda records a chargeback only as a `CONTRACARGO` reconciliation mark
(`reconciliation-mark.dbschema.ts`, opened by
`reconciliation/chargeback/chargeback-detection.ts`). Lifting a mark sets
`lifted_at` / `lifted_by` and nothing else, so a lift cannot tell "the bank
reversed it in our favour" from "handled, the chargeback stands".

- New nullable column `reconciliation_mark.chargeback_outcome`
  (`UPHELD` | `REVERSED`), with a CHECK: non-null only when `reason =
  'CONTRACARGO'`, and required when such a mark has `lifted_at` set. Existing
  lifted `CONTRACARGO` rows are backfilled as `UPHELD` in the same migration,
  which is the conservative reading (no commission is given back).
- `lift-reconciliation-mark.service.ts` and
  `lift-reconciliation-mark-by-admin.service.ts` take `chargebackOutcome`,
  required for `CONTRACARGO` and rejected for any other reason (typed
  `ServiceError`, 422 from the route).
- The admin lift dialog shows a required choice for `CONTRACARGO` marks:
  "Contracargo firme" / "Revertido a favor de Hospeda".
- Events:
  - **One event per charged-back payment (D-13).** A second chargeback of
    another payment of the same subject while the `CONTRACARGO` mark is open
    does not open a mark: `openReconciliationMark` ACCUMULATES it (bumps the
    mark's `version`, hangs one more `reconciliation_mark_payment` row). So the
    event source is the hung row, not the mark:
    - `reconciliation_mark_payment` INSERT on a `CONTRACARGO` mark →
      `payment.refunded` with `kind: 'chargeback'` for that row's payment,
      `amountMinor` = payment amount, `partial: false`, `refundId: null`,
      `executedAt` = `occurredAt` = the row's `hung_at` (when that chargeback
      was recorded; the first row is hung in the mark's opening transaction).
      A stored instant, as `refund.executed_at` is for `kind: 'refund'` (D-14),
      so the backfill rebuilds the same value.
    - mark INSERT with `CONTRACARGO` → nothing for hung payments, so the first
      payment is emitted once. The one exception is the one-time addon path
      (`markAddonPaymentChargeback`, HOS-2391), which hangs no payment: that
      mark's INSERT emits `payment.refunded` for the payment its opening event
      names, at `placed_at`, unless that payment is also hung (then the hung
      row emits it). Both paths build the draft in one function
      (`translators/chargeback-drafts.ts`), so a (mark, payment) pair has one
      payload and one key.
  - `chargeback_outcome` → `REVERSED` → one `payment.chargeback_reversed` per
    payment of the mark (every hung row, plus the opening event's payment of
    an addon mark), all at `lifted_at`. A lifted mark takes no more payments,
    so the set is final when the event is built:
    `{ creditId|null; markId; paymentId|null; manualPaymentId|null;
    subscriptionId|null; chainId|null; sequence|null; amountMinor;
    reversedAt; currency: 'ARS' }` (nullable fields: D-12). `creditId` is placed first, mirroring `payment.refunded`.
  - `UPHELD` emits nothing; the chargeback already counted.
- **`creditId` resolution** (agreed with the CRM, 2026-12-05), for
  `payment.refunded` (`kind: 'refund'` and `'chargeback'`) and
  `payment.chargeback_reversed`:
  - `creditId` = the `covered_period.id` whose `payment_id` /
    `manual_payment_id` is the refunded or charged-back payment, whether the
    period is open or released.
  - `sequence` is that credit's `sequence` (7.5).
- **Payments without a covered period** (D-12). They are emitted, and each of
  `creditId`, `subscriptionId`, `chainId`, `sequence` is `null` only when the
  thing it names does not exist (`readRefundedPayment` in
  `translators/billing-credit.ts`):

  | The payment | `creditId`, `sequence` | `subscriptionId`, `chainId` | `subject` |
  |---|---|---|---|
  | credited a covered period | set | set | the subscription's |
  | uncredited, of a `PRINCIPAL` / `COMPLEMENTO` (a duplicate charge flagged `COBRO_DUPLICADO`; an uncredited manual payment) | `null` | set | the subscription's |
  | of a one-time addon instance (`payment.addon_instance_id`; also a `CONTRACARGO` mark on the instance, HOS-2391) | `null` | `null` | the instance owner; vertical per 7.4 |
  | of a `LAPIDA` | not emitted | not emitted | none exists |

  - A `LAPIDA` is the receipt tombstone of an unknown authorization's charge
    (`insertReceiptTombstone`): it has no user and no vertical, so no event
    can name a subject (`subject.userId` is required). Its refund or
    chargeback fact stays failed as `PAYMENT_WITHOUT_OWNER`, requeueable,
    until the owner decides (open question, section 12).
  - The amount of an uncredited manual payment is the billing option of its
    own `period_start` (AC-10).
  - The chargeback's payments are the ones hung on the mark
    (`reconciliation_mark_payment`). The one-time addon path
    (`markAddonPaymentChargeback`, HOS-2391) hangs none: the payment id
    travels only in the `reconciliation.mark_opened` event written in the
    INSERT's transaction, so the read port takes it from there. An addon
    mark with neither fails as `CHARGEBACK_WITHOUT_PAYMENT`; so does a
    reversal of a mark with no payment at all.
- **Contract change.** `payment.chargeback_reversed` is a new event type
  (additive, version 1). It must be added to the owner's contract document
  first. `docs/contract-v1.md` carries it as a proposed addendum until then.

## 8. Data model / contracts

### 8.1 Tables (new migration, next free number at implementation time)

Columns added to billing tables (D-14): `subscription.succeeded_at`
timestamptz NULL with CHECK `(succeeded_by_id IS NULL) = (succeeded_at IS
NULL)` (migration 0265, backfilled from `updated_at`), and `refund.executed_at`
timestamptz NULL with CHECK `(status = 'EXECUTED') = (executed_at IS NOT NULL)`
(migration 0266, backfilled from `created_at`). Both backfills run before
their CHECK.

`integration_fact`: `id` bigint identity, `txid` xid8 NOT NULL default
`pg_current_xact_id()`, `table_name`, `op` (`INSERT`/`UPDATE`), `row_id`
text, `old` jsonb NULL, `new` jsonb NOT NULL, `captured_at`. Index `(txid,
id)`.

`integration_event`

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | envelope `id` |
| seq | bigint NOT NULL UNIQUE | from `integration_event_seq`, only under the relay lock |
| type | varchar(64) NOT NULL | CHECK against `INTEGRATION_EVENT_TYPES` |
| version | smallint NOT NULL default 1 | |
| occurred_at | timestamptz NOT NULL | |
| subject_user_id | uuid NULL | `null` for `catalog.changed` |
| subject_vertical | varchar(16) NULL | |
| natural_key | text NOT NULL UNIQUE | |
| data | jsonb NOT NULL | |
| historical | boolean NOT NULL default false | |
| quarantined_at | timestamptz NULL | invalid payload or oversized |
| created_at | timestamptz NOT NULL default now() | becomes `emittedAt` |

Indexes: `(type, seq)`, `(subject_user_id)`.

`integration_client`: `id`, `slug` UNIQUE, `name`, `active`, `webhook_url`
NULL, `event_types varchar[]` (CHECK ⊆ catalog), `scopes varchar[]`,
`api_key_hash`, `previous_api_key_hash`, `previous_api_key_expires_at`,
`signing_secret_enc` jsonb, `previous_signing_secret_enc`,
`previous_signing_secret_expires_at`, `created_at`, `updated_at`,
`deleted_at`.

`integration_delivery`: `id`, `client_id` FK, `event_id` FK ON DELETE
CASCADE, UNIQUE `(client_id, event_id)`, `status` (`pending`, `delivered`,
`failed`, `dead`), `attempts`, `first_attempt_at`, `next_attempt_at`,
`locked_until`, `last_http_status`, `last_error`, `delivered_at`,
`created_at`, `updated_at`. Partial index `(next_attempt_at) WHERE status IN
('pending','failed')`.

### 8.2 Natural keys

`<txid>` is the producing transaction's id and `<factId>` the `integration_fact.id`,
both taken from the fact. A key that can recur within one transaction (the same
row updated twice) carries both: with `<txid>` alone the second change would hit
the `natural_key` index and be dropped, so the event would keep the intermediate
state. With `<factId>`, each change is its own event and the consumer, ordering by
`seq`, ends on the final state. A fact keeps its id when it is retried, so the key
stays idempotent. Consumers deduplicate by `id`, never by `naturalKey` (contract).

| Event | natural_key |
|---|---|
| user.created | `user.created:<userId>` |
| user.updated | `user.updated:<userId>:<txid>:<factId>` |
| listing.created | `listing.created:<vertical>:<listingId>` |
| listing.updated | `listing.updated:<vertical>:<listingId>:<txid>:<factId>` |
| listing.status_changed | `listing.status_changed:<vertical>:<listingId>:<from>:<to>:<txid>:<factId>` (backfill: `…:backfill`) |
| trial.started | `trial.started:<trialId>` |
| trial.extended | `trial.extended:<trialId>:<endsAt>` |
| trial.reopened | `trial.reopened:<trialId>:<endsAt>` |
| trial.ended | `trial.ended:<trialId>:<cycle endsAt>` |
| subscription.created | `subscription.created:<subscriptionId>` |
| subscription.status_changed | `subscription.status_changed:<subscriptionId>:<from>:<to>:<txid>:<factId>` (backfill: `…:backfill`) |
| subscription.plan_changed | `subscription.plan_changed:<toSubscriptionId>:<toPlanVersionId>:<effectiveAt>` |
| payment.credited | `payment.credited:<covered_period.id>` |
| payment.released | `payment.released:<covered_period.id>` |
| payment.refunded | `payment.refunded:<refundId>` / `payment.refunded:chargeback:<markId>:<payment>` |
| payment.chargeback_reversed | `payment.chargeback_reversed:<markId>:<payment>` |
| account.closed | `account.closed:<userId>` |
| catalog.changed | `catalog.changed:<reason>:<entityId>:<txid>:<factId>` |

`<effectiveAt>` of a succession `subscription.plan_changed` is the
predecessor's `succeeded_at`; of an S38 change, the scheduled change's
recorded `effective_at` (D-14). Both are stored, so live translation and the
backfill write the same key.

`<payment>` names the charged-back payment by source: `payment:<payment.id>`
for a provider payment, `manual_payment:<manual_payment.id>` for a manual
one (D-13). One mark can carry several payments, so the key is per (mark,
payment). Nothing had been emitted to production when the per-mark key was
replaced, so no stored key changes meaning.

A repeated MercadoPago webhook cannot produce two `payment.credited`: the
second attempt hits the open-period unique index on `covered_period` and
inserts no row, so there is no fact; and even if there were, `natural_key`
would reject it.

### 8.3 Zod schemas

`packages/schemas/src/integration/`: `integration-event-envelope.schema.ts`,
one `<type>.data.schema.ts` per event, `plan-ref.schema.ts`,
`integration-catalog.schema.ts`, `integration-client.schema.ts` (admin DTOs),
`INTEGRATION_EVENT_TYPES` (the DB CHECK is generated from it, like
`DOMAIN_EVENT_TYPES`) and `INTEGRATION_CAPTURED_TABLES`. Translators validate
with `.strict()`, so Hospeda never emits an undeclared field by accident.

### 8.4 Env vars

| Var | Purpose |
|---|---|
| `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` | Encrypts signing secrets and peppers key hashes. Secret, required in staging and prod when any client exists |
| `HOSPEDA_INTEGRATIONS_RELAY_ENABLED` | Kill switch for push (default `true`) |

Both go through the full env workflow (registry, `env.ts`, `.env.example`,
Coolify). The owner sets them; no redeploy without asking.

### 8.5 Permissions

`INTEGRATION_CLIENT_VIEW`, `INTEGRATION_CLIENT_MANAGE` (SUPER_ADMIN and
ADMIN), following the HOS-2349 template: enum, seed mapping, data migration,
route `requiredPermissions`, admin `beforeLoad` and sidebar.

### 8.6 Partner as a listing

| Partner state | Contract `status` |
|---|---|
| `deleted_at` set or `revoked_at` set | `ARCHIVED` |
| `presence_moderated = true` | `MODERATED` |
| `content_approved_at` set (gold or silver) | `PUBLISHED` |
| otherwise | `DRAFT` |

`publicUrl` is the partner page for gold and `null` for silver (no page,
HOS-294). `listing.status_changed` is emitted only when the mapped status
changes.

## 9. UX / UI behavior

Admin section **Plataforma → Integraciones** (admin-only, Tailwind +
Shadcn, TanStack Table):

- Client list: name, slug, active, webhook URL, subscribed types, pending /
  failed / dead counts, age of the oldest untranslated fact.
- Client detail: edit name, URL, types, active; "Rotar clave" and "Rotar
  secreto" with grace period, one-time reveal dialog with copy button and
  the warning that it will not be shown again.
- Deliveries tab: filter by status, last HTTP status and error, attempts,
  next attempt; "Reencolar" per row and "Reencolar todas las fallidas /
  muertas".
- Quarantined events list with the validation error.
- "Carga histórica" button with dry-run preview of counts.

All strings in `@repo/i18n` (es, en, pt).

## 10. Acceptance criteria

Capture and ordering

- **AC-1** A change in a transaction that rolls back leaves no
  `integration_fact` and no `integration_event` (integration test).
- **AC-2** Two concurrent transactions: A writes first and commits last. A
  reader that polled between the two commits still receives A's event
  afterwards, with a larger `seq` than everything it already saw
  (integration test with two connections).
- **AC-3** `integration_event` rejects UPDATE and DELETE outside the
  retention and pseudonymisation session flags.
- **AC-4** Every table in `INTEGRATION_CAPTURED_TABLES` has the capture
  trigger watching exactly the declared columns (test over `pg_trigger`).
- **AC-5** A subscription status change made through a raw SQL update that no
  service knows about still produces `subscription.status_changed`.

Translators (unit tests with a fake `read`, one per transition)

- **AC-6** Every row of the table in 7.3 has unit tests asserting event type,
  `subject` and the full `data`.
- **AC-6b** `subscription.plan_changed` carries `direction: 'cycle_change'`
  for a same-plan change of cycle (monthly → annual and back) without
  consulting `changeDirection`, and the `changeDirection` verdict whenever the
  plan changes, with or without a change of cycle (D-11).
- **AC-6c** A change applied by S38 whose `subscription.scheduled_change_applied`
  event records a non-null `plan_migration_subscription_id` carries
  `direction: 'plan_migration'`, without consulting `changeDirection`,
  including a same-plan same-cycle `PRICE_INCREASE` and a cross-cycle
  migration; an event without the field (or with null) keeps the D-11 rules; a
  succession is never `plan_migration`. S38 records the id (null for a
  subscriber's change) (D-15).
- **AC-7** `LAPIDA` subscriptions never produce `subscription.*`.
- **AC-8** Courtesy grants, permanent grants and promos never produce
  `payment.credited`.
- **AC-9** A promo-discounted payment emits `chargedAmountMinor` = amount
  charged, and list prices in `plan`. A price change committed between a
  credit and its translation does not leak into that credit's `plan` (7.4).
- **AC-10** A `MANUAL` subscription credited by a `REGISTERED` manual payment
  emits `source: 'manual'`, `paymentId: null`, `chargedAmountMinor` = the
  period's billing option amount.
- **AC-11** `sequence` cases from 7.5 each have a test: first monthly, first
  annual, renewal, release + re-credit, pause, late manual reimputation,
  upgrade succession.
- **AC-11b** Tripwire: a test fails if `covered_period` gains an insert site
  beyond the 4 listed in 7.5, naming D-4 in its message.
- **AC-12** A repeated MercadoPago webhook for the same payment produces one
  `payment.credited`.
- **AC-13a** Partner subscriptions and payments emit normally; partners emit
  no `trial.*`.
- **AC-13b** Every payment charged back on a `CONTRACARGO` mark emits one
  `payment.refunded` (`kind: 'chargeback'`), including a second chargeback
  accumulated on the open mark, and never two for the same payment (D-13).
  Lifting it requires an outcome: `UPHELD` emits nothing more and `REVERSED`
  emits one `payment.chargeback_reversed` per payment of the mark. Lifting it without an
  outcome is rejected (service and admin UI). Lifting a mark with any other
  reason does not ask for an outcome.

Delivery

- **AC-13** Push carries the contract headers; the signature verifies with
  the secret over `<timestamp>.<raw body>`; each retry has a fresh timestamp;
  during rotation two signatures are sent and each verifies with its secret.
  Non-https URLs are rejected outside development.
- **AC-14** Backoff schedule and `dead` after 7 days, driven by the test
  clock. 2xx, 4xx, 408, 429, 5xx and timeout each map as in 7.6.
- **AC-15** A client not subscribed to a type gets no delivery for it; an
  inactive client gets none; quarantined and historical events are never
  pushed.

Feed and catalog

- **AC-16** Feed: 401 without or with a wrong key, 403 inactive client, 400
  bad params, filters to subscribed types, paginates with `after`/`limit`,
  `hasMore` correct, old key accepted during the grace period and rejected
  after it.
- **AC-17** Contract test: every translator output in the suite and every
  file in `docs/examples/` validates `.strict()` against its Zod schema.
- **AC-18** Catalog returns only sellable current plans, empty `plans` for
  verticals without any, `trialDays: null` for partner, and 304 on a matching
  `If-None-Match`.

Backfill, admin, retention

- **AC-19** Backfill twice yields the same events. Backfill concurrent with
  live translation duplicates nothing. Events come out in `occurred_at` order
  with `historical: true`.
- **AC-20** A static guard fails if anything other than the relay and the
  backfill writes `integration_event`, or anything other than the capture
  trigger writes `integration_fact`.
- **AC-21** Admin endpoints enforce permissions, audit every mutation, and
  never return a stored key or secret except the one-time reveal.
- **AC-22** After `account.closed`, no event for that user carries personal
  fields, and that user's past events are pseudonymised.
- **AC-23** Retention removes only events past 400 days whose deliveries are
  all terminal. Translated facts are gone after the relay run.

Hand-off

- **AC-24** `docs/examples/<type>.json` with one realistic synthetic event
  per type (14 files) and `docs/crm-setup.md` with the staging setup steps.

## 11. Risks

- **R-1 The trigger is SQL.** Mitigation: it is one generic function with no
  business logic, its table/column list is checked against TS (AC-4), and
  each affected schema file gets a header pointing at it.
- **R-2 A long transaction delays the feed.** Events are never lost (7.2).
  Mitigation: lag metric and warning.
- **R-3 Personal data leaves Hospeda, and sits briefly in
  `integration_fact`.** Only `user.*` and `listing.*` carry it, only to
  subscribed clients, over HTTPS with signatures. Facts are deleted on
  translation, and account closure propagates.
- **R-4 Write overhead on hot tables.** One extra insert per watched change,
  skipped early when no watched column changed. Bulk data migrations can turn
  capture off (7.3).
- **R-5 Billing surface.** Triggers sit on billing tables, and D-6 changes an
  admin billing operation (the lift of a reconciliation mark). Per repo rules
  the staging billing smoke runs before merge. Admin billing ops count as
  billing CORE, so the production section runs too for the PR carrying D-6.
- **R-6 Translation reads live state.** Bounded to one cycle and made exact
  for prices (7.4). Any other mutable field read at translation time must
  get the same treatment; the translator review checks it. Accepted in v1
  without it: a listing's `city` / `destinationName` and a partner's
  `publicUrl` (gold entitlement), which are read live and have no fact of
  their own (7.4, known v1 limitations).

## 12. Open questions (owner)

Resolved ones are in section 2. Open:

- **OQ-9** A refund or chargeback of a `LAPIDA` payment has no owner (7.13,
  D-12): emit nothing, or something else? Until decided its fact stays
  failed and requeueable (`PAYMENT_WITHOUT_OWNER`).

- **OQ-1** Decided: D-5.
- **OQ-2** Decided: D-1.
- **OQ-3** Decided: D-2.
- **OQ-4** Decided: D-6.
- **OQ-5** Decided: D-7.
- **OQ-6** Decided: D-8.
- **OQ-7** Decided: D-9.
- **OQ-8** Decided: D-4.

## 13. Implementation notes

Order, as separate PRs to `staging`. None carries `Closes HOS-2780` except
the last.

1. **PR 1 — Foundation:** schemas package, tables + migration, capture
   function and attach/detach helpers with **no table attached** (D-10),
   append-only trigger, relay translate step with the ordering, static guards
   (AC-1..5, AC-20). AC-1/2/5 attach their table inside the test only.
2. **PR 2 — Translators, non-billing:** users, listings, partners, trials,
   account closure, catalog (AC-6, 13a, 22). Activates the capture of exactly
   those tables (`INTEGRATION_ACTIVE_CAPTURE_TABLES` + extras `active` flags).
3. **PR 3 — Translators, billing:** subscription, covered period, refund,
   chargeback, plan changes, `sequence`, plus the D-6 mark outcome (column,
   lift service, admin field) (AC-7..12, 13b). Activates the capture of the
   billing tables. Billing smoke: staging and production sections.
4. **PR 4 — Delivery + feed + catalog:** clients, auth middleware, fan-out
   and delivery steps, routes, env vars (AC-13..18).
5. **PR 5 — Admin + backfill + retention + hand-off docs** (AC-19, 21, 23,
   24). Carries `Closes HOS-2780`.

Staging setup for the CRM goes in `docs/crm-setup.md`: create the `crm`
client in the admin (all v1 types, staging webhook URL from the owner), copy
the one-time key and secret into the CRM's `HOSPEDA_INTEGRATION_KEY` and
`HOSPEDA_WEBHOOK_SECRET`, set `HOSPEDA_API_URL`, run the backfill, and verify
deliveries in the admin.

## 14. Linear

Canonical tracking: HOS-2780
