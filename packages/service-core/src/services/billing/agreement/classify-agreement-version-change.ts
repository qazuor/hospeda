import {
    AGREEMENT_CYCLE_MIN_DAYS,
    type AgreementVersionTerms,
    PROVIDER_AMOUNT_FLOOR_MINOR,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import { AGREEMENT_MINOR_COLUMN_MAX } from './agreement-terms-rules';

/** How a published version compares to the `ACTIVE` one (AC-8.3, AC-8.10, AC-8.16). */
export type AgreementVersionChangeClass = 'NEW_AGREEMENT' | 'NO_CHANGE' | 'DECREASE';

/** The line set is compared as `(vertical, plan_version_id)` pairs, order-agnostic. */
function sameLines(
    current: AgreementVersionTerms['lines'],
    next: AgreementVersionTerms['lines']
): boolean {
    if (current.length !== next.length) return false;
    const keys = new Set(current.map((line) => `${line.vertical}\u0000${line.planVersionId}`));
    return next.every((line) => keys.has(`${line.vertical}\u0000${line.planVersionId}`));
}

/** Free items keep their display order (D40): the sequence, not the set, is compared. */
function sameItems(
    current: AgreementVersionTerms['items'],
    next: AgreementVersionTerms['items']
): boolean {
    if (current.length !== next.length) return false;
    return current.every((item, index) => item === next[index]);
}

/**
 * Classifies a published version against the `ACTIVE` one, in the fixed order
 * (AC-8.3, AC-8.10, AC-8.16): a different method, cycle, line set, item
 * sequence, or a higher amount is `NEW_AGREEMENT`; an equal amount with equal
 * method, cycle, lines and items (whatever the grace days) is `NO_CHANGE`; a
 * lower amount with everything else equal is `DECREASE`.
 */
export function classifyAgreementVersionChange(input: {
    readonly current: AgreementVersionTerms;
    readonly next: AgreementVersionTerms;
}): AgreementVersionChangeClass {
    const { current, next } = input;
    const changed =
        next.paymentMethod !== current.paymentMethod ||
        next.cycle !== current.cycle ||
        !sameLines(current.lines, next.lines) ||
        !sameItems(current.items, next.items) ||
        next.amountMinor > current.amountMinor;
    if (changed) return 'NEW_AGREEMENT';
    if (next.amountMinor === current.amountMinor) return 'NO_CHANGE';
    return 'DECREASE';
}

/**
 * The only validations a `DECREASE` runs (AC-8.16): CARD checks the amount
 * against the provider floor and the configured cap, and grace below the
 * cycle; MANUAL checks an amount above zero. It re-checks no line, VIP or
 * blocker: a decrease keeps its lines (AC-2.8).
 */
export function assertAgreementDecreaseValid(input: {
    readonly next: AgreementVersionTerms;
    readonly maxChargeMinor: number;
}): void {
    const { next, maxChargeMinor } = input;
    if (next.paymentMethod === 'CARD') {
        if (next.amountMinor < PROVIDER_AMOUNT_FLOOR_MINOR || next.amountMinor > maxChargeMinor) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'AGREEMENT_AMOUNT_OUT_OF_RANGE',
                undefined,
                'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            );
        }
        if (next.graceDays !== null && next.graceDays >= AGREEMENT_CYCLE_MIN_DAYS[next.cycle]) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
                undefined,
                'AGREEMENT_GRACE_NOT_BELOW_CYCLE'
            );
        }
        return;
    }
    if (next.amountMinor <= 0 || next.amountMinor > AGREEMENT_MINOR_COLUMN_MAX) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'AGREEMENT_AMOUNT_OUT_OF_RANGE',
            undefined,
            'AGREEMENT_AMOUNT_OUT_OF_RANGE'
        );
    }
}
