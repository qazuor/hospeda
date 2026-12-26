# CRM setup — Hospeda outbound integrations (HOS-2780)

How to connect the CRM to Hospeda's outbound integration. The wire contract is
[`contract-v1.md`](./contract-v1.md); one realistic example per event type is
in [`examples/`](./examples/). This guide covers setup and the consumer rules
that the contract alone does not make obvious.

## 1. Before you start

- `HOSPEDA_INTEGRATION_VAULT_MASTER_KEY` must be set on the Hospeda API of the
  environment (`hospeda-api-staging` or `hospeda-api-prod`). Generate it with
  `openssl rand -base64 32`, use a different value per environment, and never
  change it afterwards: rotating it invalidates every client key and secret.
  Without it, creating a client fails and the feed answers 401.
- The environment must have the HOS-2780 migrations applied
  (`hops --target=<env> db-migrate`, then `db-seed-migrate`).
- `HOSPEDA_INTEGRATIONS_RELAY_ENABLED` (default `true`) is the kill switch for
  fan-out and push delivery. The feed and the catalog keep working when it is
  `false`.

## 2. Create the `crm` client

In the admin, **Integraciones** (sidebar, `/platform/integrations`) → **Nuevo cliente**, as a user with
`integrationClient.manage` (SUPER_ADMIN or ADMIN):

| Field | Value |
|---|---|
| Slug | `crm` |
| Name | `CRM` |
| Webhook URL | Production: `https://crm.hospeda.com.ar/_api/integrations/hospeda/events`. Staging: the URL the owner gives, or empty for a pull-only client. |
| Event types | All v1 types |
| Scopes | `events:read`, `catalog:read` |

The confirmation dialog shows the API key and the signing secret **once**.
They cannot be read again, only rotated. Copy them straight into the CRM's
environment (section 3). Do not paste them into chats, tickets or logs.

The same operation is available as
`POST /api/v1/admin/integrations/clients` with an admin session.

After the HOS-2211 deploy, the saved `crm` client must be subscribed to the new
event type: in the admin, client detail → **Tipos de evento**, tick
`agreement.version_changed` and save. The key and secret do not change, and no
new client is created.

## 3. Configure the CRM

| CRM env var | Value |
|---|---|
| `HOSPEDA_API_URL` | `https://staging-api.hospeda.com.ar` or `https://api.hospeda.com.ar` |
| `HOSPEDA_INTEGRATION_KEY` | The API key from step 2 |
| `HOSPEDA_WEBHOOK_SECRET` | The signing secret from step 2 |
| `HOSPEDA_INTEGRATION_ENABLED` | `1`. Required: without it the CRM stays off, the webhook answers 503 "Hospeda integration not configured" and neither the feed read nor the processor runs |
| `HOSPEDA_EARNINGS_START_DATE` | Optional, `YYYY-MM-DD`. The date from which payments generate earnings. Without it, no earnings are generated |

The key goes in the `x-hospeda-integration-key` header of every feed and
catalog request. The secret verifies `X-Hospeda-Signature` on push.

## 4. Load the history (backfill)

Events start at the moment each table's capture was switched on. Everything
before that comes from the backfill:

- Admin: client detail → **Carga histórica**. It runs a dry run first and
  shows how many events per type would be written. The dry run runs inside
  the request, so the admin refuses it above 20,000 source rows and shows the
  script command to run instead (`pnpm integrations:backfill --client=crm
  --dry-run`). Confirming starts the real
  run in the background of the API and the dialog only says it started: the
  result (events inserted and skipped per type, rows that could not be
  translated) is written to the audit log when the run ends. Only one run at a
  time per API process; a second one is refused until the first ends.
- Or, **recommended for large loads**, from a checkout whose
  `apps/api/.env.local` points at the target database:
  `pnpm integrations:backfill --client=crm --dry-run`, then without
  `--dry-run`. It runs in its own process, prints the report and writes the
  same audit entry.

Either way the run goes in chunks of about 1,000 rows, each in its own
transaction. Each chunk holds the relay lock until it commits, and the run then
waits 500 ms before the next one, so the live relay and the push get the lock
in between: live events keep flowing during the run, more slowly.

Dry run counts are an **upper bound** of what the real run inserts: the dry run
writes nothing and checks no pending change, while the real run first drains
the live relay's pending changes and then defers the rows that still have one.

Deferred rows. A row whose last change is still waiting to be translated, or
whose translation failed, is left to the live relay; the report counts those
rows as `deferred`. What that means for the CRM:

- The row's live events (a status change, an update) can arrive, pushed and
  `historical: false`, without the matching historical `*.created` before
  them. Accept an update for an entity you have not seen yet (upsert by id).
- A later backfill run picks the row up: its `*.created` then arrives with a
  high `seq` and an old `occurredAt`. Order by `seq` to process, use
  `occurredAt` only as the business date.
- A row whose change FAILED to translate stays deferred until that failed
  change is requeued (`IntegrationFactModel.requeueFailedFacts`; the admin has
  no button for it today, and the delivery requeue does not touch it) and
  translated; only then does a backfill run emit its history.

