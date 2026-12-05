import {
    and,
    buildAccountEmailPseudonym,
    CLOSED_ACCOUNT_DISPLAY_NAME,
    type DrizzleClient,
    eq,
    inArray,
    integrationEvents,
    integrationFacts,
    isNotNull,
    or,
    sql
} from '@repo/db';
import type { IntegrationEventType } from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { acquireIntegrationRelayLock } from './insert-integration-events';

/** The user event types: every field but `userId` and `createdAt` is personal. */
const USER_EVENT_TYPES: readonly IntegrationEventType[] = ['user.created', 'user.updated'];

/** The listing event types: `email`, `phone` and `whatsapp` may be the owner's own. */
const LISTING_EVENT_TYPES: readonly IntegrationEventType[] = [
    'listing.created',
    'listing.updated',
    'listing.status_changed'
];

/** Captured listing tables whose rows carry an owner's contact, with the owner column. */
const LISTING_FACT_OWNER_COLUMNS = [
    ['accommodations', 'owner_id'],
    ['venues', 'owner_id'],
    ['experiences', 'owner_id'],
    ['partners', 'owner_user_id']
] as const;

/** Result of {@link pseudonymiseIntegrationDataOfUser}. */
export interface PseudonymiseIntegrationDataResult {
    /** `user.*` events of the account rewritten. */
    readonly userEvents: number;
    /** `listing.*` events of the account rewritten. */
    readonly listingEvents: number;
    /** Failed `integration_fact` rows of the account (or of its listings) scrubbed. */
    readonly failedFacts: number;
}

/**
 * Overwrites the personal fields of an account's PAST integration events with the
 * account's pseudonym, and scrubs the account's FAILED integration facts (HOS-2780
 * spec 7.12, AC-22). Runs inside the account closure transaction, so a rolled-back
 * closure rewrites nothing.
 *
 * - `user.created` / `user.updated`: `email` becomes the closure mailbox pseudonym
 *   (`buildAccountEmailPseudonym`, the value written over `users.email`),
 *   `displayName` the closed-account name, and names, phones, city and region null.
 *   `userId` and `createdAt` stay: they identify, they do not describe.
 * - `listing.*` whose subject is the account: `email`, `phone`, `whatsapp` null.
 * - failed facts (`failed_at` set): a fact is deleted when translated, but a failed
 *   one stays raw until requeued. Those of the account's `users` row get the same
 *   pseudonym (`email`, `display_name`) and null names, `contact_info` and
 *   `location`; those of a listing or partner whose captured owner (`old` or `new`)
 *   is the account get `contact_info` null. Pending facts need nothing: the next
 *   relay run translates them as a closed account's and deletes them.
 *
 * Only `data` changes (`seq`, type, keys and dates never move), which is the one
 * UPDATE the append-only trigger allows under `app.integration_pseudonymise`
 * (`extras/062`). The flag is set for this transaction only (`set_config(..., true)`)
 * and switched back off before returning, so nothing else in the closure can
 * mutate an event.
 *
 * It first takes the relay advisory lock, WAITING for it (`pg_advisory_xact_lock`).
 * A relay run in flight may already have read the account as open and written
 * personal events this transaction cannot see yet; waiting makes that run commit
 * first, so the UPDATEs below (READ COMMITTED: a fresh snapshot per statement)
 * rewrite its rows too. While the lock is held, a new relay run is skipped
 * (`lock_held`), and every run after the commit reads the account as closed: the
 * translators drop those fields (spec 7.4), so no later event needs a rewrite.
 * No deadlock: the relay only TRIES this lock, and while holding it takes no row
 * lock the closure holds (its reads are plain SELECTs).
 *
 * @param input - `{ tx, userId }`: the closure transaction and the account.
 * @returns How many events of each kind were rewritten, and how many failed facts.
 */
