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
 * - `reconciliation_mark` watches nothing yet: its `chargeback_outcome` column
 *   (D-6) is added by PR 3 of HOS-2780, which adds it to `watched` here and in SQL.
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
        keys: ['id', 'user_id', 'vertical', 'class', 'payment_method', 'succeeds_id'],
        watched: ['status', 'plan_version_id', 'billing_option_id', 'succeeded_by_id']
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
        keys: ['id', 'payment_id', 'manual_payment_id', 'amount'],
        watched: ['status']
    },
    reconciliation_mark: {
        keys: ['id', 'subscription_id', 'addon_instance_id', 'reason', 'placed_at'],
        // TODO(HOS-2780 PR 3): add 'chargeback_outcome' here and in extras/061.
        // Empty on purpose until that column exists (AC-4 asserts it).
        watched: []
    },
    billing_option: {
        keys: ['id', 'plan_version_id', 'cycle', 'currency'],
        watched: ['amount']
    },
    plan_version: {
        keys: ['id', 'plan_id', 'vertical'],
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
 * PR 2 activates the non-billing tables (users, listings, partners, trials and the
 * three catalog tables); PR 3 adds the billing ones. The `active` flags of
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
    'billing_option',
    'plan_version',
    'addon_product'
];
