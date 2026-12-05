import type { Clock } from '@repo/billing-verticals-contract';
import {
    type ChargebackOutcome,
    type DrizzleClient,
    getDb,
    reconciliationMarkModel,
    type SelectReconciliationMark
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { createPaymentReconciliationMarkPayments } from '../payment/payment-ledger.js';
import type { ReconciliationMarkPayments } from './reconciliation-mark-payments.port';

/** Input for S15: lift one mark at the version the caller read. */
export interface LiftReconciliationMarkInput {
    readonly markId: string;
    readonly expectedVersion: number;
    readonly liftedBy: string;
    /**
     * How a `CONTRACARGO` mark ended (HOS-2780 D-6). Required for that reason and refused for
     * every other one; nobody infers it, so an automatic path never lifts a chargeback mark.
     */
    readonly chargebackOutcome?: ChargebackOutcome;
    readonly tx?: DrizzleClient;
}
/** Ports for S15. */
export interface LiftReconciliationMarkPorts {
    readonly clock: Clock;
    readonly markPayments?: ReconciliationMarkPayments;
}

function conflict(message: string, code: string): ServiceError {
    return new ServiceError(ServiceErrorCode.ALREADY_EXISTS, message, undefined, code);
}

/**
 * HOS-2780 D-6: a `CONTRACARGO` lift must say how the chargeback ended, and no other reason may
 * carry an outcome. Checked before writing, so the DB CHECK that backs it never fails a transaction.
 *
 * @param input The mark being lifted and the outcome the caller sent, if any.
 * @throws ServiceError `VALIDATION_ERROR` with reason `CHARGEBACK_OUTCOME_REQUIRED` or
 * `CHARGEBACK_OUTCOME_NOT_ALLOWED`.
 */
export function assertChargebackOutcome(input: {
    readonly mark: Pick<SelectReconciliationMark, 'reason'>;
    readonly outcome: ChargebackOutcome | undefined;
}): void {
    const { mark, outcome } = input;
    const isChargeback = mark.reason === 'CONTRACARGO';
    if (isChargeback && outcome === undefined)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Lifting a chargeback mark requires its outcome',
            undefined,
            'CHARGEBACK_OUTCOME_REQUIRED'
        );
    if (!isChargeback && outcome !== undefined)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Only a chargeback mark records an outcome',
            undefined,
            'CHARGEBACK_OUTCOME_NOT_ALLOWED'
        );
}

/**
 * S15 lifts exactly one mark, after checking unresolved attached payments and the version read by the caller.
 * Without an injected port it counts with B5's ledger implementation, never the empty default (HOS-1697, X-1 of HOS-1548).
 * A `CONTRACARGO` mark is lifted only with an explicit `chargebackOutcome` (HOS-2780 D-6).
 */
export async function liftReconciliationMark(
    input: LiftReconciliationMarkInput,
    ports: LiftReconciliationMarkPorts
) {
    const db = input.tx ?? getDb();
    return db.transaction(async (tx) => {
        const mark = await reconciliationMarkModel.findById({ markId: input.markId, tx });
        if (!mark)
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'Reconciliation mark not found',
                undefined,
                'MARK_NOT_FOUND'
            );
        assertChargebackOutcome({ mark, outcome: input.chargebackOutcome });
        if (mark.liftedAt !== null)
            throw conflict('Reconciliation mark is already lifted', 'MARK_ALREADY_LIFTED');
        const unresolved = await (
            ports.markPayments ?? createPaymentReconciliationMarkPayments(ports.clock)
        ).countUnresolved({ markId: input.markId, tx });
        if (unresolved > 0)
            throw conflict(
                'Reconciliation mark has unresolved payments',
                'MARK_HAS_UNRESOLVED_PAYMENTS'
            );
        const result = await reconciliationMarkModel.lift({
            markId: input.markId,
            expectedVersion: input.expectedVersion,
            liftedBy: input.liftedBy,
            ...(input.chargebackOutcome === undefined
                ? {}
                : { chargebackOutcome: input.chargebackOutcome }),
            now: ports.clock.now(),
            tx
        });
        if (result.outcome === 'VERSION_CONFLICT')
            throw conflict(
                'Reconciliation mark version changed; reload it',
                'MARK_VERSION_CONFLICT'
            );
        if (result.outcome === 'NOT_OPEN')
            throw conflict('Reconciliation mark is already lifted', 'MARK_ALREADY_LIFTED');
        return result;
    });
}
