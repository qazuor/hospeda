import { describe, expect, it } from 'vitest';
import {
    classifyCancellationCrossing,
    crossingExtensionEnd,
    crossingMarkDetail,
    crossingMarkReason
} from '../../../../src/services/billing/subscription/cancellation-crossing-rule';

const t0 = new Date('2026-10-01T00:00:00Z');
const t1 = new Date('2026-10-02T00:00:00Z');
const t2 = new Date('2026-10-03T00:00:00Z');
const decision = (transition: string, decidedAt = t1) => ({ transition, decidedAt });

type Case = {
    status: string;
    decision: { transition: string; decidedAt: Date } | null;
    factAt: Date;
    expected: string;
};
const cases: Case[] = [
    { status: 'CANCEL_SCHEDULED', decision: decision('S11'), factAt: t0, expected: 'EXTEND' },
    { status: 'CANCEL_SCHEDULED', decision: decision('S11'), factAt: t1, expected: 'MARK' },
    { status: 'CANCEL_SCHEDULED', decision: decision('S11'), factAt: t2, expected: 'MARK' },
    { status: 'CANCEL_SCHEDULED', decision: null, factAt: t0, expected: 'NONE' },
    { status: 'CANCEL_SCHEDULED', decision: decision('S12'), factAt: t0, expected: 'NONE' },
    { status: 'CANCEL_SCHEDULED', decision: decision('S36'), factAt: t2, expected: 'NONE' },
    { status: 'CANCEL_SCHEDULED', decision: decision('S13'), factAt: t2, expected: 'NONE' },
    ...(['S11', 'S23', 'S24', 'S52'] as const).flatMap((transition) => [
        { status: 'CANCELLED', decision: decision(transition), factAt: t0, expected: 'MARK' },
        { status: 'CANCELLED', decision: decision(transition), factAt: t2, expected: 'MARK' }
    ]),
    ...(['S13', 'S20'] as const).flatMap((transition) => [
        { status: 'CANCELLED', decision: decision(transition), factAt: t0, expected: 'MARK' },
        { status: 'CANCELLED', decision: decision(transition), factAt: t2, expected: 'MARK' }
    ]),
    ...(['S36', 'S3', 'S16', 'S22', 'S31'] as const).map((transition) => ({
        status: 'CANCELLED',
        decision: decision(transition),
        factAt: t2,
        expected: 'NONE'
    })),
    { status: 'CANCELLED', decision: null, factAt: t2, expected: 'NONE' },
    { status: 'LAPIDA', decision: decision('S11'), factAt: t0, expected: 'NONE' },
    ...(['ACTIVE', 'GRACE_PERIOD', 'SUSPENDED', 'PAUSED', 'PENDING_AUTHORIZATION'] as const).map(
        (status) => ({ status, decision: decision('S11'), factAt: t0, expected: 'NONE' })
    )
];

describe('classifyCancellationCrossing', () => {
    it.each(cases)('$status / $decision / $factAt => $expected', ({
        status,
        decision: d,
        factAt,
        expected
    }) => {
        expect(
            classifyCancellationCrossing({ status, class: 'PRINCIPAL', decision: d, factAt })
        ).toBe(expected);
    });
});

