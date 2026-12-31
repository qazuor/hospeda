import { describe, expect, it } from 'vitest';
import {
    ActionableReconciliationMarkSchema,
    ReconciliationMarkEventsResponseSchema,
    ReconciliationMarkLiftRequestSchema,
    ReconciliationMarkLiftResponseSchema
} from '../../../src/api/billing/reconciliation-marks.schema';

const uuid = '00000000-0000-4000-8000-000000000001';
const ref = {
    type: 'subscription',
    id: uuid,
    name: 'Ana · Pro',
    context: [],
    status: 'ok'
};
const mark = (reasonNumber: number, eventLink: { markId: string } | null) => ({
    markId: uuid,
    version: 1,
    reason: reasonNumber === 7 ? 'PAGO_TARDIO_RECHAZADO' : 'DIVERGENCIA_DE_MONTO',
    reasonNumber,
    refundConfirmation: reasonNumber === 7,
    defaultProposal: reasonNumber === 7 ? 'REFUND' : 'NONE',
    openedAt: '2026-01-01T00:00:00.000Z',
    subject: { kind: 'SUBSCRIPTION', id: uuid, status: 'ACTIVE', ref },
    payments: [],
    paymentCount: 0,
    totalAmount: [],
    unknownAmountCount: 0,
    eventLink,
    liftRequiresRefund: false
});

describe('reconciliation mark schemas', () => {
    it('requires the liftRequiresRefund flag (HOS-2179 D1)', () => {
        const { liftRequiresRefund: _flag, ...withoutFlag } = mark(5, null);
        expect(ActionableReconciliationMarkSchema.safeParse(withoutFlag).success).toBe(false);
        expect(
            ActionableReconciliationMarkSchema.safeParse({
                ...mark(5, null),
                liftRequiresRefund: true
            }).success
        ).toBe(true);
    });

    it('requires the reference that says whose the mark is', () => {
        expect(
            ActionableReconciliationMarkSchema.safeParse({
                ...mark(5, null),
                subject: { kind: 'SUBSCRIPTION', id: uuid, status: 'ACTIVE' }
            }).success
        ).toBe(false);
    });

    it('requires the reference that names each hung payment (HOS-4581)', () => {
        const payment = {
            source: 'PAYMENT',
            paymentId: uuid,
            amountMinor: 10000,
            currency: 'ARS',
            status: 'HUNG',
            hungAt: '2026-01-01T00:00:00.000Z',
            resolvedAt: null
        };
        const withPayment = (extra: object) =>
            ActionableReconciliationMarkSchema.safeParse({
                ...mark(5, null),
                payments: [{ ...payment, ...extra }]
            }).success;
        expect(withPayment({ ref: { ...ref, type: 'payment' } })).toBe(true);
        expect(withPayment({})).toBe(false);
    });

    it('accepts marks with and without an event link', () => {
        expect(
            ActionableReconciliationMarkSchema.safeParse(mark(7, { markId: uuid })).success
        ).toBe(true);
        expect(ActionableReconciliationMarkSchema.safeParse(mark(5, null)).success).toBe(true);
        const withoutVersion = { ...mark(5, null) };
        delete (withoutVersion as { version?: number }).version;
        expect(ActionableReconciliationMarkSchema.safeParse(withoutVersion).success).toBe(false);
        expect(
            ActionableReconciliationMarkSchema.safeParse({
                ...mark(5, null),
                subject: { kind: 'SUBSCRIPTION', id: uuid, status: null, ref }
            }).success
        ).toBe(true);
    });

    it('rejects unknown proposals, non-uuid ids, and out-of-range conditions', () => {
        expect(
            ActionableReconciliationMarkSchema.safeParse({
                ...mark(7, null),
                defaultProposal: 'LATER'
            }).success
        ).toBe(false);
        expect(
            ActionableReconciliationMarkSchema.safeParse({ ...mark(7, null), markId: 'bad' })
                .success
        ).toBe(false);
        const response = {
            mark: {
                markId: uuid,
                reason: 'X',
                reasonNumber: 7,
                openedAt: '2026-01-01T00:00:00.000Z',
                liftedAt: null,
                subject: { kind: 'SUBSCRIPTION', id: uuid, ref }
            },
            events: [
                {
                    eventId: uuid,
                    occurredAt: '2026-01-01T00:00:00.000Z',
                    actorType: 'ADMIN',
                    actorId: null,
                    actor: null,
                    correlationId: 'x',
                    outcome: null,
                    failedCondition: 5,
                    conditionRecorded: true,
                    changes: []
                }
            ]
        };
        expect(ReconciliationMarkEventsResponseSchema.safeParse(response).success).toBe(false);
        const [event] = response.events;
        expect(
            ReconciliationMarkEventsResponseSchema.safeParse({
                ...response,
                events: [{ ...event, failedCondition: 2 }]
            }).success
        ).toBe(true);
    });
});

