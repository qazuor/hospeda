import type { AgreementVersionTerms } from '@repo/schemas';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    assertAgreementDecreaseValid,
    classifyAgreementVersionChange
} from '../../../../src/services/billing/agreement/classify-agreement-version-change.ts';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

const terms = (overrides: Partial<AgreementVersionTerms> = {}): AgreementVersionTerms => ({
    paymentMethod: 'CARD',
    cycle: 'monthly',
    amountMinor: 10_000,
    graceDays: 5,
    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: ID }],
    items: ['item-a', 'item-b'],
    ...overrides
});

describe('classifyAgreementVersionChange (HOS-3378)', () => {
    it('a lower amount with everything else equal is DECREASE', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ amountMinor: 9_000 })
            })
        ).toBe('DECREASE');
    });

    it('an equal amount with everything else equal is NO_CHANGE', () => {
        expect(classifyAgreementVersionChange({ current: terms(), next: terms() })).toBe(
            'NO_CHANGE'
        );
    });

    it('a higher amount is NEW_AGREEMENT', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ amountMinor: 11_000 })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('AC-12.42: another payment method is NEW_AGREEMENT', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ paymentMethod: 'MANUAL', graceDays: null, amountMinor: 9_000 })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('another cycle is NEW_AGREEMENT', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ cycle: 'annual', amountMinor: 9_000 })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('another line set is NEW_AGREEMENT', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({
                    lines: [{ vertical: VerticalEnum.VENUE, planVersionId: OTHER_ID }],
                    amountMinor: 9_000
                })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('AC-8.10/AC-14.13: lines in another order are still the same set', () => {
        const a = terms({
            lines: [
                { vertical: VerticalEnum.VENUE, planVersionId: ID },
                { vertical: VerticalEnum.TOURIST, planVersionId: OTHER_ID }
            ]
        });
        const b = terms({
            lines: [
                { vertical: VerticalEnum.TOURIST, planVersionId: OTHER_ID },
                { vertical: VerticalEnum.VENUE, planVersionId: ID }
            ],
            amountMinor: 9_000
        });
        expect(classifyAgreementVersionChange({ current: a, next: b })).toBe('DECREASE');
    });

    it('items in another order are a different sequence', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ items: ['item-b', 'item-a'], amountMinor: 9_000 })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('AC-8.10: a grace-only change is NO_CHANGE', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ graceDays: 20 })
            })
        ).toBe('NO_CHANGE');
    });

    it('a lower amount with a different grace is still DECREASE', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ amountMinor: 9_000, graceDays: 20 })
            })
        ).toBe('DECREASE');
    });

    it('AC-8.3: dropping one line is NEW_AGREEMENT even with a lower amount', () => {
        const current = terms({
            lines: [
                { vertical: VerticalEnum.VENUE, planVersionId: ID },
                { vertical: VerticalEnum.TOURIST, planVersionId: OTHER_ID }
            ]
        });
        expect(
            classifyAgreementVersionChange({
                current,
                next: terms({ amountMinor: 9_000 })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('AC-8.3: adding one free item is NEW_AGREEMENT even with a lower amount', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ amountMinor: 9_000, items: ['item-a', 'item-b', 'item-c'] })
            })
        ).toBe('NEW_AGREEMENT');
    });

    it('AC-8.3: one centavo higher is NEW_AGREEMENT', () => {
        expect(
            classifyAgreementVersionChange({
                current: terms(),
                next: terms({ amountMinor: 10_001 })
            })
        ).toBe('NEW_AGREEMENT');
    });
});

describe('assertAgreementDecreaseValid (HOS-3378)', () => {
    it('AC-8.16: a CARD decrease inside the floor and cap with grace below the cycle passes', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ amountMinor: 1_500, graceDays: 27 }),
                maxChargeMinor: 200_000_000
            })
        ).not.toThrow();
    });

    it('AC-8.16: a CARD decrease below the floor is refused', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ amountMinor: 1_499, graceDays: 5 }),
                maxChargeMinor: 200_000_000
            })
        ).toThrowError(
            expect.objectContaining({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            })
        );
    });

    it('AC-8.16: a CARD decrease above the cap is refused', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ amountMinor: 90_001, graceDays: 5 }),
                maxChargeMinor: 90_000
            })
        ).toThrowError(
            expect.objectContaining({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            })
        );
    });

    it('AC-8.16: a CARD decrease with grace at the cycle is refused', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ amountMinor: 5_000, graceDays: 28 }),
                maxChargeMinor: 200_000_000
            })
        ).toThrowError(
            expect.objectContaining({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'
            })
        );
    });

    it('AC-8.16: a CARD decrease exactly at the cap passes', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ amountMinor: 90_000, graceDays: 5 }),
                maxChargeMinor: 90_000
            })
        ).not.toThrow();
    });

    it('AC-8.16: an annual decrease accepts grace 364 and refuses 365', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ cycle: 'annual', amountMinor: 5_000, graceDays: 364 }),
                maxChargeMinor: 200_000_000
            })
        ).not.toThrow();
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ cycle: 'annual', amountMinor: 5_000, graceDays: 365 }),
                maxChargeMinor: 200_000_000
            })
        ).toThrowError(
            expect.objectContaining({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_GRACE_NOT_BELOW_CYCLE'
            })
        );
    });

    it('AC-8.16: a MANUAL decrease above zero passes without a cap or grace check', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    amountMinor: 5_000_000
                }),
                maxChargeMinor: 90_000
            })
        ).not.toThrow();
    });

    it('AC-8.16: a MANUAL decrease of zero is refused', () => {
        expect(() =>
            assertAgreementDecreaseValid({
                next: terms({ paymentMethod: 'MANUAL', graceDays: null, amountMinor: 0 }),
                maxChargeMinor: 90_000
            })
        ).toThrowError(
            expect.objectContaining({
                code: 'VALIDATION_ERROR',
                reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            })
        );
    });
});
