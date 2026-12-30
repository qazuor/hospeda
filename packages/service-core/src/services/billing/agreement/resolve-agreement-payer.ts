import {
    agreementVersions,
    and,
    type DrizzleClient,
    desc,
    eq,
    getDb,
    inArray,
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
    return (
        (await resolveAgreementPayers({ agreementIds: [input.agreementId], tx: input.tx })).get(
            input.agreementId
        ) ?? null
    );
}

/** Batch form of the realign payer rule, shared by the admin list without per-row queries. */
export async function resolveAgreementPayers(input: {
    readonly agreementIds: readonly string[];
    readonly tx?: DrizzleClient;
}): Promise<ReadonlyMap<string, SelectSubscription>> {
    if (input.agreementIds.length === 0) return new Map();
    const db = input.tx ?? getDb();
    const payers = await db
        .select({ payer: subscriptions, agreementId: agreementVersions.agreementId })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .where(
            and(
                inArray(agreementVersions.agreementId, [...input.agreementIds]),
                eq(subscriptions.class, 'ACUERDO')
            )
        )
        .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id));
    const result = new Map<string, SelectSubscription>();
    for (const { payer, agreementId } of payers) {
        const previous = result.get(agreementId);
        const live = (status: string) =>
            (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(status);
        if (!previous || (!live(previous.status) && live(payer.status)))
            result.set(agreementId, payer);
    }
    return result;
}
