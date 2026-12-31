import { agreementModel, agreements, type DrizzleClient, eq, subscriptions } from '@repo/db';
import { agreementNotFound } from './agreement-errors.ts';
import { lockCustomerRow } from './lock-customer-row.ts';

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

/**
 * Lock the customer's `users` row and then the aggregate: the entry point of an act that may turn
 * a child live, because every purchase that could collide with it takes the same first lock.
 *
 * @throws ServiceError 404 `NOT_FOUND` when no agreement has that id
 */
export async function lockAgreementScopeWithCustomer(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
}): Promise<{ readonly customerUserId: string }> {
    const [agreement] = await input.tx
        .select({ customerUserId: agreements.customerUserId })
        .from(agreements)
        .where(eq(agreements.id, input.agreementId));
    if (!agreement) throw agreementNotFound();
    await lockCustomerRow({ tx: input.tx, userId: agreement.customerUserId });
    await lockAgreementScope(input);
    return agreement;
}

/**
 * {@link lockAgreementScopeForPayer} preceded by the customer's `users` row, for an act on a
 * payer that may turn its children live: a grant or a purchase takes that row first.
 */
export async function lockCustomerAndAgreementScopeForPayer(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<AgreementScopeLock | null> {
    const [payer] = await input.tx
        .select({ class: subscriptions.class, userId: subscriptions.userId })
        .from(subscriptions)
        .where(eq(subscriptions.id, input.payerSubscriptionId));
    if (payer?.class !== 'ACUERDO' || !payer.userId) return null;
    await lockCustomerRow({ tx: input.tx, userId: payer.userId });
    return lockAgreementScopeForPayer(input);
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
