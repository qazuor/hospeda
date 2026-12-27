import {
    addons,
    addonVersions,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    and,
    eq,
    privatePlanComplements,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readAgreementNoticeSubject } from '../../../src/services/billing/agreement/agreement-notice-subject.ts';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);

describe('HOS-3550 readAgreementNoticeSubject', () => {
    it('reads one subject for five lines, ordered, with items and complements', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                lines: [
                    { vertical: 'venue' },
                    { vertical: 'partner' },
                    { vertical: 'accommodation' },
                    { vertical: 'tourist' },
                    { vertical: 'experience' }
                ]
            });
            await tx.insert(agreementVersionItems).values([
                { agreementVersionId: f.versionId, position: 3, text: 'Third benefit' },
                { agreementVersionId: f.versionId, position: 2, text: 'Second <b>benefit</b>' }
            ]);
            const [line] = await tx
                .select()
                .from(agreementVersionLines)
                .where(
                    and(
                        eq(agreementVersionLines.agreementVersionId, f.versionId),
                        eq(agreementVersionLines.vertical, 'venue')
                    )
                );
            if (!line) throw new Error('Missing venue line');
            for (const [slug, quantity] of [
                ['b-photos', 2],
                ['a-boost', 1]
            ] as const) {
                const addonId = crypto.randomUUID();
                const addonVersionId = crypto.randomUUID();
                await tx.insert(addons).values({ id: addonId, slug, name: `Name ${slug}` });
                await tx.insert(addonVersions).values({
                    id: addonVersionId,
                    addonId,
                    validity: 'WHILE_SUBSCRIPTION_ALIVE',
                    scopeType: 'VERTICAL_SUBSCRIPTION'
                });
                await tx
                    .insert(privatePlanComplements)
                    .values({ planVersionId: line.planVersionId, addonVersionId, quantity });
            }

            const read = await readAgreementNoticeSubject({ tx, payerSubscriptionId: f.payerId });

            expect(read?.recipient).toEqual({
                userId: f.userId,
                email: `${f.userId}@example.test`
            });
            expect(read?.locale).toBe('es');
            expect(read?.subject.accountUnclaimed).toBe(false);
            expect(read?.subject.agreement.tradeName).toBe('Integration agreement');
            expect(read?.subject.agreement.lines.map((item) => item.vertical)).toEqual([
                'accommodation',
                'experience',
                'partner',
                'tourist',
                'venue'
            ]);
            expect(read?.subject.agreement.lines[4]).toEqual({
                vertical: 'venue',
                planName: 'Private plan',
                complements: [
                    { slug: 'a-boost', name: 'Name a-boost', quantity: 1 },
                    { slug: 'b-photos', name: 'Name b-photos', quantity: 2 }
                ]
            });
            expect(read?.subject.agreement.lines[0]?.complements).toEqual([]);
            expect(read?.subject.agreement.items).toEqual([
                'Integration benefit',
                'Second <b>benefit</b>',
                'Third benefit'
            ]);
        });
    });

    it('uses the account email and language, never the declared payer email', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            await tx
                .update(subscriptions)
                .set({ declaredPayerEmail: 'someone-else@example.test' })
                .where(eq(subscriptions.id, f.payerId));
            await tx
                .update(users)
                .set({ settings: { languageWeb: 'pt', language: 'en' } as never })
                .where(eq(users.id, f.userId));

            const read = await readAgreementNoticeSubject({ tx, payerSubscriptionId: f.payerId });

            expect(read?.recipient.email).toBe(`${f.userId}@example.test`);
            expect(read?.locale).toBe('pt');
        });
    });

    it('writes to the customer of that agreement, and to nobody without an email', async () => {
        await withServiceTestTransaction(async (tx) => {
            const first = await seedAgreement({ tx });
            const second = await seedAgreement({ tx });
            const read = (payerSubscriptionId: string) =>
                readAgreementNoticeSubject({ tx, payerSubscriptionId });

            expect((await read(first.payerId))?.recipient.userId).toBe(first.userId);
            expect((await read(second.payerId))?.recipient.userId).toBe(second.userId);

            await tx.update(users).set({ email: '' }).where(eq(users.id, first.userId));
            expect(await read(first.payerId)).toBeNull();
        });
    });

    it('flags an unclaimed account and falls back to es on an unsupported language', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING' });
            await tx
                .update(users)
                .set({ provisionedAt: new Date(), settings: { language: 'fr' } as never })
                .where(eq(users.id, f.userId));

            const unclaimed = await readAgreementNoticeSubject({
                tx,
                payerSubscriptionId: f.payerId
            });
            await tx.update(users).set({ claimedAt: new Date() }).where(eq(users.id, f.userId));
            const claimed = await readAgreementNoticeSubject({
                tx,
                payerSubscriptionId: f.payerId
            });

            expect(unclaimed?.locale).toBe('es');
            expect(unclaimed?.subject.accountUnclaimed).toBe(true);
            expect(claimed?.subject.accountUnclaimed).toBe(false);
        });
    });

    it('reads a closed agreement and refuses a child', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'CANCELLED' });
            const [version] = await tx
                .select()
                .from(agreementVersions)
                .where(eq(agreementVersions.id, f.versionId));
            expect(version?.status).toBe('ENDED');

            expect(
                await readAgreementNoticeSubject({ tx, payerSubscriptionId: f.payerId })
            ).not.toBeNull();
            expect(
                await readAgreementNoticeSubject({
                    tx,
                    payerSubscriptionId: f.childIds[0] ?? ''
                })
            ).toBeNull();
        });
    });
});
