import { agreementModel, type DrizzleClient, eq, subscriptions } from '@repo/db';
import { agreementNotFound } from './agreement-errors.ts';

const agreementScopeLockBrand: unique symbol = Symbol('AgreementScopeLock');

/** Proof that this transaction holds the agreement and all its version locks. */
export type AgreementScopeLock = {
    readonly [agreementScopeLockBrand]: true;
    readonly agreementId: string;
};

/**
 * Lock an aggregate before its payer, using the single global lock order.
 *
 * @throws ServiceError 404 `NOT_FOUND` when no agreement has that id
 */
export async function lockAgreementScope(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
}): Promise<AgreementScopeLock> {
    const agreement = await agreementModel.lockAgreement(input);
    if (!agreement) throw agreementNotFound();
    await agreementModel.lockVersions(input);
    return { [agreementScopeLockBrand]: true, agreementId: agreement.id };
}

/** Discover the aggregate without locking the payer; non-payers take no locks. */
export async function lockAgreementScopeForPayer({
    tx,
    payerSubscriptionId
}: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<AgreementScopeLock | null> {
    const [payer] = await tx
        .select({
            class: subscriptions.class,
            agreementVersionId: subscriptions.agreementVersionId
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, payerSubscriptionId));
    if (payer?.class !== 'ACUERDO') return null;
    if (!payer.agreementVersionId) throw new Error('Agreement payer has no version');
    const agreementId = await agreementModel.findAgreementIdForVersion({
        tx,
        versionId: payer.agreementVersionId
    });
    if (!agreementId) throw new Error('Agreement payer version does not exist');
    return lockAgreementScope({ tx, agreementId });
}
