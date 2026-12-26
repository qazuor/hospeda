import { describe, expect, it } from 'vitest';
import {
    type AgreementAmountVersion,
    agreementAmountAt
} from '../../../../src/services/billing/agreement/agreement-amount-at.ts';
import { agreementPeriodEnd } from '../../../../src/services/billing/agreement/manual-agreement-calendar.ts';

const createdAt = new Date('2026-01-10T00:00:00Z');
const appliedAt = new Date('2026-02-10T00:00:00Z');
const applyingAt = new Date('2026-02-09T00:00:00Z');
const initial: AgreementAmountVersion = {
    id: 'initial',
    changeKind: 'INITIAL',
    status: 'ACTIVE',
    amountMinor: 3000,
    currency: 'ARS',
    createdAt,
    activatedAt: new Date('2026-01-11T00:00:00Z'),
    closedAt: null
};
const decrease: AgreementAmountVersion = {
    id: 'decrease',
    changeKind: 'DECREASE',
    status: 'ACTIVE',
    amountMinor: 1500,
    currency: 'ARS',
    createdAt: applyingAt,
    activatedAt: appliedAt,
    closedAt: null
};
const payer = { paymentMethod: 'CARD' as const, createdAt, agreementVersionId: initial.id };
const comparable = (amountMinor: number) => ({
    kind: 'COMPARABLE',
    amountMinor,
    currency: 'ARS',
    source: 'AGREEMENT_VERSION'
});

