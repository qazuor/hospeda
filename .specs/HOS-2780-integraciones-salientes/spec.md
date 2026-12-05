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
clients** that subscribe to them. Every fact is written to an outbox table in
the same transaction as the domain change that produces it. A cron relay
gives each committed fact a commit-safe sequence number, fans it out to the
subscribed clients and pushes it to their webhook with an HMAC signature and
retries. Clients can also pull the same events from a feed, and read the
current plan catalog.

The first client is the Hospeda CRM (`crm`). Nothing in the design is
CRM-specific: a new consumer is a new `integration_client` row with its own
event types, secret and key.

The external contract (envelope, headers, signature, feed, catalog, the 12
event types and their `data`) is the owner's document **"Spec 113 — Contrato
de integración Hospeda → CRM (v1)"**, reproduced in `docs/contract-v1.md` of
this folder. This spec does not restate it; it says how Hospeda fulfils it
and where it deviates (section 6.2, one internal deviation that keeps the
wire contract intact).

## 2. Problem

Hospeda has no way to tell an external system what happened.

- `domain_event` is an append-only audit log with no relay, no consumer
  cursor and no per-consumer filtering.
- It lacks most facts the CRM needs: there is no event for a credited
  payment, a trial start or end, a refund, a subscription status change
  (subscription status is written from **52 call sites in 43 files**, see
  5.3) or a user change.
- The only machine-auth tier (`createApiKeyRoute`, `/api/v1/ai/social/*`)
  checks one static key from env. It cannot hold several clients or two live
  keys during a rotation.
- There is no outbound HMAC signing anywhere in the codebase.

## 3. Goals

- **G-1** Transactional outbox `integration_event`: rollback means no event.
- **G-2** Commit-safe ordering: a reader by `after=seq` never skips an event
  that committed late.
- **G-3** Generic clients (`integration_client`) with subscribed types,
  signing secret and API key, both rotatable without downtime.
- **G-4** Push deliveries (`integration_delivery`) with the contract's retry
  policy, signed per attempt.
- **G-5** Pull feed and catalog endpoints authenticated per client.
- **G-6** All 12 v1 event types plus `catalog.changed`, emitted from every
  code path that produces the fact.
- **G-7** Idempotent historical backfill per client.
- **G-8** Admin: clients, rotation, activation, failed/dead deliveries,
  requeue, audited.
- **G-9** Zod schemas for envelope and every `data` in `@repo/schemas`,
  enforced by a contract test, plus one synthetic example per type for the
  CRM's own contract tests.

## 4. Non-goals

- **NG-1** Commands from a client into Hospeda (next phase). The client
  model leaves room for key scopes (`scopes text[]`, only `events:read` and
  `catalog:read` exist in v1).
- **NG-2** Commission or earnings logic. The CRM does it.
- **NG-3** Changing billing behaviour. Billing code only gains emitter calls.
- **NG-4** Ordered delivery. Consumers order by `seq` and dedupe by `id`.
- **NG-5** Replacing `domain_event`. Both coexist; they answer different
  questions (audit vs. integration).
- **NG-6** Email templates for the CRM (HOS-2686). Coordination only: the
  `integration_client` model is the auth that HOS-2686 can reuse if it picks
  "Hospeda as source" (OQ-6).

## 5. Current baseline

Verified against `origin/staging` on 2026-12-04. Paths are relative to the
repo root.

### 5.1 Infrastructure to reuse

| Need | Existing piece |
|---|---|
| Outbox with lease and `FOR UPDATE SKIP LOCKED` | `email_outbox` + `emailOutboxModel.claim()` (`packages/db/src/models/email-outbox/email-outbox.model.ts`), sender job `apps/api/src/cron/jobs/email-outbox-sender.job.ts` |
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

### 5.2 Where each fact is produced today

