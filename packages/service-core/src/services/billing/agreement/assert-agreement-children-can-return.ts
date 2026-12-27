import {
    and,
    type DrizzleClient,
    eq,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    ne,
    planVersions,
    subscriptions
} from '@repo/db';
import { agreementTouristVipRedundant, agreementVerticalBlocked } from './agreement-errors.ts';
import { findAgreementBlockers } from './find-agreement-blockers.ts';

/** A closed child that the act is about to make live again. */
export interface ReturningAgreementChild {
    readonly vertical: string | null;
    readonly planVersionId: string | null;
}

/**
 * The live subscription, outside any agreement, whose plan version inherits Tourist VIP, if the
 * customer has one (AC-1.9). Only a PRINCIPAL has a plan version, so the join decides the class.
 */
async function findOwnVipInheritingSubscription(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<{ readonly id: string } | null> {
    const [row] = await input.tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .where(
            and(
                eq(subscriptions.userId, input.userId),
                ne(subscriptions.paymentMethod, 'AGREEMENT'),
                inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES),
                eq(planVersions.inheritsTouristVip, true)
            )
        )
        .limit(1);
    return row ?? null;
}

/**
 * Refuses to bring closed children back when, while they were closed, the customer covered the
 * same thing by other means. It applies the rules of signing an agreement: a tourist child next to
 * an own plan that inherits Tourist VIP (AC-1.9), and any other blocker of its vertical (AC-1.7).
 *
 * Call it with the customer's `users` row locked and before the first write.
 *
 * @param input.versionId - The agreement version of the live payer; its own children never block
 * @param input.children - The children that go from a terminal status to a live one
 * @throws {ServiceError} 422 `AGREEMENT_TOURIST_VIP_REDUNDANT`, or 409
 *   `AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION` / `AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT`
 */
export async function assertAgreementChildrenCanReturn(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly versionId: string;
    readonly children: readonly ReturningAgreementChild[];
}): Promise<void> {
    const { tx, userId } = input;
    const verticals = input.children.flatMap((child) => (child.vertical ? [child.vertical] : []));
    if (verticals.length === 0) return;
    if (verticals.includes('tourist')) {
        const inheriting = await findOwnVipInheritingSubscription({ tx, userId });
        if (inheriting)
            throw agreementTouristVipRedundant({ inheritingSubscriptionId: inheriting.id });
    }
    const versionIds = input.children.flatMap((child) =>
        child.planVersionId ? [child.planVersionId] : []
    );
    const inheritingVersions = await tx
        .select({ id: planVersions.id })
        .from(planVersions)
        .where(and(inArray(planVersions.id, versionIds), eq(planVersions.inheritsTouristVip, true)))
        .limit(1);
    const blocking = await findAgreementBlockers({
        tx,
        userId,
        verticals,
        includeTouristIfVip: inheritingVersions.length > 0,
        at: 'AUTHORIZE',
        // Only read at 'OFFER'; the payer's children are excluded by version here.
        paymentMethod: 'CARD',
        versionId: input.versionId
    });
    if (blocking.length > 0) throw agreementVerticalBlocked(blocking);
}
