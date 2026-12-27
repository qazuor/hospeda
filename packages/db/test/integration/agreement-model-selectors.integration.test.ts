import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { SubscriptionModel } from '../../src/models/subscription/subscription.model.ts';
import { touristVipModel } from '../../src/models/subscription/tourist-vip.model.ts';
import {
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    billingOptions,
    plans,
    planVersions,
    subscriptions,
    users
} from '../../src/schemas/index.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

beforeAll(() => setDb(getTestDb()));
afterAll(closeTestPool);

const now = new Date('2026-12-26T12:00:00Z');

/** Seeds a live agreement aggregate: one ACUERDO payer plus one AGREEMENT child. */
async function seedAgreementRow(input: {
    readonly paymentMethod?: 'CARD' | 'MANUAL';
    readonly status?: string;
    readonly vertical?: string;
}) {
    const db = getTestDb();
    const userId = crypto.randomUUID();
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    const childId = crypto.randomUUID();
    const originPlanId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    const vertical = input.vertical ?? 'venue';
    const status = input.status ?? 'ACTIVE';
    const paymentMethod = input.paymentMethod ?? 'CARD';
    await db.insert(users).values({ id: userId, slug: userId, email: `${userId}@example.test` });
    await db.insert(agreements).values({
        id: agreementId,
        customerUserId: userId,
        tradeName: 'Agreement',
        createdBy: userId,
        status: 'ACTIVE'
    });
    await db.insert(agreementVersions).values({
        id: versionId,
        agreementId,
        versionNumber: 1,
        paymentMethod,
        amountMinor: 1500,
        cycle: 'monthly',
        graceDays: paymentMethod === 'CARD' ? 7 : null,
        changeKind: 'INITIAL',
        status: 'ACTIVE',
        activatedAt: now,
        createdBy: userId
    });
    await db
        .insert(plans)
        .values({ id: originPlanId, vertical, slug: originPlanId, name: 'Origin' });
    await db.insert(plans).values({
        id: planId,
        vertical,
        slug: planId,
        name: 'Private',
        visibility: 'PRIVATE',
        originPlanId
    });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        visibility: 'PRIVATE',
        rank: 0,
        current: false,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    await db
        .insert(agreementVersionLines)
        .values({ agreementVersionId: versionId, vertical, planVersionId });
    await db
        .insert(agreementVersionItems)
        .values({ agreementVersionId: versionId, position: 1, text: 'Benefit' });
    await db.insert(subscriptions).values({
        id: payerId,
        userId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod,
        status,
        createdAt: now
    });
    await db.insert(subscriptions).values({
        id: childId,
        userId,
        class: 'PRINCIPAL',
        vertical,
        planVersionId,
        payerSubscriptionId: payerId,
        paymentMethod: 'AGREEMENT',
        status,
        createdAt: now
    });
    return { userId, payerId, childId, planVersionId, vertical };
}

async function seedStandalonePrincipal(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly status?: string;
    readonly paymentMethod?: 'CARD' | 'MANUAL';
}) {
    const db = getTestDb();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await db
        .insert(plans)
        .values({ id: planId, vertical: input.vertical, slug: planId, name: 'Public' });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: input.vertical,
        rank: 1,
        current: true,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    const billingOptionId = crypto.randomUUID();
    await db.insert(billingOptions).values({
        id: billingOptionId,
        planVersionId,
        cycle: 'monthly',
        amount: 250000,
        currency: 'ARS'
    });
    const [row] = await db
        .insert(subscriptions)
        .values({
            userId: input.userId,
            vertical: input.vertical,
            planVersionId,
            billingOptionId,
            paymentMethod: input.paymentMethod ?? 'CARD',
            status: input.status ?? 'ACTIVE',
            class: 'PRINCIPAL',
            createdAt: now
        })
        .returning({ id: subscriptions.id });
    return row?.id ?? '';
}

describe('agreement model selectors (AC-7.10)', () => {
    it('countGracePeriodForUser counts an agreement once and an ordinary MANUAL plan as before', async () => {
        const f = await seedAgreementRow({ status: 'GRACE_PERIOD', paymentMethod: 'CARD' });
        await seedStandalonePrincipal({
            userId: f.userId,
            vertical: 'experience',
            status: 'GRACE_PERIOD',
            paymentMethod: 'MANUAL'
        });
        const model = new SubscriptionModel();
        expect(await model.countGracePeriodForUser({ userId: f.userId })).toBe(2);
    });

    it('findTitleRows counts an agreement child as a title', async () => {
        const f = await seedAgreementRow({ status: 'ACTIVE', vertical: 'venue' });
        const rows = await touristVipModel.findTitleRows({ userId: f.userId });
        expect(rows.map((row) => row.id)).toContain(f.childId);
    });

    it('findCancellableRows excludes an agreement child but keeps a standalone tourist', async () => {
        const childOwner = await seedAgreementRow({ status: 'ACTIVE', vertical: 'tourist' });
        expect(await touristVipModel.findCancellableRows({ userId: childOwner.userId })).toEqual(
            []
        );

        const standaloneUser = crypto.randomUUID();
        await getTestDb()
            .insert(users)
            .values({
                id: standaloneUser,
                slug: standaloneUser,
                email: `${standaloneUser}@example.test`
            });
        const standalone = await seedStandalonePrincipal({
            userId: standaloneUser,
            vertical: 'tourist',
            status: 'ACTIVE'
        });
        const rows = await touristVipModel.findCancellableRows({ userId: standaloneUser });
        expect(rows.map((row) => row.subscription.id)).toContain(standalone);
    });
});
