/**
 * HOS-3460 (AC-3.20): the activated agreement read as the customer's plan, one title per vertical,
 * in every payer state that still is a plan; an offer is not one.
 */
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readOwnAgreementTitles } from '../../../src/services/billing/agreement/read-own-agreement-titles.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { endableAgreement } from './support/agreement-cancel-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

describe('HOS-3460 readOwnAgreementTitles', () => {
    it.each([
        'ACTIVE',
        'GRACE_PERIOD',
        'SUSPENDED',
        'CANCEL_SCHEDULED'
    ] as const)('answers each line of a %s agreement with its private plan', async (state) => {
        const { f } = await endableAgreement({ state });

        const { titles } = await readOwnAgreementTitles({ userId: f.userId });

        const lines = await getServiceTestDb()
            .select()
            .from(db.agreementVersionLines)
            .innerJoin(
                db.agreementVersions,
                db.eq(db.agreementVersions.id, db.agreementVersionLines.agreementVersionId)
            )
            .where(db.eq(db.agreementVersions.agreementId, f.agreementId));
        expect(titles.map(({ vertical }) => vertical).sort()).toEqual(
            lines.map((row) => row.agreement_version_line.vertical).sort()
        );
        for (const title of titles) {
            expect(title).toMatchObject({ agreementId: f.agreementId, status: state });
            expect(title.planName).toBeTruthy();
            expect(title.planSlug).toBeTruthy();
            expect(Object.keys(title).sort()).toEqual([
                'agreementId',
                'graceEndsAt',
                'nextChargeAt',
                'planName',
                'planSlug',
                'planVersionId',
                'serviceEndsAt',
                'status',
                'vertical'
            ]);
        }
    });

    it.each([
        ['CARD', true],
        ['MANUAL', false]
    ] as const)('dates the next automatic charge of a %s payer: %s', async (paymentMethod, dated) => {
        const f = await seedAgreement({
            tx: getServiceTestDb(),
            lines: [{ vertical: V.VENUE }],
            state: 'ACTIVE',
            paymentMethod
        });
        const at = new Date('2026-12-01T00:00:00.000Z');
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ nextChargeAt: at })
            .where(
                db.and(
                    db.eq(db.subscriptions.userId, f.userId),
                    db.eq(db.subscriptions.class, 'ACUERDO')
                )
            );

        const { titles } = await readOwnAgreementTitles({ userId: f.userId });

        expect(titles[0]?.nextChargeAt).toEqual(dated ? at : null);
    });

    it('answers nothing for an offer whose payer is still pending', async () => {
        const f = await seedAgreement({
            tx: getServiceTestDb(),
            lines: [{ vertical: V.VENUE }],
            state: 'PENDING',
            paymentMethod: 'MANUAL'
        });

        expect(await readOwnAgreementTitles({ userId: f.userId })).toEqual({ titles: [] });
    });

    it('answers nothing for an offer that was not activated', async () => {
        const { userId, actor } = await people();
        await offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }));

        expect(await readOwnAgreementTitles({ userId })).toEqual({ titles: [] });
    });
});
