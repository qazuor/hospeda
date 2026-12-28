/** Shared by the suites of the agreement staff gate (HOS-2211 D25, AC-10.3). */
import {
    billingOptions,
    courtesyGrants,
    type DrizzleClient,
    domainEvent,
    emailOutbox,
    eq,
    inArray,
    manualPayments,
    plans,
    planVersions,
    subscriptions
} from '@repo/db';
import type { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { nextPlanVersionRank } from '../../../../../packages/service-core/test/integration/services/support/plan-version-rank';

/** What the gate answers. */
export const FORBIDDEN = {
    status: 403,
    code: 'FORBIDDEN',
    reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
} as const;

/** Everything the acts could write for this agreement. */
export async function snapshot(input: {
    readonly tx: DrizzleClient;
    readonly agreement: Awaited<ReturnType<typeof seedAgreement>>;
}) {
    const { tx, agreement } = input;
    const ids = [agreement.payerId, ...agreement.childIds];
    return {
        rows: await tx
            .select()
            .from(subscriptions)
            .where(inArray(subscriptions.id, ids))
            .orderBy(subscriptions.id),
        installments: await tx
            .select()
            .from(manualPayments)
            .where(inArray(manualPayments.subscriptionId, ids))
            .orderBy(manualPayments.id),
        courtesies: await tx
            .select()
            .from(courtesyGrants)
            .where(eq(courtesyGrants.beneficiaryUserId, agreement.userId)),
        events: await tx.select().from(domainEvent).where(inArray(domainEvent.entityId, ids)),
        mails: await tx
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, agreement.userId))
    };
}

/** Turn a seeded child into a plain manual principal on a public plan, no agreement around it. */
export async function makeOrdinary(input: {
    readonly tx: DrizzleClient;
    readonly childId: string;
}) {
    const { tx, childId } = input;
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await tx
        .insert(plans)
        .values({ id: planId, vertical: 'venue', slug: `gate-${planId}`, name: 'Public' });
    await tx.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: 'venue',
        rank: nextPlanVersionRank(),
        current: true,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    const [option] = await tx
        .insert(billingOptions)
        .values({ planVersionId, cycle: 'monthly', amount: 1000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('Expected option');
    await tx
        .update(subscriptions)
        .set({
            planVersionId,
            paymentMethod: 'MANUAL',
            payerSubscriptionId: null,
            billingOptionId: option.id
        })
        .where(eq(subscriptions.id, childId));
}
