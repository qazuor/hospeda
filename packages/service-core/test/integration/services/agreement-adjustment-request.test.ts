import { agreementAdjustmentRequests, agreements, emailOutbox, eq } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { requestAgreementAdjustment } from '../../../src/services/billing/agreement/request-agreement-adjustment.service';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterAll(closeServiceTestPool);

describe('agreement adjustment requests', () => {
    async function fixture({
        state = 'PENDING',
        paymentMethod = 'CARD'
    }: Pick<Parameters<typeof seedAgreement>[0], 'state' | 'paymentMethod'> = {}) {
        const db = getServiceTestDb();
        const f = await db.transaction((tx) => seedAgreement({ tx, state, paymentMethod }));
        const input = {
            agreementId: f.agreementId,
            actor: { userId: f.userId, impersonated: false },
            request: {
                versionId: f.versionId,
                requestId: crypto.randomUUID(),
                message: ' <b>More listings</b> '
            }
        };
        const ports = {
            now: () => agreementFixtureNow,
            recipients: async () => [
                {
                    userId: f.userId,
                    email: `${f.userId}@example.test`,
                    locale: 'es' as const
                }
            ]
        };
        return { db, f, input, ports };
    }

    it('persists literal trimmed text once and keeps the offer intact across concurrent replay', async () => {
        const { db, f, input, ports } = await fixture();
        const results = await Promise.all([
            requestAgreementAdjustment(input, ports),
            requestAgreementAdjustment(input, ports)
        ]);
        expect(results.map((row) => row.replay).sort()).toEqual([false, true]);
        expect(results[0]?.createdAt).toBe(results[1]?.createdAt);
        const requests = await db
            .select()
            .from(agreementAdjustmentRequests)
            .where(eq(agreementAdjustmentRequests.versionId, f.versionId));
        expect(requests).toHaveLength(1);
        expect(requests[0]?.message).toBe('<b>More listings</b>');
        const mails = await db
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, f.userId));
        expect(mails).toHaveLength(1);
        expect(mails[0]?.template).toBe('billing.agreement-adjustment-requested');
        expect(
            (await db.select().from(agreements).where(eq(agreements.id, f.agreementId)))[0]?.status
        ).toBe('OFFERED');
        await expect(
            requestAgreementAdjustment(
                { ...input, request: { ...input.request, message: 'Different' } },
                ports
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_RESPONSE_CONFLICT' });
    });

    it('refuses impersonation, a foreign owner and a stale version without a notice', async () => {
        const { db, f, input, ports } = await fixture();
        await expect(
            requestAgreementAdjustment(
                { ...input, actor: { ...input.actor, impersonated: true } },
                ports
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            requestAgreementAdjustment(
                { ...input, actor: { userId: crypto.randomUUID(), impersonated: false } },
                ports
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(
            requestAgreementAdjustment(
                { ...input, request: { ...input.request, versionId: crypto.randomUUID() } },
                ports
            )
        ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
        expect(
            await db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId))
        ).toEqual([]);
    });

    it.each([
        'CARD',
        'MANUAL'
    ] as const)('refuses a withdrawn %s version without a row or a notice', async (paymentMethod) => {
        const { db, f, input, ports } = await fixture({ paymentMethod, state: 'ABANDONED' });
        await expect(requestAgreementAdjustment(input, ports)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        expect(
            await db
                .select()
                .from(agreementAdjustmentRequests)
                .where(eq(agreementAdjustmentRequests.versionId, f.versionId))
        ).toEqual([]);
        expect(
            await db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId))
        ).toEqual([]);
    });

    it('keeps a durable delivery failure when nobody holds the permission', async () => {
        const { db, input, ports } = await fixture();
        await requestAgreementAdjustment(input, { ...ports, recipients: async () => [] });
        const rows = await db
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.lastError, 'NO_ELIGIBLE_AGREEMENT_RECIPIENT'));
        expect(
            rows.some(
                (row) => row.payload.agreementId === input.agreementId && row.status === 'failed'
            )
        ).toBe(true);
    });
});