| Event | Producer(s) | Choke point? |
|---|---|---|
| `user.created` | Better Auth `databaseHooks.user.create.after` (`apps/api/src/lib/auth.ts:837`) | Yes |
| `user.updated` | `UserService.update` (`packages/service-core/src/services/user/user.service.ts`), Better Auth email change, admin edits; no `user.update` hook | **No** |
| `listing.created/updated` | Accommodation, venue, experience services; partner create/update in `alliance-lead.partner-provisioning.ts`, `partner-direct-create.service.ts`, `routes/partners/admin/*`, `partner.service.ts` | **No** |
| `listing.status_changed` | `listingPublicationModel.setPublicationStatus` + `insertStatusChangedEvent` via `apps/api/src/utils/listing-publication/ports.ts:157,163` | Yes (3 verticals). Partner has no publication status (5.4) |
| `trial.started` | `trial-machine-ports.ts:78`, `listing-publication/ports.ts:278`, `cutover-v6-trials.ts:231` (one-off cutover) | 2 live sites |
| `trial.extended` | `trial-machine-ports.ts:148` `moveEndsAt` (already writes `domain_event` at :185) | Yes |
| `trial.ended` | `trial-machine-ports.ts:120` `markConverted`, `:132` `markExpired` | Yes |
| `subscription.created` | Subscription insert sites (checkout, succession successor, complement, manual) | **No** (to count in T-001) |
| `subscription.status_changed` | **52 `.update(subscriptions)` sites in 43 files**, no central transition function | **No** |
| `subscription.plan_changed` (upgrade) | Succession closes in `succession-close-writes.ts:45,65` and `successor-cut-writes.ts:56` (S18) | Yes |
| `subscription.plan_changed` (downgrade) | `apply-scheduled-change.service.ts:103` (S38, writes `subscription.scheduled_change_applied`) | Yes |
| `payment.credited` | `covered_period` inserts: `credit-payment.service.ts:196`, `register-manual-payment.service.ts:233`, `manual-payment-reimputation.ts:44`, `register-unallocated-manual-payment.service.ts:195` | 4 sites, no model method |
| `payment.released` | `covered_period.released_at` writers: `apply-executed-refund.service.ts:78`, `settle-external-refund.service.ts:238` | 2 sites |
| `payment.refunded` | Same two refund services (refund `EXECUTED`) | 2 sites |
| chargeback | **No persisted transition.** `CHARGED_BACK` is declared and never written; detection opens reconciliation mark `CONTRACARGO` (`reconciliation/chargeback/chargeback-detection.ts:24`) and triggers S6/S12 | See OQ-4 |
| `account.closed` | `account-closure.service.ts:182` | Yes |
| `catalog.changed` | `setCyclePrice` (`pricing/cycle-price.service.ts:196`), `publishPlanVersion` (`plan-publication.service.ts:110`), addon version publication (`addon-version-publication.service.ts:206`), plan retirement, addon retirement | Yes, per action |

### 5.3 Facts about the data that shape the design

- `covered_period` rows exist **only** for real money: a CHECK forces exactly
  one of `payment_id` / `manual_payment_id`. Courtesy grants, permanent grants
  and promos live in their own tables. So "no `payment.credited` for
  courtesies" holds by construction.
- `covered_period` has no `period_end`, no `kind` and no release reason.
- Manual reimputation (`register-late-manual-payment.service.ts`) never
  releases a covered period: the declared-unpaid installment has no row; the
  row is first inserted at the new period. So `payment.released` with
  `reason: 'reimputed'` only appears if a credited manual period is later
  moved, which the current code does not do (OQ-5).
- Proration has no table or column. `succession_retained_payment` is a
  separate table with its own release reasons, not linked to
  `covered_period`.
- `users.contact_info` (jsonb: `mobilePhone`, `whatsapp`, `workPhone`,
  `homePhone`, …) and `users.location` (jsonb: `city`, `region`, …) hold the
  personal fields.
- Account closure overwrites personal fields with a pseudonym
  (`buildAccountEmailPseudonym`, `ACCOUNT_CLOSURE_PERSONAL_FIELDS`).
- The main pg pool sets **no** `statement_timeout`, `lock_timeout` or
  `idle_in_transaction_session_timeout`. A transaction can stay open for an
  unbounded time, so a "skip the last 60 s" cursor is not safe here.

### 5.4 Partners

A partner is not a listing: it has no `publication_status`. Its visibility is
`presence_moderated`, `content_approved_at`, `revoked_at`, `deleted_at`, and
only gold partners have a public page (HOS-294). The contract still lists
partner as a listing vertical. Mapping in 7.6.

## 6. Proposed design

### 6.1 Components

```
domain transaction ──► integration_event (seq NULL, txid = pg_current_xact_id())
                              │
cron integration-relay (every minute, advisory lock)
  1. sequence:  assign seq to committed rows, in commit-safe order
  2. fan-out:   one integration_delivery per (active client subscribed to type)
  3. deliver:   claim due deliveries (SKIP LOCKED), sign, POST, schedule retry
                              │
GET /api/v1/integrations/events   ◄── reads sequenced rows only
GET /api/v1/integrations/catalog  ◄── live read + ETag
```