describe('agreement amount effectiveness', () => {
    it('binds each replaced payer to its own INITIAL, including withdrawn versions', () => {
        const oldCreatedAt = new Date('2026-01-01T00:00:00Z');
        const replacementAt = new Date('2026-01-10T00:00:00Z');
        const oldChargeAt = new Date('2026-01-05T00:00:00Z');
        const newChargeAt = new Date('2026-01-11T00:00:00Z');
        const versions = [
            {
                ...initial,
                id: 'old-offer',
                createdAt: oldCreatedAt,
                activatedAt: null,
                closedAt: replacementAt,
                status: 'WITHDRAWN',
                amountMinor: 1500
            },
            {
                ...initial,
                id: 'new-offer',
                createdAt: replacementAt,
                activatedAt: null,
                status: 'OFFERED',
                amountMinor: 900
            }
        ];
        expect(
            agreementAmountAt({
                versions,
                payer: { ...payer, createdAt: oldCreatedAt, agreementVersionId: 'old-offer' },
                at: oldChargeAt,
                purpose: { kind: 'PERIOD', chargeCreatedAt: oldChargeAt }
            })
        ).toEqual(comparable(1500));
        expect(
            agreementAmountAt({
                versions,
                payer: { ...payer, createdAt: replacementAt, agreementVersionId: 'new-offer' },
                at: newChargeAt,
                purpose: { kind: 'PERIOD', chargeCreatedAt: newChargeAt }
            })
        ).toEqual(comparable(900));
        expect(
            agreementAmountAt({
                versions,
                payer: { ...payer, createdAt: oldCreatedAt, agreementVersionId: 'old-offer' },
                at: newChargeAt,
                purpose: { kind: 'PERIOD', chargeCreatedAt: newChargeAt }
            })
        ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' });
        expect(
            agreementAmountAt({
                versions: [versions[1] as AgreementAmountVersion],
                payer: { ...payer, createdAt: oldCreatedAt, agreementVersionId: 'old-offer' },
                at: oldChargeAt,
                purpose: { kind: 'PERIOD', chargeCreatedAt: oldChargeAt }
            })
        ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' });
    });
    it('uses payer creation for CARD charges, including credited-pending before activation', () => {
        const at = new Date(createdAt.getTime() - 1);
        expect(
            agreementAmountAt({
                versions: [initial],
                payer,
                at,
                purpose: { kind: 'PERIOD', chargeCreatedAt: at }
            })
        ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' });
        expect(
            agreementAmountAt({
                versions: [initial],
                payer,
                at: createdAt,
                purpose: { kind: 'PERIOD', chargeCreatedAt: createdAt }
            })
        ).toEqual(comparable(3000));
    });
    it('leaves INITIAL unbounded for installment snapshots and MANUAL periods', () => {
        const at = new Date('2025-01-01T00:00:00Z');
        expect(
            agreementAmountAt({ versions: [initial], payer, at, purpose: { kind: 'INSTALLMENT' } })
        ).toEqual(comparable(3000));
        expect(
            agreementAmountAt({
                versions: [initial],
                payer: { ...payer, paymentMethod: 'MANUAL' },
                at,
                purpose: { kind: 'PERIOD', chargeCreatedAt: at }
            })
        ).toEqual(comparable(3000));
    });
    it('selects half-open effective intervals and flags the entire historical APPLYING interval', () => {
        const versions = [{ ...initial, status: 'SUPERSEDED', closedAt: appliedAt }, decrease];
        for (const [at, expected] of [
            [new Date(applyingAt.getTime() - 1), comparable(3000)],
            [applyingAt, { kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' }],
            [
                new Date(appliedAt.getTime() - 1),
                { kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' }
            ],
            [appliedAt, comparable(1500)]
        ] as const)
            expect(
                agreementAmountAt({
                    versions,
                    payer,
                    at,
                    purpose: { kind: 'PERIOD', chargeCreatedAt: at }
                })
            ).toEqual(expected);
        expect(
            agreementAmountAt({
                versions,
                payer: { ...payer, paymentMethod: 'MANUAL' },
                at: applyingAt,
                purpose: { kind: 'INSTALLMENT' }
            })
        ).toEqual(comparable(3000));
    });
    it('prefers current APPLYING for authorization but never treats it as effective for periods', () => {
        const versions = [initial, { ...decrease, status: 'APPLYING', activatedAt: null }];
        expect(
            agreementAmountAt({
                versions,
                payer,
                at: applyingAt,
                purpose: { kind: 'AUTHORIZATION' }
            })
        ).toEqual(comparable(1500));
        expect(
            agreementAmountAt({ versions, payer, at: appliedAt, purpose: { kind: 'INSTALLMENT' } })
        ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' });
        expect(
            agreementAmountAt({
                versions: [initial],
                payer,
                at: createdAt,
                purpose: { kind: 'AUTHORIZATION' }
            })
        ).toEqual(comparable(3000));
    });
    it('ends failed uncertainty exactly at closedAt and rejects empty or overlapping effective versions', () => {
        const versions = [
            initial,
            { ...decrease, status: 'FAILED', activatedAt: null, closedAt: appliedAt }
        ];
        expect(
            agreementAmountAt({ versions, payer, at: applyingAt, purpose: { kind: 'INSTALLMENT' } })
        ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' });
        expect(
            agreementAmountAt({ versions, payer, at: appliedAt, purpose: { kind: 'INSTALLMENT' } })
        ).toEqual(comparable(3000));
        for (const invalid of [[], [initial, initial]])
            expect(
                agreementAmountAt({
                    versions: invalid,
                    payer,
                    at: createdAt,
                    purpose: { kind: 'INSTALLMENT' }
                })
            ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'NO_VERSION' });
    });
    it('preserves CARD month-end clamping and refuses the unimplemented MANUAL calendar', () => {
        const periodStart = new Date('2028-01-31T12:30:00Z');
        expect(agreementPeriodEnd({ paymentMethod: 'CARD', cycleMonths: 1, periodStart })).toEqual({
            periodEnd: new Date('2028-02-29T12:30:00Z')
        });
        expect(() =>
            agreementPeriodEnd({ paymentMethod: 'MANUAL', cycleMonths: 1, periodStart })
        ).toThrow('not implemented');
    });
});
