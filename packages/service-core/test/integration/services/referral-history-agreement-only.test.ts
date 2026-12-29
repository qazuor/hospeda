import { eq, referralCodes } from '@repo/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getMyReferrals } from '../../../src/services/billing/referral/my-referrals.service.js';
import { countReferralUpdates } from '../../../src/services/billing/referral/referral-updates.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { courtesyNow, seedCourtesyPrincipal } from './support/courtesy-fixtures.js';
import { insertUser, setReferralProgram } from './support/referral-fixtures.js';
import {
    qualifiedReferral,
    retireOpenReferrals,
    rewardHistory,
    runningTrial
} from './support/referral-reward-fixtures.js';

const db = getServiceTestDb();
const SITE = 'https://hospeda.com.ar';

beforeEach(async () => {
    await setReferralProgram({ holdDays: 30 });
    await retireOpenReferrals();
});
afterAll(closeServiceTestPool);

/** A referrer with an agreement in `state`, one qualified referral and one banked month. */
async function agreementReferrer(state: 'ACTIVE' | 'CANCELLED' = 'ACTIVE') {
    const userId = await insertUser('agreement-history');
    await seedAgreement({
        tx: db,
        userId,
        lines: [{ vertical: 'venue' }],
        state,
        paymentMethod: 'CARD'
    });
    const referralId = await qualifiedReferral(userId);
    await rewardHistory(userId, [{ status: 'PENDING_APPLICATION', createdAt: courtesyNow }]);
    return { userId, referralId };
}

const read = (userId: string) => getMyReferrals({ userId, siteUrl: SITE, now: courtesyNow });

const codesOf = (userId: string) =>
    db.select().from(referralCodes).where(eq(referralCodes.userId, userId));

describe('HOS-3437 agreement-only referrer view through the production wiring (AC-13.9, AC-13.12)', () => {
    it('shows the history and stores no code while the agreement is the only title', async () => {
        const { userId, referralId } = await agreementReferrer();

        const result = await read(userId);

        expect(result).toMatchObject({
            eligible: false,
            enabled: true,
            reason: 'AGREEMENT_ONLY',
            summary: { monthsApplied: 0, monthsBanked: 1 }
        });
        if (!('reason' in result)) throw new Error('history expected');
        expect(result.referrals).toHaveLength(2);
        expect(result.referrals.map((referral) => referral.id)).toContain(referralId);
        expect(result).not.toHaveProperty('code');
        expect(result).not.toHaveProperty('link');
        expect(await codesOf(userId)).toHaveLength(0);
        expect(await countReferralUpdates({ userId, now: courtesyNow })).toEqual({ count: 2 });
    });

    it.each([
        {
            label: 'an ordinary subscription in another vertical',
            addTitle: async (userId: string) => {
                await seedCourtesyPrincipal({ userId, vertical: 'accommodation' });
            }
        },
        {
            label: 'a running trial',
            addTitle: async (userId: string) => {
                await runningTrial(userId, new Date(courtesyNow.getTime() + 86_400_000));
            }
        }
    ])('shows the ordinary view, with a code, next to $label', async ({ addTitle }) => {
        const { userId } = await agreementReferrer();
        await addTitle(userId);

        const result = await read(userId);

        const [stored] = await codesOf(userId);
        expect(stored).toBeDefined();
        expect(result).toMatchObject({
            eligible: true,
            code: stored?.code,
            link: `${SITE}/r/${stored?.code}/`
        });
        expect(result).not.toHaveProperty('reason');
    });

    it('answers the plain ineligible view once the agreement ended', async () => {
        const { userId } = await agreementReferrer('CANCELLED');

        expect(await read(userId)).toEqual({ eligible: false, enabled: true });
        expect(await codesOf(userId)).toHaveLength(0);
    });
});