export async function pseudonymiseIntegrationDataOfUser(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<PseudonymiseIntegrationDataResult> {
    const { tx, userId } = input;
    const { email } = buildAccountEmailPseudonym({ userId });
    await acquireIntegrationRelayLock({ tx });
    await tx.execute(sql`SELECT set_config('app.integration_pseudonymise', 'on', true)`);
    const userEvents = await tx
        .update(integrationEvents)
        .set({
            data: sql`${integrationEvents.data} || jsonb_build_object(
                'email', ${email}::text,
                'displayName', ${CLOSED_ACCOUNT_DISPLAY_NAME}::text,
                'firstName', NULL,
                'lastName', NULL,
                'phones', jsonb_build_object('mobile', NULL, 'whatsapp', NULL, 'work', NULL, 'home', NULL),
                'city', NULL,
                'region', NULL
            )`
        })
        .where(
            and(
                eq(integrationEvents.subjectUserId, userId),
                inArray(integrationEvents.type, [...USER_EVENT_TYPES])
            )
        )
        .returning({ id: integrationEvents.id });
    const listingEvents = await tx
        .update(integrationEvents)
        .set({
            data: sql`${integrationEvents.data} || jsonb_build_object('email', NULL, 'phone', NULL, 'whatsapp', NULL)`
        })
        .where(
            and(
                eq(integrationEvents.subjectUserId, userId),
                inArray(integrationEvents.type, [...LISTING_EVENT_TYPES])
            )
        )
        .returning({ id: integrationEvents.id });
    // No try/finally: a failed statement aborts the transaction, which rolls back
    // and drops the transaction-local flag on its own; a reset there would only
    // hide the real error behind "current transaction is aborted".
    await tx.execute(sql`SELECT set_config('app.integration_pseudonymise', 'off', true)`);
    const failedFacts = await scrubFailedFactsOfUser({ tx, userId, email });
    return {
        userEvents: userEvents.length,
        listingEvents: listingEvents.length,
        failedFacts
    };
}

/** Merges `patch` into a captured jsonb side, leaving an absent (`NULL`) side absent. */
function patchOld(patch: SQL): SQL {
    return sql`CASE WHEN ${integrationFacts.old} IS NULL THEN NULL ELSE ${integrationFacts.old} || ${patch} END`;
}

/** Scrubs the failed facts of the account's `users` row and of the listings it owned. */
async function scrubFailedFactsOfUser(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly email: string;
}): Promise<number> {
    const { tx, userId, email } = input;
    const userPatch = sql`jsonb_build_object(
        'email', ${email}::text,
        'display_name', ${CLOSED_ACCOUNT_DISPLAY_NAME}::text,
        'first_name', NULL, 'last_name', NULL, 'contact_info', NULL, 'location', NULL
    )`;
    const userFacts = await tx
        .update(integrationFacts)
        .set({ old: patchOld(userPatch), new: sql`${integrationFacts.new} || ${userPatch}` })
        .where(
            and(
                isNotNull(integrationFacts.failedAt),
                eq(integrationFacts.tableName, 'users'),
                eq(integrationFacts.rowId, userId)
            )
        )
        .returning({ id: integrationFacts.id });
    const contactPatch = sql`jsonb_build_object('contact_info', NULL)`;
    const ownedBy = LISTING_FACT_OWNER_COLUMNS.map(([table, owner]) =>
        and(
            eq(integrationFacts.tableName, table),
            or(
                sql`${integrationFacts.new} ->> ${owner}::text = ${userId}`,
                sql`${integrationFacts.old} ->> ${owner}::text = ${userId}`
            )
        )
    );
    const listingFacts = await tx
        .update(integrationFacts)
        .set({ old: patchOld(contactPatch), new: sql`${integrationFacts.new} || ${contactPatch}` })
        .where(and(isNotNull(integrationFacts.failedAt), or(...ownedBy)))
        .returning({ id: integrationFacts.id });
    return userFacts.length + listingFacts.length;
}