describe('TEST:1697:15 AC:1697:2 reconciliation mark lift request schema', () => {
    it('defaults the unnamed payment list, trims notes, and accepts distinct references', () => {
        expect(ReconciliationMarkLiftRequestSchema.parse({ expectedVersion: 1 })).toEqual({
            expectedVersion: 1,
            resolveWithoutRefund: []
        });
        expect(
            ReconciliationMarkLiftRequestSchema.parse({
                expectedVersion: 2,
                resolveWithoutRefund: [
                    { source: 'PAYMENT', paymentId: uuid },
                    { source: 'MANUAL_PAYMENT', paymentId: '00000000-0000-4000-8000-000000000002' }
                ],
                note: '  checked  '
            })
        ).toEqual({
            expectedVersion: 2,
            resolveWithoutRefund: [
                { source: 'PAYMENT', paymentId: uuid },
                { source: 'MANUAL_PAYMENT', paymentId: '00000000-0000-4000-8000-000000000002' }
            ],
            note: 'checked'
        });
    });

    it('rejects invalid versions, references, duplicate pairs, extra keys, and invalid notes', () => {
        const invalid: unknown[] = [
            { expectedVersion: 0 },
            { expectedVersion: 1.5 },
            { expectedVersion: 1, resolveWithoutRefund: [{ source: 'PAYMENT', paymentId: 'bad' }] },
            { expectedVersion: 1, resolveWithoutRefund: [{ source: 'OTHER', paymentId: uuid }] },
            {
                expectedVersion: 1,
                resolveWithoutRefund: [
                    { source: 'PAYMENT', paymentId: uuid },
                    { source: 'PAYMENT', paymentId: uuid }
                ]
            },
            { expectedVersion: 1, extra: true },
            { expectedVersion: 1, note: '   ' },
            { expectedVersion: 1, note: 'x'.repeat(2001) }
        ];
        for (const value of invalid)
            expect(ReconciliationMarkLiftRequestSchema.safeParse(value).success).toBe(false);
    });
});

describe('HOS-2780 D-6 the chargeback outcome on action 7', () => {
    it('accepts UPHELD and REVERSED, and no outcome at all', () => {
        for (const chargebackOutcome of ['UPHELD', 'REVERSED'] as const)
            expect(
                ReconciliationMarkLiftRequestSchema.parse({ expectedVersion: 1, chargebackOutcome })
                    .chargebackOutcome
            ).toBe(chargebackOutcome);
        expect(
            ReconciliationMarkLiftRequestSchema.parse({ expectedVersion: 1 }).chargebackOutcome
        ).toBeUndefined();
    });

    it('rejects an outcome outside the closed values', () => {
        for (const chargebackOutcome of ['WON', 'upheld', '', null])
            expect(
                ReconciliationMarkLiftRequestSchema.safeParse({
                    expectedVersion: 1,
                    chargebackOutcome
                }).success
            ).toBe(false);
    });

    it('requires the recorded outcome, null for other reasons, in the response', () => {
        const response = {
            markId: uuid,
            reason: 'CONTRACARGO',
            liftedAt: '2026-12-05T12:00:00.000Z',
            liftedBy: uuid,
            version: 2,
            resolvedWithoutRefund: []
        };
        expect(ReconciliationMarkLiftResponseSchema.safeParse(response).success).toBe(false);
        expect(
            ReconciliationMarkLiftResponseSchema.safeParse({ ...response, chargebackOutcome: null })
                .success
        ).toBe(true);
        expect(
            ReconciliationMarkLiftResponseSchema.safeParse({
                ...response,
                chargebackOutcome: 'REVERSED'
            }).success
        ).toBe(true);
    });
});
