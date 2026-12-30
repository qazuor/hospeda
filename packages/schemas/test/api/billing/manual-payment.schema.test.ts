import { describe, expect, it } from 'vitest';
import { ManualPaymentRegistrationPreviewResponseSchema } from '../../../src/api/billing/manual-payment.schema';

/** The confirmation of a subscription of its own, as it has always answered. */
const own = {
    subscriptionId: '11111111-1111-4111-8111-111111111111',
    manualPaymentId: '22222222-2222-4222-8222-222222222222',
    periodStart: '2027-03-06T18:30:00.000Z',
    effect: 'S29',
    nextChargeAt: '2027-04-06T18:30:00.000Z'
};
const agreement = {
    periodEnd: '2027-04-01T03:00:00.000Z',
    lines: [{ vertical: 'venue', planName: 'Venue' }]
};

describe('ManualPaymentRegistrationPreviewResponseSchema', () => {
    it('keeps accepting a confirmation of a subscription of its own, unchanged', () => {
        expect(ManualPaymentRegistrationPreviewResponseSchema.parse(own)).toEqual(own);
    });

    it('accepts an agreement, on its first installment and on a later one', () => {
        for (const value of [
            { ...own, agreement },
            { ...own, agreement: { ...agreement, lines: [] } }
        ])
            expect(ManualPaymentRegistrationPreviewResponseSchema.parse(value)).toEqual(value);
    });

    it.each([
        ['an unknown key', { ...own, extra: true }],
        ['an unknown key in the agreement', { ...own, agreement: { ...agreement, total: 1 } }],
        [
            'an unknown key in a line',
            { ...own, agreement: { ...agreement, lines: [{ ...agreement.lines[0], price: 1 }] } }
        ]
    ])('rejects %s', (_name, value) => {
        expect(ManualPaymentRegistrationPreviewResponseSchema.safeParse(value).success).toBe(false);
    });
});
