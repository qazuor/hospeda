// HOS-3556, HOS-3555 and HOS-3563: the notices of an agreement attempt that dies name the agreement.
import {
    agreements,
    agreementVersionLines,
    agreementVersions,
    emailOutbox,
    eq,
    getDb,
    plans,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { AgreementNoticeSubjectSchema } from '@repo/schemas';
import type { BeforeCancelNoticeKind } from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beforeCancelNotice } from '../../../src/routes/billing-subscription/before-cancel-notice';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

async function seedPayer() {
    const db = getDb();
    const userId = crypto.randomUUID();
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const originPlanId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    await db.insert(users).values({ id: userId, slug: userId, email: `${userId}@example.test` });
    await db.insert(agreements).values({
        id: agreementId,
        customerUserId: userId,
        tradeName: 'Attempt agreement',
        status: 'OFFERED',
        createdBy: userId
    });
    await db.insert(agreementVersions).values({
        id: versionId,
        agreementId,
        versionNumber: 1,
        paymentMethod: 'CARD',
        amountMinor: 1500,
        cycle: 'monthly',
        graceDays: 7,
        changeKind: 'INITIAL',
        status: 'OFFERED',
        createdBy: userId
    });
    await db.insert(plans).values({
        id: originPlanId,
        vertical: 'venue',
        slug: originPlanId,
        name: 'Public origin'
    });
    await db.insert(plans).values({
        id: planId,
        vertical: 'venue',
        slug: planId,
        name: 'Venue',
        visibility: 'PRIVATE',
        originPlanId
    });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: 'venue',
        visibility: 'PRIVATE',
        rank: 0,
        current: false,
        sellable: false,
        trialDays: 0,
        allowsPause: false
    });
    await db
        .insert(agreementVersionLines)
        .values({ agreementVersionId: versionId, vertical: 'venue', planVersionId });
    await db.insert(subscriptions).values({
        id: payerId,
        userId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod: 'CARD',
        status: 'PENDING_AUTHORIZATION'
    });
    return { userId, payerId };
}

/** Enqueues one notice and returns its payload. */
async function payloadOf(input: {
    readonly subscriptionId: string;
    readonly userId: string;
    readonly kind: BeforeCancelNoticeKind;
}) {
    await beforeCancelNotice.beforeCancel(input);
    const [row] = await getDb()
        .select({ payload: emailOutbox.payload })
        .from(emailOutbox)
        .where(eq(emailOutbox.recipientUserId, input.userId));
    return row?.payload as Record<string, unknown>;
}

describe('the attempt-cancelled notice of an agreement', () => {
    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
    });
    afterAll(async () => testDb.teardown());

    it.each([
        'ATTEMPT_CANCELLED',
        'FIRST_CHARGE_DECLINED',
        'AUTHORIZATION_EXPIRED'
    ] as const)('%s names the agreement when the attempt belongs to its payer', async (kind) => {
        const { userId, payerId } = await seedPayer();
        const payload = await payloadOf({
            subscriptionId: payerId,
            userId,
            kind
        });
        const { subscriptionId, locale, ...subject } = payload;
        expect(subscriptionId).toBe(payerId);
        expect(locale).toBe('es');
        expect(AgreementNoticeSubjectSchema.parse(subject).agreement).toMatchObject({
            tradeName: 'Attempt agreement',
            lines: [{ vertical: 'venue', planName: 'Venue' }]
        });
    });

    it('keeps the ordinary payload of any other subscription', async () => {
        const { userId } = await seedPayer();
        const subscriptionId = crypto.randomUUID();
        expect(await payloadOf({ subscriptionId, userId, kind: 'ATTEMPT_CANCELLED' })).toEqual({
            subscriptionId
        });
    });

    it('leaves the other kinds of a payer as they were', async () => {
        const { userId, payerId } = await seedPayer();
        expect(
            await payloadOf({ subscriptionId: payerId, userId, kind: 'DIRECT_CANCELLATION' })
        ).toEqual({ subscriptionId: payerId });
    });
});