New code lives in a new service folder
`packages/service-core/src/services/integration/` (emit helper, sequencer,
fan-out, delivery, backfill, catalog) and `apps/api/src/routes/integrations/`
(feed, catalog, admin). The emit helper is the only writer of
`integration_event`; a static guard enforces it (AC-20).

### 6.2 Commit-safe cursor (the one deviation, internal only)

The contract suggests `seq bigint identity` and leaves the safe-cursor
mechanism to this spec. An identity assigned at insert is unsafe: transaction
A takes seq 9, B takes seq 10, B commits, a reader serves 10 and advances,
then A commits and 9 is never served. Without a statement or idle timeout on
the pool (5.3), "older than 60 s" does not fix it.

**Decision (owner, 2026-12-04, OQ-2): `seq` is assigned after commit by the
relay, not at insert.**

- Each row is inserted with `seq NULL` and `txid xid8 NOT NULL DEFAULT
  pg_current_xact_id()`.
- The relay's sequencing step runs under `pg_advisory_xact_lock` (one
  sequencer at a time) and assigns `seq = nextval(integration_event_seq)` to
  rows where `seq IS NULL AND txid < pg_snapshot_xmin(pg_current_snapshot())`,
  ordered by `(txid, created_at, id)`, in batches.
- `txid < xmin` means the producing transaction is finished. A visible row
  with a finished txid is committed. Any row that becomes visible later has a
  txid ≥ today's xmin, so it is sequenced later and gets a larger `seq`.
  Every sequenced `seq` is final and gaps never get filled afterwards.
- The feed and push only ever see rows with `seq IS NOT NULL`.

The wire contract does not change: `seq` is still unique and monotonic,
`after=<seq>` still works, and consumers still order by `seq`. The cost is
latency: an event becomes visible at the next relay run (≤ 1 min), and a
long-running transaction anywhere in the cluster holds the xmin back and
delays (never loses) events. The relay exports the oldest unsequenced age as
a metric and logs a warning past 10 minutes.

Rejected alternatives:

1. *Serve only `created_at < now() - 60 s`* — needs a hard transaction
   timeout the pool does not have; adding one cluster-wide is a separate,
   risky change.
2. *Expose `(txid, seq)` as an opaque cursor* — breaks the contract's numeric
   `after`/`nextAfter`.

### 6.3 Emitting: choke points first, triggers where there are none

Two emit mechanisms, chosen per fact by one rule: **use a TypeScript emitter
at a domain choke point when one exists (or can be created by moving the
write into a model method); use a database trigger only when the fact is a
column change on one table, its payload is derivable from that row, and no
choke point exists.**

| Event | Mechanism | Where |
|---|---|---|
| `user.created` | TS | Better Auth `user.create.after`. That hook runs after the insert commits, so the emit goes in a `user.create` **database hook in the same transaction** if Better Auth exposes one; otherwise via the trigger below on `INSERT` (T-001 verifies which) |
| `user.updated` | Trigger | `AFTER UPDATE ON users` when any of `email`, `display_name`, `first_name`, `last_name`, `contact_info` phone keys, `location.city/region` changed, and the user is not closed |
| `listing.created/updated` | Trigger | `AFTER INSERT/UPDATE` on `accommodations`, `venues`, `experiences`, `partners`, filtered to the contract's fields (name, slug, city, destination, email, phone, whatsapp) |
| `listing.status_changed` | TS | Publication ports, next to `insertStatusChangedEvent`. Partner: trigger on the visibility columns, mapped per 7.6 |
| `trial.*` | TS | `trial-machine-ports.ts` and `listing-publication/ports.ts` |
| `subscription.created` | Trigger | `AFTER INSERT ON subscription` where `class <> 'LAPIDA'` |
| `subscription.status_changed` | Trigger | `AFTER UPDATE OF status ON subscription` where old ≠ new and `class <> 'LAPIDA'` |
| `subscription.plan_changed` | TS | S18 succession close (upgrade), S38 apply-scheduled-change (downgrade) |
| `payment.credited` | TS | New `coveredPeriodModel.insertCredit({…, tx})`; the 4 insert sites call it |
| `payment.released`, `payment.refunded` | TS | New `coveredPeriodModel.release({…, reason, tx})`; the 2 refund services call it |
| `account.closed` | TS | `account-closure.service.ts`, same transaction |
| `catalog.changed` | TS | `setCyclePrice`, `publishPlanVersion`, plan retirement, addon version publication, addon retirement |

