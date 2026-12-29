import { and, type DrizzleClient, eq, subscriptions } from '@repo/db';

/** Applies manual S4 while the caller holds the subscription lock. */
export async function enterManualGraceInTx(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly now: Date;
    readonly graceEndsAt: Date;
}): Promise<boolean> {
    const [row] = await input.tx
        .update(subscriptions)
        .set({
            status: 'GRACE_PERIOD',
            graceStartedAt: input.now,
            graceEndsAt: input.graceEndsAt,
            updatedAt: input.now
        })
        .where(and(eq(subscriptions.id, input.subscriptionId), eq(subscriptions.status, 'ACTIVE')))
        .returning({ id: subscriptions.id });
    return Boolean(row);
}
