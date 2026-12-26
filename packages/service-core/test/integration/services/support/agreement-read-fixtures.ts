/**
 * Agreements as the billing READS find them (HOS-3557, HOS-3591, HOS-3409): one `ACUERDO` payer and
 * one `AGREEMENT` child per line, each in the state the test asks for. Rows are inserted directly,
 * so a payer and its children may disagree on purpose.
 */
import {
    agreements,
    agreementVersionLines,
    agreementVersions,
    type DrizzleClient,
    plans,
    planVersions,
    setDb,
    subscriptions
} from '@repo/db';
import type { VerticalEnum } from '@repo/schemas';
import { getServiceTestDb, withServiceTestTransaction } from '../helpers.js';
import { nextPlanVersionRank } from './plan-version-rank.js';

/** 21:30 of 2026-11-30 in Argentina, already December in UTC. */
export const agreementCreatedAt = new Date('2026-12-01T00:30:00.000Z');

const TERMINAL = ['ABANDONED', 'CANCELLED', 'CHARGE_DECLINED'];

/** The clocks a status needs to satisfy the CHECKs of `subscription`. */
function clocksOf(input: { readonly status: string; readonly serviceEndsAt?: Date }) {
    const grace = input.status === 'GRACE_PERIOD';
    return {
        graceStartedAt: grace ? agreementCreatedAt : null,
        graceEndsAt: grace ? new Date('2026-12-08T00:30:00.000Z') : null,
        serviceEndsAt: input.serviceEndsAt ?? null
    };
}

/** Inserts an `OFFERED` or `ACTIVE` agreement (or an ended one) with its first version. */
export async function seedAgreementVersion(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly paymentMethod: 'CARD' | 'MANUAL';
        readonly agreementStatus: 'OFFERED' | 'ACTIVE' | 'ENDED' | 'WITHDRAWN';
        readonly amountMinor?: number;
        readonly cycle?: 'monthly' | 'annual';
    }
): Promise<{ readonly agreementId: string; readonly versionId: string }> {
    const { agreementStatus: status, userId } = input;
    const closed = status === 'ENDED' || status === 'WITHDRAWN';
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    await tx.insert(agreements).values({
        id: agreementId,
        customerUserId: userId,
        tradeName: 'Agreement reads',
        status,
        endedAt: closed ? agreementCreatedAt : null,
        endReason: closed ? (status === 'ENDED' ? 'FIRST_CHARGE_DECLINED' : 'WITHDRAWN') : null,
        createdBy: userId
    });
    await tx.insert(agreementVersions).values({
        id: versionId,
        agreementId,
        versionNumber: 1,
        paymentMethod: input.paymentMethod,
        amountMinor: input.amountMinor ?? 4_500_000,
        cycle: input.cycle ?? 'annual',
        graceDays: input.paymentMethod === 'CARD' ? 7 : null,
        changeKind: 'INITIAL',
        status,
        activatedAt: status === 'ACTIVE' || status === 'ENDED' ? agreementCreatedAt : null,
        closedAt: closed ? agreementCreatedAt : null,
        createdBy: userId
    });
    return { agreementId, versionId };
}

/** Inserts one more payer of a version (a retry leaves its declined predecessor behind). */
export async function seedAgreementPayer(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly versionId: string;
        readonly paymentMethod: 'CARD' | 'MANUAL';
        readonly status: string;
        readonly serviceEndsAt?: Date;
        readonly updatedAt?: Date;
    }
): Promise<string> {
    const id = crypto.randomUUID();
    await tx.insert(subscriptions).values({
        id,
        userId: input.userId,
        class: 'ACUERDO',
        agreementVersionId: input.versionId,
        paymentMethod: input.paymentMethod,
        status: input.status,
        createdAt: agreementCreatedAt,
        updatedAt: input.updatedAt ?? agreementCreatedAt,
        ...clocksOf(input)
    });
    return id;
}

/** Inserts a PRIVATE plan version in a vertical. */
export async function seedPrivatePlanVersion(
    tx: DrizzleClient,
    vertical: string
): Promise<{ readonly planId: string; readonly planVersionId: string }> {
    const originPlanId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await tx
        .insert(plans)
        .values({ id: originPlanId, vertical, slug: originPlanId, name: 'Public origin' });
    await tx.insert(plans).values({
        id: planId,
        vertical,
        slug: planId,
        name: `Private ${vertical}`,
        visibility: 'PRIVATE',
        originPlanId
    });
    await tx.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        visibility: 'PRIVATE',
        rank: nextPlanVersionRank(),
        current: true,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    return { planId, planVersionId };
}

/** One child of a seeded agreement. */
export interface SeededAgreementChild {
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly planId: string;
    readonly planVersionId: string;
}

/** Inserts a whole agreement of a user: its version, its lines, the payer and one child per line. */
export async function seedAgreementRows(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly payerStatus: string;
        readonly agreementStatus?: 'OFFERED' | 'ACTIVE' | 'ENDED' | 'WITHDRAWN';
        readonly lines: readonly {
            readonly vertical: VerticalEnum;
            readonly status?: string;
            readonly serviceEndsAt?: Date;
            readonly updatedAt?: Date;
        }[];
        readonly amountMinor?: number;
        readonly cycle?: 'monthly' | 'annual';
        readonly payerServiceEndsAt?: Date;
        readonly payerUpdatedAt?: Date;
    }
) {
    const paymentMethod = input.paymentMethod ?? 'CARD';
    const agreementStatus =
        input.agreementStatus ??
        (input.payerStatus === 'PENDING_AUTHORIZATION'
            ? 'OFFERED'
            : TERMINAL.includes(input.payerStatus)
              ? 'ENDED'
              : 'ACTIVE');
    const agreement = await seedAgreementVersion(tx, { ...input, paymentMethod, agreementStatus });
    const payerId = await seedAgreementPayer(tx, {
        userId: input.userId,
        versionId: agreement.versionId,
        paymentMethod,
        status: input.payerStatus,
        serviceEndsAt: input.payerServiceEndsAt,
        updatedAt: input.payerUpdatedAt
    });
    const children: SeededAgreementChild[] = [];
    for (const line of input.lines) {
        const plan = await seedPrivatePlanVersion(tx, line.vertical);
        await tx.insert(agreementVersionLines).values({
            agreementVersionId: agreement.versionId,
            vertical: line.vertical,
            planVersionId: plan.planVersionId
        });
        const subscriptionId = crypto.randomUUID();
        const status = line.status ?? input.payerStatus;
        await tx.insert(subscriptions).values({
            id: subscriptionId,
            userId: input.userId,
            class: 'PRINCIPAL',
            vertical: line.vertical,
            planVersionId: plan.planVersionId,
            payerSubscriptionId: payerId,
            paymentMethod: 'AGREEMENT',
            status,
            createdAt: agreementCreatedAt,
            updatedAt: line.updatedAt ?? agreementCreatedAt,
            ...clocksOf({ status, serviceEndsAt: line.serviceEndsAt })
        });
        children.push({ subscriptionId, vertical: line.vertical, ...plan });
    }
    return { ...agreement, payerId, children };
}

/**
 * A rolled-back transaction that `getDb()` also answers, for services that take no `tx`: nothing a
 * test seeds is ever visible to another file of the same worker database.
 */
export async function withAgreementReads(
    body: (tx: DrizzleClient) => Promise<void>
): Promise<void> {
    try {
        await withServiceTestTransaction(async (tx) => {
            setDb(tx);
            await body(tx);
        });
    } finally {
        setDb(getServiceTestDb());
    }
}
