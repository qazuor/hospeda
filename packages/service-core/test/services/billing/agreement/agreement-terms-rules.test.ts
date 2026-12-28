import type { AgreementVersionTerms, VerticalValue } from '@repo/schemas';
import { AGREEMENT_CYCLE_MIN_DAYS, PROVIDER_AMOUNT_FLOOR_MINOR, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    AGREEMENT_MINOR_COLUMN_MAX,
    type AgreementLineResolution,
    checkAgreementTerms
} from '../../../../src/services/billing/agreement/agreement-terms-rules.ts';

const ID = '11111111-1111-4111-8111-111111111111';
const CAP = 1_000_000;

const line = (vertical: VerticalValue, overrides: Partial<AgreementLineResolution> = {}) => ({
    vertical,
    planVersionId: ID,
    isPrivate: true,
    isCurrent: true,
    inheritsTouristVip: false,
    ...overrides
});

const terms = (overrides: Partial<AgreementVersionTerms> = {}): AgreementVersionTerms => ({
    paymentMethod: 'CARD',
    cycle: 'monthly',
    amountMinor: 10_000,
    graceDays: 5,
    lines: [{ vertical: VerticalEnum.ACCOMMODATION, planVersionId: ID }],
    items: [],
    ...overrides
});

const check = (input: {
    terms?: Partial<AgreementVersionTerms>;
    lines?: readonly AgreementLineResolution[];
    maxChargeMinor?: number;
    outsideVipPrincipal?: { subscriptionId: string } | null;
    at?: 'OFFER' | 'AUTHORIZE';
}) => {
    const t = terms(input.terms);
    const resolvedLines = input.lines ?? t.lines.map((l) => line(l.vertical as VerticalValue));
    return checkAgreementTerms({
        terms: t,
        lines: resolvedLines,
        maxChargeMinor: input.maxChargeMinor ?? CAP,
        outsideVipPrincipal: input.outsideVipPrincipal ?? null,
        at: input.at ?? 'OFFER'
    });
};

