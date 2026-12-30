import {
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    type DrizzleClient,
    eq,
    plans,
    planVersionLimits,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { VerticalValue } from '@repo/schemas';
import { PUBLICATION_LIMIT_KEYS, type PublicationVertical } from '@repo/verticals';
import type { SubscriptionStatus } from '../../../src/services/billing/agreement/payer-transition.ts';

/** Derived fixture state; pending and grace aliases match the phase worksheets. */
export type AgreementFixtureState = 'PENDING' | 'GRACE' | Exclude<SubscriptionStatus, 'PAUSED'>;
const isPublicationVertical = (vertical: string): vertical is PublicationVertical =>
    vertical in PUBLICATION_LIMIT_KEYS;

/** Fixed clock shared by agreement integration fixtures. */
export const agreementFixtureNow = new Date('2026-12-26T12:00:00Z');

/** Seed a complete agreement without external calls; the fake retains all default lies. */
export async function seedAgreement({
    tx,
    paymentMethod = 'CARD',
    cycle = 'monthly',
    amountMinor = 1500,
    graceDays = 7,
    planGraceDays,
    lines = [{ vertical: 'venue' }],
    state = 'ACTIVE',
    userId: explicitUserId
}: {
    readonly tx: DrizzleClient;
    readonly paymentMethod?: 'CARD' | 'MANUAL';
    readonly cycle?: 'monthly' | 'annual';
    readonly amountMinor?: number;
    readonly graceDays?: number;
    /** Grace days of the private plan versions; the column default when omitted. */
    readonly planGraceDays?: number;
    readonly lines?: readonly {
        readonly vertical: VerticalValue;
        readonly inheritsTouristVip?: boolean;
        /** Name of the line's private plan. */
        readonly planName?: string;
        /** Listings the private plan publishes; no limit row when omitted. */
        readonly publicationLimit?: number;
    }[];
    readonly state?: AgreementFixtureState;
    /** Reuse an existing customer instead of creating a fresh one. */
    readonly userId?: string;
}) {
    const now = agreementFixtureNow;
    const status =
        state === 'PENDING' ? 'PENDING_AUTHORIZATION' : state === 'GRACE' ? 'GRACE_PERIOD' : state;
    const pending = status === 'PENDING_AUTHORIZATION';
    const abandoned = status === 'ABANDONED';
    const ended = status === 'CANCELLED' || status === 'CHARGE_DECLINED';
    const userId = explicitUserId ?? crypto.randomUUID();
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    await tx
        .insert(users)
        .values({ id: userId, slug: userId, email: `${userId}@example.test` })
        .onConflictDoNothing();
    await tx.insert(agreements).values({
        id: agreementId,
        customerUserId: userId,
        tradeName: 'Integration agreement',
        createdBy: userId,
        status: pending ? 'OFFERED' : abandoned ? 'WITHDRAWN' : ended ? 'ENDED' : 'ACTIVE',
        endedAt: abandoned || ended ? now : null,
        endReason: abandoned ? 'WITHDRAWN' : ended ? 'STAFF_CANCELLED' : null
    });
    await tx.insert(agreementVersions).values({
        id: versionId,
        agreementId,
        versionNumber: 1,
        paymentMethod,
        amountMinor,
        cycle,
        graceDays: paymentMethod === 'CARD' ? graceDays : null,
        changeKind: 'INITIAL',
        status: pending ? 'OFFERED' : abandoned ? 'WITHDRAWN' : ended ? 'ENDED' : 'ACTIVE',
        activatedAt: pending || abandoned ? null : now,
        closedAt: ended || abandoned ? now : null,
        createdBy: userId,
        createdAt: now
    });
    const clocks = {
        graceStartedAt: status === 'GRACE_PERIOD' ? now : null,
        graceEndsAt:
            status === 'GRACE_PERIOD' ? new Date(now.getTime() + graceDays * 86_400_000) : null,
        serviceEndsAt: status === 'CANCEL_SCHEDULED' ? new Date(now.getTime() + 86_400_000) : null
    };
    await tx.insert(subscriptions).values({
        id: payerId,
        userId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod,
        status,
        createdAt: now,
        ...clocks
    });
    const childIds: string[] = [];
    for (const line of lines) {
        const originPlanId = crypto.randomUUID();
        const planId = crypto.randomUUID();
        const planVersionId = crypto.randomUUID();
        const childId = crypto.randomUUID();
        await tx.insert(plans).values({
            id: originPlanId,
            vertical: line.vertical,
            slug: originPlanId,
            name: 'Public origin'
        });
        await tx.insert(plans).values({
            id: planId,
            vertical: line.vertical,
            slug: planId,
            name: line.planName ?? 'Private plan',
            visibility: 'PRIVATE',
            originPlanId
        });
        await tx.insert(planVersions).values({
            id: planVersionId,
            planId,
            vertical: line.vertical,
            visibility: 'PRIVATE',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            ...(planGraceDays === undefined ? {} : { graceDays: planGraceDays }),
            allowsPause: false,
            inheritsTouristVip: line.inheritsTouristVip ?? false
        });
        if (line.publicationLimit !== undefined) {
            if (!isPublicationVertical(line.vertical)) throw new Error('Line without listings');
            await tx.insert(planVersionLimits).values({
                planVersionId,
                key: PUBLICATION_LIMIT_KEYS[line.vertical],
                value: line.publicationLimit
            });
        }
        await tx
            .insert(agreementVersionLines)
            .values({ agreementVersionId: versionId, vertical: line.vertical, planVersionId });
        await tx.insert(subscriptions).values({
            id: childId,
            userId,
            class: 'PRINCIPAL',
            vertical: line.vertical,
            planVersionId,
            payerSubscriptionId: payerId,
            paymentMethod: 'AGREEMENT',
            status,
            createdAt: now,
            ...clocks
        });
        childIds.push(childId);
    }
    await tx
        .insert(agreementVersionItems)
        .values({ agreementVersionId: versionId, position: 1, text: 'Integration benefit' });
    const provider = new FakePaymentProvider({ idNamespace: payerId, clock: { now: () => now } });
    return { agreementId, versionId, payerId, childIds, userId, provider };
}

/** Introduce child drift in the caller's transaction without changing its anchors. */
export async function driftChild({
    tx,
    childId,
    status
}: {
    readonly tx: DrizzleClient;
    readonly childId: string;
    readonly status: SubscriptionStatus;
}): Promise<void> {
    await tx.update(subscriptions).set({ status }).where(eq(subscriptions.id, childId));
}
