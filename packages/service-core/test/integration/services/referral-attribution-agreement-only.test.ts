import { eq, referralCodes, subscriptionPauses, subscriptions } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { attributeReferral } from '../../../src/services/billing/referral/referral-attribution.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { courtesyNow, seedCourtesyPrincipal } from './support/courtesy-fixtures.js';
import { insertUser, setReferralProgram } from './support/referral-fixtures.js';
import { insertReferee, retireOpenReferrals } from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await retireOpenReferrals();
});
afterAll(closeServiceTestPool);

/** A referrer with a stored code; the code is unique per test (unique index). */
async function referrerWithCode() {
    const userId = await insertUser('agreement-referrer');
    const code = crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
    await db.insert(referralCodes).values({ userId, code });
    return { userId, code };
}

describe('HOS-3434 agreement-only referrer attribution through the production wiring (AC-13.10)', () => {
    it('a live agreement makes the shared code attribute nobody', async () => {
        const { userId, code } = await referrerWithCode();
        await seedAgreement({
            tx: db,
            userId,
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const refereeUserId = await insertReferee();

        const result = await attributeReferral({ refereeUserId, code });

        expect(result).toEqual({ outcome: 'UNKNOWN_CODE' });
    });

    it('a terminated agreement no longer blocks the code', async () => {
        const { userId, code } = await referrerWithCode();
        await seedAgreement({
            tx: db,
            userId,
            lines: [{ vertical: 'venue' }],
            state: 'CANCELLED',
            paymentMethod: 'CARD'
        });
        const refereeUserId = await insertReferee();

        const result = await attributeReferral({ refereeUserId, code });

        expect(result.outcome).toBe('ATTRIBUTED');
        expect(result.referralId).toBeDefined();
    });

    it('an agreement plus a courtesy-paused ordinary subscription still attributes', async () => {
        const { userId, code } = await referrerWithCode();
        await seedAgreement({
            tx: db,
            userId,
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const principal = await seedCourtesyPrincipal({ userId, vertical: 'accommodation' });
        await db
            .update(subscriptions)
            .set({ status: 'PAUSED' })
            .where(eq(subscriptions.id, principal.subscriptionId));
        await db.insert(subscriptionPauses).values({
            subscriptionId: principal.subscriptionId,
            reason: 'COURTESY',
            requestedMonths: 1,
            startsAt: courtesyNow,
            expectedEndAt: new Date('2026-11-14T12:00:00.000Z')
        });
        const refereeUserId = await insertReferee();

        const result = await attributeReferral({ refereeUserId, code });

        expect(result.outcome).toBe('ATTRIBUTED');
        expect(result.referralId).toBeDefined();
    });
});
