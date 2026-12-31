import { agreementResponseStates, emailOutbox, eq, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { recordAgreementInterest } from '../../../src/services/billing/agreement/record-agreement-interest.service';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterAll(closeServiceTestPool);
describe('agreement interest', () => {
    it('records interest once with one staff notice and leaves every subscription byte unchanged', async () => {
        const db = getServiceTestDb();
        const f = await db.transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        const input = {
            agreementId: f.agreementId,
            actor: { userId: f.userId, impersonated: false },
            request: { versionId: f.versionId, requestId: crypto.randomUUID() }
        };
        const ports = {
            now: () => agreementFixtureNow,
            recipients: async () => [
                {
                    userId: f.userId,
                    email: `${f.userId}@example.test`,
                    locale: 'pt' as const
                }
            ]
        };
        const before = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, f.userId));
        expect(
            await Promise.all([
                recordAgreementInterest(input, ports),
                recordAgreementInterest(input, ports)
            ])
        ).toEqual([{ recorded: true }, { recorded: true }]);
        const [state] = await db
            .select()
            .from(agreementResponseStates)
            .where(eq(agreementResponseStates.agreementVersionId, f.versionId));
        expect(state?.interestedAt).toEqual(agreementFixtureNow);
        expect(state?.interestActorId).toBe(f.userId);
        // A later press writes nothing: the first instant is the one that stays.
        await recordAgreementInterest(input, {
            ...ports,
            now: () => new Date(agreementFixtureNow.getTime() + 60_000)
        });
        const [later] = await db
            .select()
            .from(agreementResponseStates)
            .where(eq(agreementResponseStates.agreementVersionId, f.versionId));
        expect(later?.interestedAt).toEqual(agreementFixtureNow);
        expect(
            await db.select().from(subscriptions).where(eq(subscriptions.userId, f.userId))
        ).toEqual(before);
        const mails = await db
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, f.userId));
        expect(mails).toHaveLength(1);
        expect(mails[0]?.template).toBe('billing.agreement-interest-recorded');
        await expect(
            recordAgreementInterest(
                { ...input, actor: { ...input.actor, impersonated: true } },
                ports
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            recordAgreementInterest(
                { ...input, actor: { userId: crypto.randomUUID(), impersonated: false } },
                ports
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(
            recordAgreementInterest(
                { ...input, request: { ...input.request, versionId: crypto.randomUUID() } },
                ports
            )
        ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    });

    it.each([
        'CARD',
        'MANUAL'
    ] as const)('refuses a withdrawn %s version without recording or notifying', async (paymentMethod) => {
        const db = getServiceTestDb();
        // Withdrawn agreement and version, both real rows of this customer.
        const f = await db.transaction((tx) =>
            seedAgreement({ tx, state: 'ABANDONED', paymentMethod })
        );
        const recipients = async () => [
            { userId: f.userId, email: `${f.userId}@example.test`, locale: 'es' as const }
        ];
        await expect(
            recordAgreementInterest(
                {
                    agreementId: f.agreementId,
                    actor: { userId: f.userId, impersonated: false },
                    request: { versionId: f.versionId, requestId: crypto.randomUUID() }
                },
                { now: () => agreementFixtureNow, recipients }
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
        expect(
            await db
                .select()
                .from(agreementResponseStates)
                .where(eq(agreementResponseStates.agreementVersionId, f.versionId))
        ).toEqual([]);
        expect(
            await db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId))
        ).toEqual([]);
    });
});