Ordering guarantee. `seq` follows `occurredAt` within ONE run only. Events of a
second run (or the live relay's) come after it in `seq`, whatever their
`occurredAt`.

Two runs at once (for example two API containers during a rollout, each with
its own one-run-per-process flag) are safe: both write through the same lock
and the unique natural key, so no event is duplicated. Their reports split the
counts between them (one inserts what the other skips).

What the backfill emits:

- One synthetic event per current row: every user, listing, trial,
  subscription (terminated ones included), covered period and executed
  refund, plus the recorded plan changes and successions.
- `historical: true` on every backfilled event. They are **never pushed**:
  pull them from the feed.
- They are inserted in `occurredAt` order, so their `seq` follows real time.
  For a closed succession: the root's `subscription.created`, then the
  successor's `subscription.created`, then the `subscription.plan_changed`
  that points at the successor.
- A subscription or listing that the backfill writes for the first time
  carries its current status inside its `*.created` event and gets no status
  event. A `*.status_changed` whose natural key ends in `:backfill` is emitted
  only when the feed already had that subscription or listing with a different
  status: its `from` is the last status the feed emitted for it (never null)
  and its `to` the current one. So take a subscription's status from its
  `subscription.created` too, not only from `status_changed`. Such
  subscriptions carry no `cancellationReason` or `serviceEndsAt`, which only
  travel in `status_changed`.
- Besides the rows above it emits `trial.ended` for finished trials (converted
  trials dated by `updated_at`, approximate), `payment.released` for released
  periods, and chargebacks with their lift outcome.
- History that was never recorded is not invented: past subscription statuses
  between creation and now, past user field values, `trial.extended`, `trial.reopened` and
  `account.closed` are not rebuilt.
- One run serves every client: events are global, and the client in the
  command or the admin only names who ran it for the audit log.
- Dates come from the rows. Successions closed before migration 0265 use the
  predecessor's `updated_at` as `effectiveAt`; refunds executed before 0266
  use the refund's `created_at` as `executedAt`. Both are approximate.
- Amounts are approximate the same way: a backfilled `payment.credited`
  (manual payments included) carries the CURRENT price of its billing option,
  not the price charged at the time, because past prices were not recorded.
- Running it again writes nothing new: every event has a unique natural key,
  and the live relay writes the same key for the same fact.

## 5. Verify

1. `GET {HOSPEDA_API_URL}/api/v1/integrations/events?after=0&limit=5` with the
   key answers 200 with `{ events, nextAfter, hasMore }`. Without the key: 401.
2. `GET {HOSPEDA_API_URL}/api/v1/integrations/catalog` answers 200 with an
   `ETag`; repeating it with `If-None-Match` answers 304.
3. With a webhook URL set, the admin **Entregas** tab shows each delivery:
   status, attempts, last HTTP status and error, next attempt. Failed or dead
   deliveries can be requeued from there (one row, or all failed / dead).
4. A webhook POST to the CRM without a signature answers 401 "Invalid signature",
   not 503. A 503 means `HOSPEDA_INTEGRATION_ENABLED=1` is missing on the CRM.
5. **Eventos en cuarentena** lists events that failed contract validation and
   were never served. Report any entry to the Hospeda side.

## 6. Consumer rules

These follow from how Hospeda produces the events. The CRM applies them
since its PR #432.

- **Order by `seq`, deduplicate by `id`.** Never order by `occurredAt` or by
  arrival: push delivery is unordered, and `occurredAt` of a status change is
  the capture instant while that of a creation is the row's `created_at`.
- **The current subscription of a chain** is the `toSubscriptionId` of the
  `subscription.plan_changed` of that `chainId` with the latest `effectiveAt`
  (always equal to its `occurredAt`), ties broken by `seq`; with no plan
  change, the root (`subscriptionId === chainId`). Do not pick it by `seq`
  alone: a succession closed before capture started is backfilled with a
  higher `seq` than later live changes (section 4). A
  `subscription.status_changed` changes the customer's status only when its
  `subscriptionId` is the current one. A `subscription.created` with
  `succeedsSubscriptionId` set never makes that subscription current by
  itself.
- **A succession opens before it closes.** The successor is created in
  `PENDING_AUTHORIZATION` when the subscriber asks for the change, so two
  live subscriptions share a `chainId` until it closes (never more than two).
  The usual close is: successor → `ACTIVE`, predecessor → `CANCELLED`, then
  `plan_changed`, all in one transaction.
- **`plan_changed` does not prove the successor is `ACTIVE`.** If the
  predecessor ends first (end of service, cancellation, revocation, provider
  cancellation in grace, declined charge), the succession closes in that
  transaction and `plan_changed` is emitted with the successor still
  `PENDING_AUTHORIZATION`. Take the customer's status from the successor's own
  latest `status_changed`, or from the `status` of its `subscription.created`
  when it has none.
- **An abandoned change** ends the successor in `ABANDONED` (or
  `CHARGE_DECLINED`). No `plan_changed` is emitted and the predecessor is
  untouched.
- **Deferred changes have no successor.** A same-cycle downgrade and a plan
  migration update the same subscription when they take effect:
  `plan_changed` with `fromSubscriptionId === toSubscriptionId`, no
  `subscription.created`.
- **Absorbed Tourist VIP.** Paid accommodation, venue and experience plans
  include Tourist VIP. When one activates, the subscriber's Tourist VIP
  subscription is cancelled by a sweep a few minutes later:
  `subscription.status_changed` to `CANCELLED` with no `plan_changed`.
- **`account.closed`** means: delete what you stored about that user. From
  that point Hospeda drops personal fields for the user, and rewrites that
  user's past events with a pseudonym.

## 7. Rotation

Rotate the key or the secret from the client detail (**Rotar clave**,
**Rotar secreto**) with a grace period (default 24 h, at most 7 days; 0 drops
the previous value at once). During a secret rotation every push carries two
signatures, `v1=<new>,v1=<old>`: accept either. Update the CRM's env var
within the grace period.
