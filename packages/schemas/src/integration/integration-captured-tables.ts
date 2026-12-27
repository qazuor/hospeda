/**
 * The columns the generic capture trigger copies for one table (HOS-2780 D-2, section 7.3).
 *
 * - `keys`: the row's identity and the references a translator needs to place the
 *   change (owner, vertical, parent rows). They are copied into `integration_fact.old`
 *   / `.new` on every capture but a change to them alone does NOT produce a fact.
 *   The first key is always `id`: it becomes `integration_fact.row_id`.
 * - `watched`: the columns whose change produces a fact. On UPDATE the trigger
 *   returns early when none of them is distinct from its old value. An empty list
 *   captures INSERTs only.
 *
 * An active table is captured on INSERT, and on an UPDATE that changes a watched
 * column (never on DELETE).
 */
export interface IntegrationCapturedTable {
    readonly keys: readonly [string, ...string[]];
    readonly watched: readonly string[];
}

/**
 * Table → columns the `integration_capture()` trigger copies: the FULL target watch
 * list of HOS-2780 (section 7.3). A table listed here is NOT necessarily captured:
 * only the tables in {@link INTEGRATION_ACTIVE_CAPTURE_TABLES} carry the trigger
 * (D-10).
 *
 * This is the TypeScript side of a contract the SQL side must match exactly:
 * `packages/db/src/migrations/extras/061-hos2780-integration-capture.trigger.sql`
 * validates these same lists against the real columns on every apply, and AC-4
 * fails if the two disagree. Change both together.
 *
 * Column names are the real SQL names (verified against the Drizzle schemas):
 * - `users`: account closure writes `deleted_at` (pseudonymisation +
 *   soft delete, `account-closure.model.ts`), so `deleted_at` is watched next to
 *   `lifecycle_state` for `account.closed`. `created_at` is a key (never watched):
 *   `user.created` / `user.updated` carry it as `createdAt` (HOS-2780 PR 2).
 * - The listing tables keep their contact data in the `contact_info` jsonb;
 *   `publication_status` is the listing state (HOS-1478). Their place
 *   (`location` on accommodations and venues, the free-text `meeting_point` on
 *   experiences) is NOT watched: the contract's `city` and `destinationName` come
 *   from `destination_id`, so capturing it would only copy addresses into facts.
 * - `addon_product` also watches `version_id` and `price`: admin action 20
 *   publishes an addon version by re-pointing both on the existing row
 *   (`addon-version-publication.service.ts`), with no INSERT and no `retired_at`.
 * - `subscription` copies `cancellation_reason` and `service_ends_at` as keys:
 *   `subscription.status_changed` carries both, and they are written in the same
 *   UPDATE as the status, so the fact holds their value at that change instead of
 *   a later one read live (spec 7.4, R-6). It also copies `succeeded_at` as a key:
 *   S18 writes it with `succeeded_by_id`, and it is the succession `plan_changed`
 *   `effectiveAt` (D-14), reproducible from the row by the backfill. And `created_at`:
 *   it is `subscription.created`'s `occurredAt`, so the backfill rebuilds the same
 *   instant from the row instead of the capture instant. It watches
 *   `agreement_version_id` (HOS-3438): a price decrease of an agreement moves only
 *   that column, so the fact holds both versions. Only the ids are copied, never the
 *   terms or the trade name.
 * - `plan_version` copies `visibility` as a key (HOS-3438): the translator must keep a
 *   private plan out of the outgoing catalog events.
 * - `refund` copies `executed_at` as a key: the write that moves a refund to
 *   `EXECUTED` sets it in the same statement, and it is `payment.refunded.executedAt`
 *   (D-14), reproducible from the row by the backfill.
 * - `reconciliation_mark` watches `chargeback_outcome` (D-6, migration 0264) and
 *   copies `lifted_at` as a key: the lift writes both in one UPDATE, and
 *   `payment.chargeback_reversed.reversedAt` is that `lifted_at`.
 * - `reconciliation_mark_payment` is captured on INSERT only (nothing watched): each
 *   payment hung on a `CONTRACARGO` mark is one charged-back payment, and an open
 *   mark ACCUMULATES a second chargeback by hanging one more row and inserting no
 *   mark (`openReconciliationMark`). `hung_at` is the instant that chargeback was
 *   recorded, so it is copied as a key.
 */
