import { describe, expect, it } from 'vitest';
import { resolveCourtesyPlanChangeFrom } from '../../../../src/services/billing/subscription/temporary-courtesy-window';

const END = new Date('2027-03-09T12:00:00.000Z');
const card = { vertical: 'accommodation', paymentMethod: 'CARD', expectedEndAt: END };

describe('resolveCourtesyPlanChangeFrom (HOS-4115)', () => {
    it.each([
        'accommodation',
        'venue',
        'experience',
        'tourist'
    ])('gives a card payer in %s the next charge, a day after the gift ends', (vertical) => {
        expect(resolveCourtesyPlanChangeFrom({ ...card, vertical })).toEqual(
            new Date('2027-03-10T12:00:00.000Z')
        );
    });

    it.each([
        ['a partner', { vertical: 'partner' }],
        ['a manual payer', { paymentMethod: 'MANUAL' }],
        ['an unknown payment method', { paymentMethod: null }],
        ['an unknown end', { expectedEndAt: null }]
    ])('gives no date to %s', (_case, overrides) => {
        expect(resolveCourtesyPlanChangeFrom({ ...card, ...overrides })).toBeNull();
    });
});
