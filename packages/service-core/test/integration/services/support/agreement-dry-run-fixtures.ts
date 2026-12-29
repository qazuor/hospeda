import {
    agreementModel,
    billingOptions,
    type DrizzleClient,
    plans,
    planVersions,
    platformSettings,
    sql
} from '@repo/db';
import type { VerticalValue } from '@repo/schemas';
import { evaluateAgreementAuthorize } from '../../../../src/services/billing/agreement/evaluate-agreement-authorize.js';
import { agreementFixtureNow } from '../agreement-fixtures.js';
import { seedPrivatePlanVersion } from './agreement-offer-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './coverage-fixtures.js';
import { nextPlanVersionRank } from './plan-version-rank.js';

export const FROZEN = 'billing.paidSignupsFreeze';
const DEFAULTS = 'billing.agreementDefaults';

/** An `OFFERED` CARD agreement nobody has pressed yet: it has no payer and no child. */
export async function offered(
    tx: DrizzleClient,
    input: {
        readonly userId?: string;
        readonly verticals?: readonly VerticalValue[];
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly current?: boolean;
        readonly cycle?: 'monthly' | 'annual';
        readonly inheritsTouristVip?: boolean;
    } = {}
) {
    const { verticals = ['venue'], paymentMethod = 'CARD', current } = input;
    const userId = input.userId ?? (await seedCoverageUser(tx)).userId;
    const lines = [];
    for (const vertical of verticals)
        lines.push({
            vertical,
            planVersionId: await seedPrivatePlanVersion(tx, {
                vertical,
                current,
                inheritsTouristVip: input.inheritsTouristVip
            })
        });
    const ids = await agreementModel.insertOffer({
        tx,
        customerUserId: userId,
        tradeName: 'Costa Group',
        internalNotes: null,
        createdBy: userId,
        now: agreementFixtureNow,
        terms: {
            paymentMethod,
            cycle: input.cycle ?? 'monthly',
            amountMinor: 50_000,
            graceDays: paymentMethod === 'CARD' ? 5 : null,
            lines,
            items: ['Photo session']
        }
    });
    return { userId, ...ids };
}

/** The dry run inside a READ ONLY savepoint: Postgres itself refuses any write or row lock. */
export function dryRun(
    tx: DrizzleClient,
    ids: { readonly agreementId: string; readonly versionId: string }
) {
    return tx.transaction(async (readOnly) => {
        await readOnly.execute(sql`SET TRANSACTION READ ONLY`);
        return evaluateAgreementAuthorize({
            tx: readOnly as unknown as DrizzleClient,
            agreementId: ids.agreementId,
            versionId: ids.versionId
        });
    });
}

/** Writes a platform setting. */
export async function setting(tx: DrizzleClient, userId: string, key: string, value: object) {
    await tx
        .insert(platformSettings)
        .values({ key, value, updatedBy: userId } as typeof platformSettings.$inferInsert)
        .onConflictDoUpdate({ target: platformSettings.key, set: { value } as never });
}

/** Moves the highest amount an agreement may charge. */
export const capAt = (tx: DrizzleClient, userId: string, maxChargeMinor: number) =>
    setting(tx, userId, DEFAULTS, {
        defaultGraceDays: 10,
        maxChargeMinor,
        linkExpiryDays: 14,
        applyingStaleHours: 24
    });

/** An ordinary PRINCIPAL of the customer, on a plan that may inherit Tourist VIP. */
export async function ordinary(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical: VerticalValue;
        readonly status?: string;
        readonly inheritsTouristVip?: boolean;
    }
) {
    const plan = await seedCoveragePlanVersion(tx, input.vertical);
    let { planVersionId, billingOptionId } = plan;
    if (input.inheritsTouristVip) {
        const vip = await seedVipPlan(tx, input.vertical);
        planVersionId = vip.planVersionId;
        billingOptionId = vip.billingOptionId;
    }
    return seedCoverageSubscription(tx, {
        userId: input.userId,
        vertical: input.vertical,
        planVersionId,
        billingOptionId,
        status: input.status ?? 'ACTIVE'
    });
}

/** A public plan whose version inherits Tourist VIP. */
async function seedVipPlan(tx: DrizzleClient, vertical: VerticalValue) {
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    const billingOptionId = crypto.randomUUID();
    await tx.insert(plans).values({ id: planId, vertical, slug: planId, name: 'VIP plan' });
    await tx.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        rank: nextPlanVersionRank(),
        sellable: true,
        current: true,
        trialDays: 0,
        allowsPause: false,
        inheritsTouristVip: true
    });
    await tx.insert(billingOptions).values({
        id: billingOptionId,
        planVersionId,
        cycle: 'monthly',
        amount: 100_000,
        currency: 'ARS'
    });
    return { planVersionId, billingOptionId };
}