export const INTEGRATION_CAPTURED_TABLES = {
    users: {
        keys: ['id', 'created_at'],
        watched: [
            'email',
            'display_name',
            'first_name',
            'last_name',
            'contact_info',
            'location',
            'lifecycle_state',
            'deleted_at'
        ]
    },
    accommodations: {
        keys: ['id'],
        watched: [
            'name',
            'slug',
            'contact_info',
            'destination_id',
            'owner_id',
            'publication_status'
        ]
    },
    venues: {
        keys: ['id'],
        watched: [
            'name',
            'slug',
            'contact_info',
            'destination_id',
            'owner_id',
            'publication_status'
        ]
    },
    experiences: {
        keys: ['id'],
        watched: [
            'name',
            'slug',
            'contact_info',
            'destination_id',
            'owner_id',
            'publication_status'
        ]
    },
    partners: {
        keys: ['id'],
        watched: [
            'name',
            'slug',
            'contact_info',
            'owner_user_id',
            'presence_moderated',
            'content_approved_at',
            'revoked_at',
            'deleted_at'
        ]
    },
    trial: {
        keys: ['id', 'user_id', 'vertical', 'started_at'],
        watched: ['status', 'ends_at']
    },
    subscription: {
        keys: [
            'id',
            'user_id',
            'vertical',
            'class',
            'payment_method',
            'succeeds_id',
            'cancellation_reason',
            'service_ends_at',
            'succeeded_at',
            'created_at'
        ],
        watched: [
            'status',
            'plan_version_id',
            'billing_option_id',
            'succeeded_by_id',
            'agreement_version_id'
        ]
    },
    covered_period: {
        keys: [
            'id',
            'subscription_id',
            'period_start',
            'payment_id',
            'manual_payment_id',
            'credited_at'
        ],
        watched: ['released_at']
    },
    refund: {
        keys: ['id', 'payment_id', 'manual_payment_id', 'amount', 'executed_at'],
        watched: ['status']
    },
    reconciliation_mark: {
        keys: ['id', 'subscription_id', 'addon_instance_id', 'reason', 'placed_at', 'lifted_at'],
        watched: ['chargeback_outcome']
    },
    reconciliation_mark_payment: {
        keys: ['id', 'mark_id', 'payment_id', 'manual_payment_id', 'hung_at'],
        watched: []
    },
    billing_option: {
        keys: ['id', 'plan_version_id', 'cycle', 'currency'],
        watched: ['amount']
    },
    plan_version: {
        keys: ['id', 'plan_id', 'vertical', 'visibility'],
        watched: ['sellable', 'current']
    },
    addon_product: {
        keys: ['id', 'addon_id'],
        watched: ['version_id', 'price', 'retired_at']
    }
} as const satisfies Readonly<Record<string, IntegrationCapturedTable>>;

/** Name of one table captured by the integration trigger. */
export type IntegrationCapturedTableName = keyof typeof INTEGRATION_CAPTURED_TABLES;

/** The captured table names, in declaration order. */
export const INTEGRATION_CAPTURED_TABLE_NAMES = Object.keys(
    INTEGRATION_CAPTURED_TABLES
) as readonly IntegrationCapturedTableName[];

/**
 * The tables whose capture trigger is attached: exactly the tables with a
 * registered translator (owner decision D-10, 2026-12-05). A table joins this list
 * in the PR that ships its translator, so a raw fact never waits for a missing
 * translator; changes made before that are not captured, and the PR 5 backfill
 * builds the initial state.
 *
 * PR 2 activated the non-billing tables (users, listings, partners, trials and the
 * three catalog tables); PR 3 adds the billing ones (subscriptions, covered periods,
 * refunds, reconciliation marks and the payments hung on them), so every target
 * table is captured. Its order
 * follows the extras' spec list. The `active` flags of
 * `packages/db/src/migrations/extras/061-hos2780-integration-capture.trigger.sql`
 * must match it (AC-4), and a service-core test fails if it drifts from the
 * production translator registry.
 */
export const INTEGRATION_ACTIVE_CAPTURE_TABLES: readonly IntegrationCapturedTableName[] = [
    'users',
    'accommodations',
    'venues',
    'experiences',
    'partners',
    'trial',
    'subscription',
    'covered_period',
    'refund',
    'reconciliation_mark',
    'reconciliation_mark_payment',
    'billing_option',
    'plan_version',
    'addon_product'
];