describe('checkAgreementTerms (HOS-3341)', () => {
    it('returns nothing for a valid single-line CARD offer', () => {
        expect(check({})).toEqual([]);
    });

    it('AC-1.3: refuses a CARD amount below the provider floor and above the cap', () => {
        const low = check({ terms: { amountMinor: PROVIDER_AMOUNT_FLOOR_MINOR - 1 } });
        expect(low.map((p) => p.code)).toEqual(['AGREEMENT_AMOUNT_OUT_OF_RANGE']);
        expect(low[0]?.params).toEqual({
            floorMinor: PROVIDER_AMOUNT_FLOOR_MINOR,
            capMinor: CAP
        });
        const high = check({ terms: { amountMinor: CAP + 1 } });
        expect(high.map((p) => p.code)).toEqual(['AGREEMENT_AMOUNT_OUT_OF_RANGE']);
    });

    it('AC-1.3: accepts a CARD amount at the floor and at the cap', () => {
        expect(check({ terms: { amountMinor: PROVIDER_AMOUNT_FLOOR_MINOR } })).toEqual([]);
        expect(check({ terms: { amountMinor: CAP } })).toEqual([]);
    });

    it('AC-12.8: a MANUAL amount above the cap succeeds; zero is refused without params', () => {
        const above = check({
            terms: { paymentMethod: 'MANUAL', graceDays: null, amountMinor: CAP + 1 }
        });
        expect(above).toEqual([]);
        const zero = check({
            terms: { paymentMethod: 'MANUAL', graceDays: null, amountMinor: 0 }
        });
        expect(zero).toEqual([{ code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE', vertical: null }]);
    });

    it('AC-1.8: refuses grace at or beyond the shortest cycle, both cycles', () => {
        expect(check({ terms: { graceDays: AGREEMENT_CYCLE_MIN_DAYS.monthly - 1 } })).toEqual([]);
        const monthly = check({ terms: { graceDays: AGREEMENT_CYCLE_MIN_DAYS.monthly } });
        expect(monthly.map((p) => p.code)).toEqual(['AGREEMENT_GRACE_NOT_BELOW_CYCLE']);
        expect(monthly[0]?.params).toEqual({ cycleDays: AGREEMENT_CYCLE_MIN_DAYS.monthly });

        const annual = check({
            terms: { cycle: 'annual', graceDays: AGREEMENT_CYCLE_MIN_DAYS.annual }
        });
        expect(annual.map((p) => p.code)).toEqual(['AGREEMENT_GRACE_NOT_BELOW_CYCLE']);
        expect(annual[0]?.params).toEqual({ cycleDays: AGREEMENT_CYCLE_MIN_DAYS.annual });
        expect(
            check({ terms: { cycle: 'annual', graceDays: AGREEMENT_CYCLE_MIN_DAYS.annual - 1 } })
        ).toEqual([]);
    });

    it('AC-1.8: MANUAL never checks grace (the schema keeps it null)', () => {
        expect(check({ terms: { paymentMethod: 'MANUAL', graceDays: null } })).toEqual([]);
    });

    it('refuses an empty lines set with AGREEMENT_NO_LINES and nothing else', () => {
        const result = check({ terms: { lines: [] }, lines: [] });
        expect(result).toEqual([{ code: 'AGREEMENT_NO_LINES', vertical: null }]);
    });

    it('an empty lines set still reports the amount and grace rules, NO_LINES first', () => {
        const result = check({ terms: { lines: [], amountMinor: 0, graceDays: 28 }, lines: [] });
        expect(result.map((p) => p.code)).toEqual([
            'AGREEMENT_NO_LINES',
            'AGREEMENT_AMOUNT_OUT_OF_RANGE',
            'AGREEMENT_GRACE_NOT_BELOW_CYCLE'
        ]);
    });

    it('AGREEMENT_LINE_NOT_PRIVATE when a version is missing or of another vertical', () => {
        const result = check({ lines: [line('accommodation', { isPrivate: false })] });
        expect(result).toEqual([{ code: 'AGREEMENT_LINE_NOT_PRIVATE', vertical: 'accommodation' }]);
    });

    it('AGREEMENT_LINE_NOT_CURRENT only at OFFER, skipped at AUTHORIZE', () => {
        const lines = [line('accommodation', { isCurrent: false })];
        expect(check({ lines }).map((p) => p.code)).toEqual(['AGREEMENT_LINE_NOT_CURRENT']);
        expect(check({ lines, at: 'AUTHORIZE' })).toEqual([]);
    });

    it('AC-1.9: tourist line plus an inheriting line is redundant, at the tourist vertical', () => {
        const lines = [line('tourist'), line('accommodation', { inheritsTouristVip: true })];
        expect(check({ lines })).toEqual([
            { code: 'AGREEMENT_TOURIST_VIP_REDUNDANT', vertical: 'tourist' }
        ]);
    });

    it('AC-1.9: tourist line plus an outside VIP principal carries its subscription id', () => {
        const lines = [line('tourist')];
        const result = check({ lines, outsideVipPrincipal: { subscriptionId: ID } });
        expect(result).toEqual([
            {
                code: 'AGREEMENT_TOURIST_VIP_REDUNDANT',
                vertical: 'tourist',
                params: { inheritingSubscriptionId: ID }
            }
        ]);
    });

    it('a tourist line alone is not redundant', () => {
        expect(check({ lines: [line('tourist')] })).toEqual([]);
    });

    it('lists several problems in the fixed order of the spec', () => {
        const lines = [
            line('tourist'),
            line('accommodation', { inheritsTouristVip: true }),
            line('venue', { isPrivate: false })
        ];
        const result = check({
            lines,
            terms: { amountMinor: 0, graceDays: 28 }
        });
        expect(result.map((p) => p.code)).toEqual([
            'AGREEMENT_LINE_NOT_PRIVATE',
            'AGREEMENT_AMOUNT_OUT_OF_RANGE',
            'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
            'AGREEMENT_TOURIST_VIP_REDUNDANT'
        ]);
    });

    it('orders by rule, not by line: NOT_PRIVATE before NOT_CURRENT whatever the line order', () => {
        const lines = [
            line('accommodation', { isCurrent: false }),
            line('venue', { isPrivate: false })
        ];
        const result = check({ lines });
        expect(result.map((p) => [p.code, p.vertical])).toEqual([
            ['AGREEMENT_LINE_NOT_PRIVATE', 'venue'],
            ['AGREEMENT_LINE_NOT_CURRENT', 'accommodation']
        ]);
    });

    it('a non-private line never also reports NOT_CURRENT', () => {
        const lines = [line('accommodation', { isPrivate: false, isCurrent: false })];
        expect(check({ lines })).toEqual([
            { code: 'AGREEMENT_LINE_NOT_PRIVATE', vertical: 'accommodation' }
        ]);
    });

    it('an inheriting line without a tourist line is not redundant', () => {
        const lines = [line('accommodation', { inheritsTouristVip: true })];
        expect(check({ lines })).toEqual([]);
    });

    it('a tourist line that itself inherits VIP is not redundant on its own', () => {
        const lines = [line('tourist', { inheritsTouristVip: true })];
        expect(check({ lines })).toEqual([]);
    });

    it('AC-12.8: a negative MANUAL amount is refused and one above the column max too', () => {
        expect(
            check({ terms: { paymentMethod: 'MANUAL', graceDays: null, amountMinor: -1 } })
        ).toEqual([{ code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE', vertical: null }]);
        expect(
            check({
                terms: {
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    amountMinor: AGREEMENT_MINOR_COLUMN_MAX + 1
                }
            })
        ).toEqual([{ code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE', vertical: null }]);
        expect(
            check({
                terms: {
                    paymentMethod: 'MANUAL',
                    graceDays: null,
                    amountMinor: AGREEMENT_MINOR_COLUMN_MAX
                }
            })
        ).toEqual([]);
    });

    it('AC-1.3: the MANUAL ceiling is the last value a PostgreSQL integer holds', () => {
        // Literal on purpose: comparing the constant with itself would accept any value.
        const manual = (amountMinor: number) =>
            check({ terms: { paymentMethod: 'MANUAL', graceDays: null, amountMinor } });
        expect(manual(2_147_483_647)).toEqual([]);
        expect(manual(2_147_483_648)).toEqual([
            { code: 'AGREEMENT_AMOUNT_OUT_OF_RANGE', vertical: null }
        ]);
    });
});
