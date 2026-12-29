// HOS-3556, HOS-3555 and HOS-3563: the notices of an agreement attempt that dies name the agreement.
// HOS-3368: every notice before a cancellation says whether its customer can enter My account.
import {
    agreements,
    agreementVersionLines,
    agreementVersions,
    emailOutbox,
    eq,
    getDb,
    payments,
    plans,
    planVersions,
    receipts,
    subscriptions,
    users
} from '@repo/db';
import { AgreementNoticeSubjectSchema } from '@repo/schemas';
import {
    BEFORE_CANCEL_TEMPLATE_BY_KIND,
    type BeforeCancelNoticeKind,
    issueReceiptAccessToken
} from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beforeCancelNotice } from '../../../src/routes/billing-subscription/before-cancel-notice';
import { readReceiptByAccessToken } from '../../../src/services/payment-receipt/receipt-token-read';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

async function seedPayer(account: Partial<typeof users.$inferInsert> = {}) {
    const db = getDb();
    const userId = crypto.randomUUID();
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const originPlanId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    await db
        .insert(users)
        .values({ id: userId, slug: userId, email: `${userId}@example.test`, ...account });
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

    // AC-18.10: every kind, so a new one cannot send an unclaimed customer to My account.
    it.each(
        Object.keys(BEFORE_CANCEL_TEMPLATE_BY_KIND) as BeforeCancelNoticeKind[]
    )('%s says the customer of the agreement never activated the account', async (kind) => {
        const { userId, payerId } = await seedPayer({ provisionedAt: new Date() });

        expect(await payloadOf({ subscriptionId: payerId, userId, kind })).toMatchObject({
            subscriptionId: payerId,
            locale: 'es',
            accountUnclaimed: true,
            agreement: { tradeName: 'Attempt agreement' }
        });
    });

    it('a suspension keeps the content its caller read, and only that', async () => {
        const { userId, payerId } = await seedPayer({ provisionedAt: new Date() });
        const content = {
            vertical: 'venue',
            paymentMethod: 'CARD',
            touristVipLost: false,
            oneTimeAddons: [],
            promoLost: false
        } as const;
        await beforeCancelNotice.beforeCancel({
            subscriptionId: payerId,
            userId,
            kind: 'ARREARS_SUSPENSION',
            content
        });
        const [row] = await getDb()
            .select({ payload: emailOutbox.payload })
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, userId));
        expect(row?.payload).toEqual({ subscriptionId: payerId, ...content });
    });
});

describe('the receipt of an agreement whose customer never activated the account', () => {
    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
    });
    afterAll(async () => testDb.teardown());

    it('opens with the token of the mail and no session', async () => {
        const { userId, payerId } = await seedPayer({ provisionedAt: new Date() });
        const db = getDb();
        const [payment] = await db
            .insert(payments)
            .values({
                subscriptionId: payerId,
                amount: 1500,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: 'MERCADO_PAGO',
                providerFactId: crypto.randomUUID(),
                factAt: new Date()
            })
            .returning({ id: payments.id });
        const [receipt] = await db
            .insert(receipts)
            .values({
                paymentId: payment?.id,
                receiptNumber: 800_000_000 + Math.floor(Math.random() * 99_000_000),
                payerName: 'Customer',
                payerEmail: `${userId}@example.test`
            })
            .returning({ id: receipts.id });
        const receiptId = receipt?.id ?? '';
        const { token } = await issueReceiptAccessToken({
            tx: db,
            receiptId,
            userId,
            now: new Date()
        });

        expect(await readReceiptByAccessToken({ receiptId, token })).toMatchObject({
            id: receiptId,
            amountMinor: 1500
        });
    });
});
