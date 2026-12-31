import {
    agreements,
    agreementVersions,
    asc,
    eq,
    getDb,
    payments,
    providerLinks,
    type SelectProviderLink,
    type SelectSubscription,
    subscriptions
} from '@repo/db';
import { enqueueAttemptNotCompletedNotice } from '../subscription/attempt-not-completed-notice.js';
import type { CloseProviderCancelledAttemptResult } from '../subscription/close-provider-cancelled-attempt.service.js';
import { lockAgreementScopeForPayer } from './agreement-scope-lock.js';
import { lockCustomerRow } from './lock-customer-row.js';
import { propagatePayerTransition } from './propagate-payer-transition.js';

/**
 * S41's agreement write after a fresh, matching cancelled provider read outside all locks.
 * The shared entry point owns that preflight. The agreement notice commits with the family;
 * no ordinary-subscription notice or checkout fact is emitted.
 */
export async function closeProviderCancelledAgreementAttempt(input: {
    readonly subscription: SelectSubscription;
    readonly providerLink: SelectProviderLink;
    readonly now: Date;
    readonly readAt: Date;
}): Promise<CloseProviderCancelledAttemptResult> {
    const { subscription, providerLink, now, readAt } = input;
    const written = await getDb().transaction(async (tx) => {
        if (!subscription.userId) return 'LOST_RACE' as const;
        await lockCustomerRow({ tx, userId: subscription.userId });
        const scopeLock = await lockAgreementScopeForPayer({
            tx,
            payerSubscriptionId: subscription.id
        });
        if (!scopeLock) return 'LOST_RACE' as const;
        const [payer] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, subscription.id))
            .for('update');
        if (
            payer?.status !== 'PENDING_AUTHORIZATION' ||
            payer.class !== 'ACUERDO' ||
            payer.paymentMethod !== 'CARD' ||
            payer.userId !== subscription.userId ||
            payer.agreementVersionId !== subscription.agreementVersionId
        )
            return 'LOST_RACE' as const;
        const [agreement] = await tx
            .select()
            .from(agreements)
            .where(eq(agreements.id, scopeLock.agreementId));
        const [version] = await tx
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.id, payer.agreementVersionId as string));
        if (
            agreement?.status !== 'OFFERED' ||
            version?.status !== 'OFFERED' ||
            version.changeKind !== 'INITIAL'
        )
            return 'LOST_RACE' as const;
        const children = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.payerSubscriptionId, payer.id))
            .orderBy(asc(subscriptions.id))
            .for('update');
        if (children.some((child) => child.status !== 'PENDING_AUTHORIZATION'))
            return 'LOST_RACE' as const;
        const [link] = await tx
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, payer.id))
            .orderBy(asc(providerLinks.id))
            .for('update');
        if (
            link?.id !== providerLink.id ||
            link.providerId !== providerLink.providerId ||
            link.provider !== providerLink.provider
        )
            return 'LOST_RACE' as const;
        const [fact] = await tx
            .select({ id: payments.id })
            .from(payments)
            .where(eq(payments.subscriptionId, payer.id))
            .limit(1);
        if (fact) return 'HAS_PAYMENT_FACT' as const;
        await tx
            .update(subscriptions)
            .set({ status: 'CHARGE_DECLINED', updatedAt: now })
            .where(eq(subscriptions.id, payer.id));
        await propagatePayerTransition({
            tx,
            payerSubscriptionId: payer.id,
            payerPreviousStatus: 'PENDING_AUTHORIZATION',
            transition: { kind: 'CHARGE_DECLINED', scopeLock },
            now,
            onMismatch: 'MARK'
        });
        await tx
            .update(providerLinks)
            .set({ cancelledSeenAt: link.cancelledSeenAt ?? readAt })
            .where(eq(providerLinks.id, link.id));
        await enqueueAttemptNotCompletedNotice({ tx, subscription: payer });
        return 'CLOSED' as const;
    });
    return written === 'CLOSED'
        ? { outcome: 'CLOSED' }
        : { outcome: 'NOT_APPLICABLE', reason: written };
}
