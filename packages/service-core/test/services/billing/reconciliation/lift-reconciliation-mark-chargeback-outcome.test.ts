/**
 * HOS-2780 D-6 / AC-13b (service half): S15 lifts a `CONTRACARGO` mark only with an explicit
 * outcome, refuses an outcome on any other reason, and writes the outcome it was given.
 */
import {
    type DrizzleClient,
    reconciliationMarkModel,
    type SelectReconciliationMark
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    assertChargebackOutcome,
    liftReconciliationMark
} from '../../../../src/services/billing/reconciliation/lift-reconciliation-mark.service';
import { ServiceError } from '../../../../src/types';

const now = new Date('2026-12-05T12:00:00.000Z');
const tx = {
    transaction: (run: (inner: unknown) => unknown) => run(tx)
} as unknown as DrizzleClient;
const noUnresolved = { hang: vi.fn(async () => undefined), countUnresolved: vi.fn(async () => 0) };

function mark(reason: string): SelectReconciliationMark {
    return {
        id: 'mark-1',
        subscriptionId: 'subscription-1',
        addonInstanceId: null,
        reason,
        placedAt: new Date('2026-12-01T12:00:00.000Z'),
        liftedAt: null,
        liftedBy: null,
        version: 2,
        deadlinesVersion: 1,
        escalatedAt: null,
        chargebackOutcome: null
    };
}

function lift(chargebackOutcome?: 'UPHELD' | 'REVERSED') {
    return liftReconciliationMark(
        {
            markId: 'mark-1',
            expectedVersion: 2,
            liftedBy: 'admin-1',
            ...(chargebackOutcome ? { chargebackOutcome } : {}),
            tx
        },
        { clock: { now: () => now }, markPayments: noUnresolved }
    );
}

describe('HOS-2780 D-6 liftReconciliationMark and the chargeback outcome', () => {
    const findById = vi.spyOn(reconciliationMarkModel, 'findById');
    const modelLift = vi.spyOn(reconciliationMarkModel, 'lift');

    beforeEach(() => {
        findById.mockReset();
        modelLift.mockReset();
        modelLift.mockImplementation(async (input) => ({
            outcome: 'LIFTED',
            mark: {
                ...mark('CONTRACARGO'),
                liftedAt: input.now,
                liftedBy: input.liftedBy,
                chargebackOutcome: input.chargebackOutcome ?? null
            }
        }));
    });

    it('refuses to lift a CONTRACARGO mark without an outcome, writing nothing', async () => {
        // Arrange
        findById.mockResolvedValue(mark('CONTRACARGO'));

        // Act
        const attempt = lift();

        // Assert
        await expect(attempt).rejects.toBeInstanceOf(ServiceError);
        await expect(attempt).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            reason: 'CHARGEBACK_OUTCOME_REQUIRED'
        });
        expect(modelLift).not.toHaveBeenCalled();
    });

    it.each([
        'UPHELD',
        'REVERSED'
    ] as const)('lifts a CONTRACARGO mark and writes the %s outcome', async (outcome) => {
        // Arrange
        findById.mockResolvedValue(mark('CONTRACARGO'));

        // Act
        const result = await lift(outcome);

        // Assert
        expect(modelLift).toHaveBeenCalledWith(
            expect.objectContaining({ markId: 'mark-1', chargebackOutcome: outcome })
        );
        expect(result.outcome).toBe('LIFTED');
    });

    it('refuses an outcome on a mark of another reason, writing nothing', async () => {
        // Arrange
        findById.mockResolvedValue(mark('DIVERGENCIA_DE_MONTO'));

        // Act
        const attempt = lift('REVERSED');

        // Assert
        await expect(attempt).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            reason: 'CHARGEBACK_OUTCOME_NOT_ALLOWED'
        });
        expect(modelLift).not.toHaveBeenCalled();
    });

    it('lifts a mark of another reason without asking for an outcome', async () => {
        // Arrange
        findById.mockResolvedValue(mark('DIVERGENCIA_DE_MONTO'));

        // Act
        const result = await lift();

        // Assert
        expect(result.outcome).toBe('LIFTED');
        const [written] = modelLift.mock.calls[0] ?? [];
        expect(written).not.toHaveProperty('chargebackOutcome');
    });
});

describe('HOS-2780 D-6 assertChargebackOutcome', () => {
    it.each([
        ['CONTRACARGO', 'UPHELD'],
        ['CONTRACARGO', 'REVERSED'],
        ['COBRO_DUPLICADO', undefined],
        ['REANUDACION_NO_APLICADA', undefined]
    ] as const)('accepts %s with %s', (reason, outcome) => {
        expect(() => assertChargebackOutcome({ mark: { reason }, outcome })).not.toThrow();
    });

    it.each([
        ['CONTRACARGO', undefined, 'CHARGEBACK_OUTCOME_REQUIRED'],
        ['COBRO_DUPLICADO', 'UPHELD', 'CHARGEBACK_OUTCOME_NOT_ALLOWED'],
        ['DIVERGENCIA_DE_MONTO', 'REVERSED', 'CHARGEBACK_OUTCOME_NOT_ALLOWED']
    ] as const)('refuses %s with %s as %s', (reason, outcome, expected) => {
        expect(() => assertChargebackOutcome({ mark: { reason }, outcome })).toThrow(
            expect.objectContaining({ reason: expected })
        );
    });
});