describe('HOS-3571 a charge on a closed agreement payer', () => {
    const closed = ['ABANDONED', 'CHARGE_DECLINED', 'CANCELLED'] as const;
    const decisions = [null, ...['S11', 'S12', 'S16', 'S36', 'S13', 'S52'].map((t) => decision(t))];

    it.each(
        closed.flatMap((status) =>
            decisions.flatMap((d) => [t0, t2].map((factAt) => ({ status, decision: d, factAt })))
        )
    )('$status / $decision / $factAt => MARK', ({ status, decision: d, factAt }) => {
        expect(
            classifyCancellationCrossing({ status, class: 'ACUERDO', decision: d, factAt })
        ).toBe('MARK');
    });

    describe('what is known of the charge', () => {
        const classify = (
            status: string,
            agreementCharge: {
                readonly gaveService: boolean;
                readonly alreadyReturned: boolean;
            } | null,
            transition: string | null = 'S36',
            rowClass = 'ACUERDO'
        ) =>
            classifyCancellationCrossing({
                status,
                class: rowClass,
                decision: transition ? decision(transition) : null,
                factAt: t2,
                agreementCharge
            });
        const served = { gaveService: true, alreadyReturned: false };
        const returned = { gaveService: false, alreadyReturned: true };

        it.each([
            null,
            'S11',
            'S12',
            'S23',
            'S24',
            'S36',
            'S52'
        ])('cancelled with decision %s: only the charge that gave no service goes back', (transition) => {
            expect(classify('CANCELLED', served, transition)).toBe('NONE');
            expect(
                classify('CANCELLED', { gaveService: false, alreadyReturned: false }, transition)
            ).toBe('MARK');
            expect(classify('CANCELLED', null, transition)).toBe('MARK');
        });

        it.each([
            'ABANDONED',
            'CHARGE_DECLINED'
        ])('%s never gave service, whatever the record says', (status) =>
            expect(classify(status, served)).toBe('MARK'));

        it.each(closed)('%s: a charge already being returned is not marked', (status) => {
            expect(classify(status, returned)).toBe('NONE');
        });

        it('any other class ignores it', () => {
            for (const facts of [served, returned])
                expect(classify('CANCELLED', facts, 'S23', 'PRINCIPAL')).toBe('MARK');
        });
    });

    it('while it is not closed it answers as any other class', () => {
        for (const row of cases.filter((item) => item.status !== 'CANCELLED'))
            expect(classifyCancellationCrossing({ ...row, class: 'ACUERDO' })).toBe(row.expected);
    });

    it.each(['PRINCIPAL', 'COMPLEMENTO'])('%s keeps NONE on the same rows', (rowClass) => {
        for (const status of closed)
            for (const d of [null, decision('S12'), decision('S16'), decision('S36')])
                expect(
                    classifyCancellationCrossing({
                        status,
                        class: rowClass,
                        decision: d,
                        factAt: t2
                    })
                ).toBe('NONE');
    });
});

describe('crossingExtensionEnd', () => {
    it('extends only when formula is later', () => {
        expect(crossingExtensionEnd({ current: t1, formula: t2 })).toEqual({
            serviceEndsAt: t2,
            extended: true
        });
        expect(crossingExtensionEnd({ current: t2, formula: t1 })).toEqual({
            serviceEndsAt: t2,
            extended: false
        });
        expect(crossingExtensionEnd({ current: t2, formula: t2 })).toEqual({
            serviceEndsAt: t2,
            extended: false
        });
    });
});

describe('crossingMarkDetail', () => {
    const base = {
        chargeId: 'ch_1',
        amountMinor: 1200,
        currency: 'ARS',
        factAt: t1,
        graceStartedAt: t0
    };
    it('keeps field order and includes grace only for S24', () => {
        const s24 = crossingMarkDetail({ ...base, transition: 'S24' });
        expect(s24.map(({ field }) => field)).toEqual([
            'provider.charge_id',
            'provider.charge_amount_minor',
            'provider.charge_currency',
            'payment.fact_at',
            'subscription.cancellation_transition',
            'subscription.grace_started_at'
        ]);
        expect(s24[5]?.new).toBe(t0.toISOString());
        for (const transition of ['S11', 'S23', 'S52', 'S13', 'S20'] as const)
            expect(
                crossingMarkDetail({ ...base, transition }).map(({ field }) => field)
            ).not.toContain('subscription.grace_started_at');
    });
});

describe('crossingMarkDetail of a closed agreement', () => {
    const base = {
        chargeId: 'ch_1',
        amountMinor: 1200,
        currency: 'ARS',
        factAt: t1,
        graceStartedAt: t0
    };
    it('omits the transition without a decision', () => {
        expect(crossingMarkDetail({ ...base, transition: null })).toEqual([
            { field: 'provider.charge_id', new: 'ch_1' },
            { field: 'provider.charge_amount_minor', new: 1200 },
            { field: 'provider.charge_currency', new: 'ARS' },
            { field: 'payment.fact_at', new: t1.toISOString() }
        ]);
    });
    it('carries the transition of a decision outside the crossing list', () => {
        expect(crossingMarkDetail({ ...base, transition: 'S36' }).slice(4)).toEqual([
            { field: 'subscription.cancellation_transition', new: 'S36' }
        ]);
    });
});

describe('crossingMarkReason', () => {
    it.each([
        ['S11', 'COBRO_POSTERIOR_A_LA_BAJA'],
        ['S23', 'COBRO_POSTERIOR_A_LA_BAJA'],
        ['S24', 'COBRO_POSTERIOR_A_LA_BAJA'],
        ['S52', 'COBRO_POSTERIOR_A_LA_BAJA'],
        ['S13', 'COBRO_POSTERIOR_AL_GRANT'],
        ['S20', 'COBRO_POSTERIOR_AL_GRANT']
    ] as const)('%s selects %s', (transition, reason) => {
        expect(crossingMarkReason({ transition })).toBe(reason);
    });
});