Why triggers for `subscription.*`: 52 write sites with no central function.
Hooking each one in TypeScript is a large diff that the next new write site
silently escapes. A trigger covers every current and future writer, in the
same transaction, by construction. The same reasoning applies to user and
listing field edits.

Triggers live in the extras carril
(`packages/db/src/migrations/extras/0NN-integration-event-triggers.sql`,
idempotent, `RAISE EXCEPTION` on a missing table per HOS-1794). The payload
pieces that both mechanisms need (`PlanRef`, `chainId`) are **one SQL
function each** (`integration_plan_ref(plan_version_id, billing_option_id)`,
`integration_chain_id(subscription_id)`); the TS emitters call the same
functions through the transaction, so there is one definition.

A trigger may write only the envelope columns plus a `data` built from the
row and those functions. It never calls out and never fails the domain
transaction for a payload problem: payload validity is enforced by the
contract test (AC-17) and by a relay-side Zod check that moves an invalid
event to a quarantine status instead of delivering it (7.1).

### 6.4 `sequence` for `payment.credited`

Hospeda computes it because only Hospeda knows the chain.

- **Chain:** follow `succeeds_id` back to the root subscription; `chainId` is
  the root's id. A `COMPLEMENTO` is its own chain (its own root).
- **Rule:** `sequence` = the 1-based rank of this period's `period_start`
  among the distinct `period_start` values of the chain that have ever had a
  credited `covered_period` (released or not), counting only `kind =
  'period'`.
- Consequences, each covered by a test (AC-10):
  - The first annual payment is `sequence = 1`. Any cycle length counts as
    one period.
  - A released and re-credited period keeps its `sequence` and gets a new
    `creditId` (new `covered_period.id`).
  - A pause adds no period, so it does not advance `sequence`.
  - A late manual payment reimputed to a new `period_start` (5.3) counts at
    its new position, once.
  - After a succession (upgrade), the successor continues the predecessor's
    count.
- **`kind = 'proration'`**: a covered period credited through the succession
  window credit (`successor-window-credit.ts`) or a retained payment moved by
  succession. It repeats the `sequence` of the last `period` credit and does
  not advance it. T-001 confirms these are the only proration paths before
  the emitter is written; if another exists, the spec is amended first.
