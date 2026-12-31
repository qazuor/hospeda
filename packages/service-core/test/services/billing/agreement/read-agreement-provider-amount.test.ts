/** HOS-3381 (AC:B1:4): an agreement act never decides on a provider read taken before it. */
import { FakePaymentProvider } from '@repo/payments/fake';
import { describe, expect, it } from 'vitest';
import { readAgreementProviderAmount } from '../../../../src/services/billing/agreement/read-agreement-provider-amount.js';

const ACT_STARTED_AT = new Date('2026-09-01T12:00:00.000Z');
const PAYER = 'payer-1';

/** The amount read by an act starting at `ACT_STARTED_AT`, from a read stamped at `readAt`. */
async function readStampedAt(readAt: Date) {
    const provider = new FakePaymentProvider({
        clock: { now: () => readAt },
        honestAbout: [{ lie: 'M1', why: 'the fixture needs the authorization creation to land' }]
    });
    const { authorizationId } = await provider.authorize({
        reference: PAYER,
        reason: 'Agreement',
        amount: { amountMinor: 1500, currency: 'ARS' },
        cadence: { everyMonths: 1 },
        returnUrl: 'https://example.test/return'
    });
    return readAgreementProviderAmount(
        { authorizationId, payerSubscriptionId: PAYER },
        { provider, clock: { now: () => ACT_STARTED_AT } }
    );
}

describe('readAgreementProviderAmount freshness', () => {
    it('returns the amount of a read taken when the act started', async () => {
        await expect(readStampedAt(ACT_STARTED_AT)).resolves.toMatchObject({ amountMinor: 1500 });
    });

    it('returns null for a read taken before the act started', async () => {
        await expect(readStampedAt(new Date(ACT_STARTED_AT.getTime() - 1))).resolves.toBeNull();
    });
});
