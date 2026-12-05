import {
    and,
    buildAccountEmailPseudonym,
    CLOSED_ACCOUNT_DISPLAY_NAME,
    type DrizzleClient,
    eq,
    inArray,
    integrationEvents,
    sql
} from '@repo/db';
import type { IntegrationEventType } from '@repo/schemas';

/** The user event types: every field but `userId` and `createdAt` is personal. */
const USER_EVENT_TYPES: readonly IntegrationEventType[] = ['user.created', 'user.updated'];

/** The listing event types: `email`, `phone` and `whatsapp` may be the owner's own. */
const LISTING_EVENT_TYPES: readonly IntegrationEventType[] = [
    'listing.created',
    'listing.updated',
    'listing.status_changed'
];

/** Result of {@link pseudonymiseIntegrationEventsOfUser}. */
export interface PseudonymiseIntegrationEventsResult {
    /** `user.*` events of the account rewritten. */
    readonly userEvents: number;
    /** `listing.*` events of the account rewritten. */
    readonly listingEvents: number;
}

/**
 * Overwrites the personal fields of an account's PAST integration events with the
 * account's pseudonym (HOS-2780 spec 7.12, AC-22). Runs inside the account closure
 * transaction, so a rolled-back closure rewrites nothing.
 *
 * - `user.created` / `user.updated`: `email` becomes the closure mailbox pseudonym
 *   (`buildAccountEmailPseudonym`, the value written over `users.email`),
 *   `displayName` the closed-account name, and names, phones, city and region null.
 *   `userId` and `createdAt` stay: they identify, they do not describe.
 * - `listing.*` whose subject is the account: `email`, `phone`, `whatsapp` null.
 *
 * Only `data` changes (`seq`, type, keys and dates never move), which is the one
 * UPDATE the append-only trigger allows under `app.integration_pseudonymise`
 * (`extras/062`). The flag is set for this transaction only (`set_config(..., true)`)
 * and switched back off before returning, so nothing else in the closure can
 * mutate an event.
 *
 * Events the relay writes after this point need no rewrite: the translators read
 * the account as closed and drop those fields (spec 7.4).
 *
 * @param input - `{ tx, userId }`: the closure transaction and the account.
 * @returns How many events of each kind were rewritten.
 */
export async function pseudonymiseIntegrationEventsOfUser(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<PseudonymiseIntegrationEventsResult> {
    const { tx, userId } = input;
    const { email } = buildAccountEmailPseudonym({ userId });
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
    return { userEvents: userEvents.length, listingEvents: listingEvents.length };
}