- `periodEnd = periodStart + cycleMonths` (from the period's billing option).

Concurrency: two credits for the same chain serialise on the chain root row
(`SELECT … FOR UPDATE` on the root subscription inside `insertCredit`), so
two concurrent credits cannot get the same rank.

### 6.5 Delivery

Copies the `email_outbox` pattern.

- Fan-out creates `integration_delivery (client_id, event_id)` UNIQUE for
  every active client whose `event_types` include the event type. A client
  activated later does not get old events by push; it uses the feed or the
  backfill.
- Claim: `UPDATE … WHERE id IN (SELECT … WHERE status IN ('pending','failed')
  AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT n FOR UPDATE
  SKIP LOCKED) RETURNING …`, setting a lease (`locked_until`).
  Expired leases are recovered.
- Request: contract headers, body = the envelope, 10 s timeout, body ≤ 256
  KiB (an oversized event is quarantined, never truncated). Each attempt is
  signed with the attempt's own timestamp. During a secret rotation the
  header carries `v1=<new>,v1=<old>`.
- Outcome: 2xx → `delivered`. 5xx, timeout, network error, 408, 429 →
  `failed`, retry. Other 4xx → `failed`, retry too (contract).
- Backoff from the first attempt: 1 min, 5 min, 30 min, 2 h, 6 h, then every
  12 h; when the next attempt would fall more than 7 days after the first,
  the delivery becomes `dead`.
- `last_error` stores a class and a short message (`timeout`, `http_503`,
  `dns`, …), never a response body (it may echo personal data).
- No SSRF guard is needed beyond the obvious, since only admins set
  `webhook_url`, but the URL must be `https://` outside development and must
  not resolve to a private range in production (AC-13).

### 6.6 Clients, keys and secrets

- **API key:** 32 random bytes, shown once on creation or rotation, stored as
  `HMAC-SHA256(pepper, key)` hex in `api_key_hash` (pepper =
  `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY`-derived). Lookup is by hash, so it
  is an indexed equality and the comparison of the found row is still done in
  constant time. During rotation `previous_api_key_hash` is accepted until
  `previous_api_key_expires_at`.
- **Signing secret:** must be recoverable to sign, so it is encrypted with
  `encryptSecret` under the new master key
  `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` (own blast radius, like AI and
  social). Rotation keeps `previous_signing_secret_enc` until
  `previous_signing_secret_expires_at`; while it is set, every attempt is
  double-signed.
- Rotation grace period: request parameter, default 24 h, max 7 days.
- Neither value is ever logged; admin responses never return them except the
  one-time reveal on creation or rotation.

### 6.7 Feed auth middleware

New `integrationClientAuth` middleware (not a change to `apiKeyMiddleware`,
which stays single-key):

1. No `x-hospeda-integration-key` → 401.
2. Hash the key, look up `api_key_hash = $1 OR (previous_api_key_hash = $1
   AND previous_api_key_expires_at > now())` → none → 401.
3. `active = false` → 403.
4. Required scope missing → 403.
5. Sets `c.var.integrationClient`; injects a SYSTEM actor whose id is the
   client's uuid.

Rate limit: the existing rate-limit middleware, keyed by client id, 120
requests/min.

### 6.8 Routes

A new machine tier, `/api/v1/integrations/*`, mounted next to
`/api/v1/ai/social/*` and added to `apps/api/docs/route-architecture.md`.
This is a route-architecture change and needs owner approval (OQ-1).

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
| POST | `/api/v1/admin/integrations/clients/:id/backfill` | `INTEGRATION_CLIENT_MANAGE` |

Every admin mutation calls `auditLog`. Requeue resets `attempts`, `status =
'pending'`, `next_attempt_at = now()` and starts a new 7-day window.

### 6.9 Catalog endpoint

Reuses `readSellablePlanCatalog` for plans and adds sellable addon products
(`retired_at IS NULL`). `trialDays` per vertical comes from the trial-role
plan version; `null` when the vertical's activation event is `null`
(partner). Verticals without sellable plans appear with `plans: []`. `ETag`
= SHA-256 of the canonical JSON body without `generatedAt`; `If-None-Match`
→ 304.

### 6.10 Historical backfill

A service plus an admin route and a `hops`-runnable script
(`pnpm integrations:backfill --client=crm [--dry-run]`).

- Generates, from current tables, the events that would have been emitted:
  `user.created`, `listing.created` (+ current `listing.status_changed` as
  one event with `previousStatus: null`), `trial.started` /
  `trial.ended`, `subscription.created`, `subscription.status_changed` for
  the current status, `subscription.plan_changed` from succession and
  `subscription.scheduled_change_applied` history, `payment.credited` and
  `payment.released` from `covered_period`, `payment.refunded` from `refund`
  `EXECUTED`, `account.closed`.
- `historical = true`, `occurred_at` = the real fact time, inserted in
  `occurred_at` order so they get increasing `seq`.
- Idempotency is the `natural_key` UNIQUE index: the live emitter and the
  backfill write the same key for the same fact (`ON CONFLICT (natural_key)
  DO NOTHING`), so they cannot duplicate in either order.
- Backfill events are **not** pushed (a burst of thousands of webhooks): the
  route only inserts them; the client pulls them from the feed. The admin
  route shows how many were inserted and skipped.
- Intermediate history that was never recorded (past subscription statuses
  between creation and now, past user field values) cannot be rebuilt and is
  not invented. This limit is written in the backfill's output and in the
  CRM guide.

### 6.11 Retention and account closure

- Daily job `integration-event-retention`: deletes events older than 400 days
  whose deliveries are all `delivered` or `dead`; deliveries go with them
  (FK cascade). Append-only is enforced by a trigger that rejects UPDATE of
  any column other than `seq` (set once, NULL → value) and rejects DELETE
  unless the session sets `app.integration_retention = 'on'`, which only the
  retention job does.
- **`account.closed`**: after it, the emitters write no personal fields for
  that user (`user.updated` is suppressed; `listing.*` keep listing data but
  drop owner-personal fields). Past events are pseudonymised in place by the
  closure transaction: personal fields in `data` of that user's `user.*`
  events are overwritten with the same pseudonym the account gets (the
  append-only trigger allows this one update via the same session flag,
  `app.integration_pseudonymise = 'on'`). The CRM is told to delete what it
  stored.

## 7. Data model / contracts

### 7.1 Tables (new migration, next free number at implementation time)

`integration_event`

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | envelope `id` |
| seq | bigint UNIQUE NULL | set once by the sequencer |
| txid | xid8 NOT NULL default `pg_current_xact_id()` | |
| type | varchar(64) NOT NULL | CHECK against the TS catalog `INTEGRATION_EVENT_TYPES` |
| version | smallint NOT NULL default 1 | |
| occurred_at | timestamptz NOT NULL | |
| subject_user_id | uuid NULL | `null` for `catalog.changed` |
| subject_vertical | varchar(16) NULL | |
| natural_key | text NOT NULL UNIQUE | |
| data | jsonb NOT NULL | |
| historical | boolean NOT NULL default false | |
| quarantined_at | timestamptz NULL | invalid payload or oversized; never delivered, visible in admin |
| created_at | timestamptz NOT NULL default now() | becomes `emittedAt` |

Indexes: partial `(txid, created_at, id) WHERE seq IS NULL`; `(seq)`;
`(subject_user_id)`; `(type, seq)`.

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

### 7.2 Natural keys

| Event | natural_key |
|---|---|
| user.created | `user.created:<userId>` |
| user.updated | `user.updated:<userId>:<txid>` |
| listing.created | `listing.created:<vertical>:<listingId>` |
| listing.updated | `listing.updated:<vertical>:<listingId>:<txid>` |
| listing.status_changed | `listing.status_changed:<vertical>:<listingId>:<from>:<to>:<txid>` (backfill: `…:backfill`) |
| trial.started | `trial.started:<trialId>` |
| trial.extended | `trial.extended:<trialId>:<endsAt>` |
| trial.ended | `trial.ended:<trialId>` |
| subscription.created | `subscription.created:<subscriptionId>` |
| subscription.status_changed | `subscription.status_changed:<subscriptionId>:<from>:<to>:<txid>` (backfill: `…:backfill`) |
| subscription.plan_changed | `subscription.plan_changed:<toSubscriptionId>:<toPlanVersionId>:<effectiveAt>` |
| payment.credited | `payment.credited:<covered_period.id>` |
| payment.released | `payment.released:<covered_period.id>` |
| payment.refunded | `payment.refunded:<refundId>` / `payment.refunded:chargeback:<markId>` |
| account.closed | `account.closed:<userId>` |
| catalog.changed | `catalog.changed:<reason>:<entityId>:<txid>` |

MercadoPago repeating a webhook cannot produce two `payment.credited`: the
second attempt hits the open-period unique index on `covered_period` before
any emit, and even if it did not, `natural_key` would reject it.

### 7.3 Zod schemas

`packages/schemas/src/integration/`: `integration-event-envelope.schema.ts`,
one `<type>.data.schema.ts` per event, `plan-ref.schema.ts`,
`integration-catalog.schema.ts`, `integration-client.schema.ts` (admin
DTOs), and `INTEGRATION_EVENT_TYPES` as the single catalog (the DB CHECK is
generated from it, like `DOMAIN_EVENT_TYPES`). All `data` schemas are
`.passthrough()` on read for forward compatibility and `.strict()` in the
contract test so Hospeda never emits an undeclared field by accident.

### 7.4 Env vars

| Var | Purpose |
|---|---|
| `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` | Encrypts signing secrets and peppers key hashes. Secret, required in staging and prod when any client exists |
| `HOSPEDA_INTEGRATIONS_RELAY_ENABLED` | Kill switch for push (default `true`); the feed keeps working when off |

Both go through the full env workflow (registry, `env.ts`, `.env.example`,
Coolify). Owner sets them; no redeploy without asking.

### 7.5 Permissions

`INTEGRATION_CLIENT_VIEW`, `INTEGRATION_CLIENT_MANAGE` (SUPER_ADMIN and
ADMIN), following the HOS-2349 template: enum, seed mapping, data migration,
route `requiredPermissions`, admin `beforeLoad` and sidebar.

### 7.6 Partner as a listing

| Partner state | Contract `status` |
|---|---|
| `deleted_at` set or `revoked_at` set | `ARCHIVED` |
| `presence_moderated = true` | `MODERATED` |
| `content_approved_at` set (gold or silver) | `PUBLISHED` |
| otherwise | `DRAFT` |

`publicUrl` is the partner page for gold, `null` for silver (no page,
HOS-294). `listing.status_changed` for partners comes from a trigger on
those four columns, emitting only when the mapped status changes.

## 8. UX / UI behavior

Admin section **Plataforma → Integraciones** (admin-only, Tailwind +
Shadcn, TanStack Table):

- Client list: name, slug, active, webhook URL, subscribed types, pending /
  failed / dead counts, oldest unsequenced event age.
- Client detail: edit name, URL, types, active; "Rotar clave" and "Rotar
  secreto" with grace period, one-time reveal dialog with copy button and
  the warning that it will not be shown again.
- Deliveries tab: filter by status, last HTTP status and error, attempts,
  next attempt; "Reencolar" per row and "Reencolar todas las fallidas /
  muertas".
- "Carga histórica" button with dry-run preview of counts.

All strings in `@repo/i18n` (es, en, pt).

## 9. Acceptance criteria

Outbox and cursor

- **AC-1** An emit inside a transaction that rolls back leaves no
  `integration_event` row (integration test).
- **AC-2** Two concurrent transactions: A inserts first and commits last. The
  feed never serves B's event before A's is sequenced, and a reader that
  polled between the two commits still receives A's event afterwards, with a
  larger `seq` than everything it already saw (integration test with two
  connections).
- **AC-3** `integration_event` rejects UPDATE (except `seq` NULL → value) and
  DELETE outside the retention and pseudonymisation session flags.

Emitters (unit + integration, one test per transition)

- **AC-4** Every row in table 6.3 has a test asserting the event type, the
  `subject` and the full `data` for its producing transition.
- **AC-5** Every one of the 52 current subscription status write sites emits
  `subscription.status_changed` (covered by the trigger; one test updates
  status through a raw model call that no emitter knows about).
- **AC-6** `LAPIDA` subscriptions never produce `subscription.*`.
- **AC-7** Courtesy grants, permanent grants and promos never produce
  `payment.credited`.
- **AC-8** A promo-discounted payment emits `chargedAmountMinor` = amount
  charged and list prices in `plan`.
- **AC-9** A `MANUAL` subscription credited by a `REGISTERED` manual payment
  emits `source: 'manual'`, `paymentId: null`, `chargedAmountMinor` = the
  period's billing option amount.
- **AC-10** `sequence` cases from 6.4 each have a test: first monthly, first
  annual, renewal, release + re-credit, pause, late manual reimputation,
  upgrade succession, proration.
- **AC-11** A repeated MercadoPago webhook for the same payment produces one
  `payment.credited`.
- **AC-12** Partner subscriptions and payments emit normally; partners emit
  no `trial.*`.

Delivery

- **AC-13** Push request carries the contract headers; the signature
  verifies with the secret over `<timestamp>.<raw body>`; each retry has a
  fresh timestamp; during rotation two signatures are sent and each verifies
  with its secret. Non-https URLs are rejected outside development.
- **AC-14** Backoff schedule and `dead` after 7 days, driven by the test
  clock; 2xx, 4xx, 408, 429, 5xx and timeout each map as in 6.5.
- **AC-15** A client not subscribed to a type gets no delivery for it; an
  inactive client gets none.

Feed and catalog

- **AC-16** Feed: 401 without or with a wrong key, 403 inactive client, 400
  bad params, filters to subscribed types, paginates with `after`/`limit`,
  `hasMore` correct, old key accepted during the grace period and rejected
  after it.
- **AC-17** Contract test: every emitted `data` in the test suite and every
  file in `docs/examples/` validates `.strict()` against its Zod schema.
- **AC-18** Catalog returns only sellable current plans, empty `plans` for
  verticals without any, `trialDays: null` for partner, and 304 on a
  matching `If-None-Match`.

Backfill, admin, retention

- **AC-19** Backfill twice yields the same events; backfill concurrent with
  live emission duplicates nothing; events come out in `occurred_at` order
  with `historical: true`.
- **AC-20** A static guard fails if anything other than the emit helper and
  the trigger SQL writes `integration_event`, and if a `covered_period`
  insert or release happens outside `coveredPeriodModel`.
- **AC-21** Admin endpoints enforce permissions, audit every mutation, never
  return a stored key or secret except the one-time reveal.
- **AC-22** After `account.closed`, no event for that user carries personal
  fields, and that user's past `user.*` events are pseudonymised.
- **AC-23** Retention removes only events past 400 days whose deliveries are
  all terminal.

Hand-off

- **AC-24** `docs/examples/<type>.json` with one realistic synthetic event
  per type (13 files) and `docs/crm-setup.md` with the staging setup steps.

## 10. Risks

- **R-1 Triggers hide logic from TypeScript readers.** Mitigation: one
  extras file, a header in each affected schema file pointing at it, and the
  contract test exercising every trigger.
- **R-2 A long transaction delays the feed.** Never loses events (6.2).
  Mitigation: lag metric + warning; the same work exposes the absence of
  `idle_in_transaction_session_timeout` as a separate finding (OQ-7).
- **R-3 Personal data leaves Hospeda.** Only `user.*` and `listing.*` carry
  it, only to subscribed clients, over HTTPS with signatures; account closure
  propagates.
- **R-4 A fan-out burst.** Backfill does not push; live volume is low
  (hundreds per day). Relay batch size is bounded.
- **R-5 Billing-core touch.** Emitters are added to billing services
  (credit, refund, succession, scheduled change). Per repo rules this needs
  the staging billing smoke, and the production section for the core paths.
- **R-6 Proration paths unknown.** T-001 must confirm them before `kind` is
  implemented (6.4).

## 11. Open questions (owner)

Each has a recommendation; the spec is written assuming it.

- **OQ-1 New route tier `/api/v1/integrations/*`.** Recommended: yes, as a
  fourth documented tier next to `/api/v1/ai/social/*`. Alternative:
  `/api/v1/public/integrations/*` with key auth, which mislabels a
  credentialed surface as public.
- **OQ-2 `seq` assigned after commit (6.2).** **DECIDED by the owner
  (2026-12-04): yes.** The relay sequences committed rows by `txid`; the
  wire contract is unchanged. The 60 s window plus a cluster-wide
  transaction timeout is rejected.
- **OQ-3 Triggers for subscription, user and listing field changes (6.3).**
  Recommended: yes (robust; covers the 52 sites and future ones).
  Alternative: TS calls at every site plus a static guard, a much larger and
  more fragile diff.
- **OQ-4 Chargeback source.** No persisted chargeback state exists.
  Recommended: emit `payment.refunded` with `kind: 'chargeback'` when the
  `CONTRACARGO` reconciliation mark opens, `amountMinor` = the payment
  amount, `partial: false`. Alternative: leave chargebacks out of v1 until
  `CHARGED_BACK` is actually written.
- **OQ-5 `payment.released` reason `reimputed`.** Today no credited period
  is ever moved, so it is never emitted. Recommended: keep it in the schema,
  document it as unused in v1. Alternative: drop it from v1 (a contract
  change on the CRM side).
- **OQ-6 HOS-2686.** Recommended: no coupling now; note that
  `integration_client` + scopes is the auth HOS-2686 can reuse if it picks
  "Hospeda as source".
- **OQ-7 Pool timeouts.** Recommended: open a separate issue to evaluate
  `idle_in_transaction_session_timeout` on the API pool; not in this spec.

## 12. Implementation notes

Order, as separate PRs to `staging` (none carries `Closes HOS-2780` except
the last):

1. **T-001 Investigation** (no code): count `subscription` insert sites,
   confirm proration paths, confirm whether Better Auth offers an in-tx user
   create hook. Amend this spec if any answer differs.
2. **PR 1 — Foundation:** schemas package, tables + migration, append-only
   trigger, emit helper, SQL functions, sequencer, static guard (AC-1..3,
   AC-20 partial).
3. **PR 2 — Emitters, non-billing:** users, listings, partners, trials,
   account closure, catalog (AC-4, 12, 22).
4. **PR 3 — Emitters, billing:** `coveredPeriodModel`, credit / release /
   refund / chargeback, subscription triggers, plan changes (AC-5..11).
   Billing smoke required.
5. **PR 4 — Delivery + feed + catalog:** clients, auth middleware, relay
   job, routes, env vars (AC-13..18).
6. **PR 5 — Admin + backfill + retention + hand-off docs** (AC-19, 21, 23,
   24). Carries `Closes HOS-2780`.

Staging setup for the CRM goes in `docs/crm-setup.md`: create the `crm`
client in the admin (all v1 types, staging webhook URL from the owner), copy
the one-time key and secret into the CRM's `HOSPEDA_INTEGRATION_KEY` and
`HOSPEDA_WEBHOOK_SECRET`, set `HOSPEDA_API_URL`, run the backfill, verify
deliveries in the admin.

## 13. Linear

Canonical tracking: HOS-2780
