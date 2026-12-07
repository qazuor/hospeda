import { and, desc, eq } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { idempotencyKeys } from '../../schemas/vertical/idempotency-key.dbschema.ts';
import { providerLinks } from '../../schemas/vertical/provider-link.dbschema.ts';
import { subscriptions } from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import type { LiveCommitment } from './subscription.model.ts';

/** Input for reading one pending-attempt candidate and its newest creation key. */
export interface FindPendingAttemptByIdInput {
    readonly subscriptionId: string;
    readonly tx?: DrizzleClient;
}

/** Reads a subscription by id with its newest creation key and provider link, regardless of status. */
export async function findPendingAttemptById(
    input: FindPendingAttemptByIdInput
): Promise<LiveCommitment | null> {
    const db = input.tx ?? getDb();
    const [row] = await db
        .select({
            subscription: subscriptions,
            idempotencyKey: idempotencyKeys,
            providerLink: providerLinks
        })
        .from(subscriptions)
        .leftJoin(
            idempotencyKeys,
            and(
                eq(idempotencyKeys.subjectId, subscriptions.id),
                eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
            )
        )
        .leftJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(eq(subscriptions.id, input.subscriptionId))
        .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key))
        .limit(1);
    return row ?? null;
}

/** Input for reading every creation result of one subscription. */
export interface ListCreationResultsInput {
    readonly subscriptionId: string;
    readonly tx?: DrizzleClient;
}

/**
 * Reads the stored `result` of every `PREAPPROVAL_CREATE` key of a subscription, newest first
 * (HOS-2728). A row may carry several creations (a person retrying on the same row); an earlier
 * refusal whose outcome at the provider is unknown must not be forgotten by a later one.
 *
 * @param input.subscriptionId - The subscription the keys belong to
 * @returns One entry per creation key, with its key, result (null while open) and completion
 */
export async function listCreationResults(input: ListCreationResultsInput): Promise<
    readonly {
        readonly key: string;
        readonly result: unknown;
        readonly completedAt: Date | null;
    }[]
> {
    const db = input.tx ?? getDb();
    return db
        .select({
            key: idempotencyKeys.key,
            result: idempotencyKeys.result,
            completedAt: idempotencyKeys.completedAt
        })
        .from(idempotencyKeys)
        .where(
            and(
                eq(idempotencyKeys.subjectId, input.subscriptionId),
                eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
            )
        )
        .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key));
}
