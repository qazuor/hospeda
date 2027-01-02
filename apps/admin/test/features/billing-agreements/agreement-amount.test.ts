import { AGREEMENT_DEFAULTS, PROVIDER_AMOUNT_FLOOR_MINOR } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    parseAgreementAmount,
    validateAgreementCharge
} from '@/features/billing-agreements/lib/agreement-amount';

describe('integer pesos', () => {
    it.each([
        '',
        '0',
        '-1',
        '1.50',
        '1,50',
        '1e3',
        'Infinity',
        '21474837'
    ])('rejects %s', (text) => {
        expect(parseAgreementAmount({ text })).toBeNull();
    });
    it('converts integer pesos to centavos', () => {
        expect(parseAgreementAmount({ text: ' 123 ' })).toBe(12300);
        expect(parseAgreementAmount({ text: '21474836' })).toBe(2147483600);
    });
    it('applies provider limits only to card', () => {
        const input = {
            amount: '1',
            cycle: 'monthly' as const,
            grace: '10',
            defaults: AGREEMENT_DEFAULTS,
            previousNotEnded: false
        };
        expect(validateAgreementCharge({ ...input, paymentMethod: 'CARD' }).valid).toBe(false);
        expect(validateAgreementCharge({ ...input, paymentMethod: 'MANUAL' }).valid).toBe(true);
        expect(
            validateAgreementCharge({
                ...input,
                paymentMethod: 'CARD',
                amount: String(PROVIDER_AMOUNT_FLOOR_MINOR / 100)
            }).valid
        ).toBe(true);
    });
});

describe('unchosen cycle', () => {
    it('is not a valid charge yet', () => {
        const input = {
            paymentMethod: 'CARD' as const,
            amount: '1000',
            grace: '5',
            defaults: AGREEMENT_DEFAULTS,
            previousNotEnded: false
        };
        expect(validateAgreementCharge({ ...input, cycle: 'monthly' }).valid).toBe(true);
        expect(validateAgreementCharge({ ...input, cycle: '' }).valid).toBe(false);
    });
});
