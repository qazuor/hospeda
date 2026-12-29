import {
    agreementVersions,
    and,
    type DrizzleClient,
    desc,
    eq,
    getDb,
    LIVE_SUBSCRIPTION_STATUSES,
    type SelectSubscription,
    subscriptions
} from '@repo/db';

/**
 * The payer the realign act (and the admin detail/list, AC-10.2) resolves over EVERY version of
 * an agreement (M5): the live payer of any of its versions (at most one exists, since a new payer
 * is inserted only after the previous one is no longer live), else the most recent payer of any
 * version, ordered by `subscription.created_at DESC, id DESC`.
 *
 * @param input.agreementId - The agreement whose payer is resolved
 * @param input.tx - The caller's transaction, when it has one
 * @returns The payer row, or `null` when the agreement never had a payer
 */
export async function resolveAgreementPayer(input: {
    readonly agreementId: string;
    readonly tx?: DrizzleClient;
}): Promise<SelectSubscription | null> {
    const db = input.tx ?? getDb();
    const payers = await db
        .select({ payer: subscriptions })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .where(
            and(
                eq(agreementVersions.agreementId, input.agreementId),
                eq(subscriptions.class, 'ACUERDO')
            )
        )
        .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id));
    const live = payers.find(({ payer }) =>
        (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(payer.status)
    );
    return (live ?? payers[0])?.payer ?? null;
}
