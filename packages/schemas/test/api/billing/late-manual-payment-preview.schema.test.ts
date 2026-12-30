import { describe, expect, it } from 'vitest';
import { LateManualPaymentPreviewResponseSchema } from '../../../src/api/billing/manual-payment.schema';

const base = {
    subscriptionId: '11111111-1111-4111-8111-111111111111',
    manualPaymentId: '22222222-2222-4222-8222-222222222222',
    periodStart: '2026-08-03T12:00:00.000Z',
    reimputedPeriodStart: null,
    nextChargeAt: '2026-09-03T12:00:00.000Z',
    vertical: 'accommodation'
};

describe('HOS-1640 LateManualPaymentPreviewResponseSchema', () => {
    it('accepts an S7 confirmation with listings and the three effects', () => {
        // Arrange
        const value = {
            ...base,
            effect: 'S7',
            periodCase: 'WITHIN_PERIOD',
            nextChargeOverdue: false,
            presence: {
                kind: 'LISTINGS',
                vertical: 'accommodation',
                limit: 2,
                listings: [
                    {
                        id: '33333333-3333-4333-8333-333333333333',
                        name: 'Casa',
                        publicationStatus: 'ARCHIVED',
                        outcome: 'ARCHIVED_DRAFT'
                    }
                ]
            },
            s7Effects: {
                complements: { resumed: [], skipped: [] },
                touristVip: { cancels: false, subscriptionIds: [] },
                scheduledChange: { effectiveAt: '2026-09-01T00:00:00.000Z' }
            }
        };

        // Act
        const result = LateManualPaymentPreviewResponseSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts an S19 confirmation with no presence and no effects', () => {
        // Arrange
        const value = {
            ...base,
            effect: 'S19',
            periodCase: 'ORIGINAL_PERIOD',
            nextChargeOverdue: true,
            presence: null,
            s7Effects: null
        };

        // Act
        const result = LateManualPaymentPreviewResponseSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects an unknown period case', () => {
        // Arrange
        const value = {
            ...base,
            effect: 'S7',
            periodCase: 'SOMETHING_ELSE',
            nextChargeOverdue: false,
            presence: null,
            s7Effects: null
        };

        // Act
        const result = LateManualPaymentPreviewResponseSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('HOS-3412 LateManualPaymentPreviewResponseSchema for an agreement', () => {
    const agreement = {
        subscriptionId: base.subscriptionId,
        manualPaymentId: base.manualPaymentId,
        periodStart: '2027-04-01T03:13:00.000Z',
        reimputedPeriodStart: '2027-04-12T15:00:00.000Z',
        nextChargeAt: '2027-05-01T03:00:00.000Z',
        effect: 'S7',
        periodCase: 'REIMPUTED',
        nextChargeOverdue: false,
        lines: [
            {
                vertical: 'tourist',
                planName: 'Tourist',
                returns: { kind: 'NONE', vertical: 'tourist' }
            }
        ]
    };

    it('accepts one entry per line', () => {
        expect(LateManualPaymentPreviewResponseSchema.parse(agreement)).toEqual(agreement);
    });

    it.each([
        ['a vertical', { vertical: 'venue' }],
        ['a presence', { presence: null }],
        ['the S7 effects', { s7Effects: null }],
        ['an unknown key', { extra: true }]
    ])('rejects an agreement confirmation that also carries %s', (_name, extra) => {
        const result = LateManualPaymentPreviewResponseSchema.safeParse({ ...agreement, ...extra });

        expect(result.success).toBe(false);
    });

    it('rejects an unknown key inside a line', () => {
        const [line] = agreement.lines;

        const result = LateManualPaymentPreviewResponseSchema.safeParse({
            ...agreement,
            lines: [{ ...line, price: 1 }]
        });

        expect(result.success).toBe(false);
    });

    it('rejects a confirmation of a subscription of its own that carries lines', () => {
        const result = LateManualPaymentPreviewResponseSchema.safeParse({
            ...base,
            effect: 'S19',
            periodCase: 'ORIGINAL_PERIOD',
            nextChargeOverdue: true,
            presence: null,
            s7Effects: null,
            lines: []
        });

        expect(result.success).toBe(false);
    });
});
