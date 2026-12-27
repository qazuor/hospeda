/**
 * The conversion state machine, as one pure table (HOS-55, docs/06 section 2).
 *
 * Every move of the service reads this table and nothing else, so the allowed
 * transitions cannot drift between `send`, `accept`, `decline`, `cancel` and the
 * tests. Terminal states never appear in a `from` list: they never move again.
 *
 * `SAVE_PLAN` is the one re-entrant edge: the admin edits the plan from any
 * open status and it returns to `PREPARED`, clearing the owner's acceptance.
 *
 * @module services/accommodation-conversion/transitions
 */

import type { AccommodationConversionStatus } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/** An action that moves a conversion from one status to another. */
export const CONVERSION_TRANSITION_ACTIONS = [
    'SAVE_PLAN',
    'SEND',
    'ACCEPT',
    'DECLINE',
    'CANCEL',
    'APPLY'
] as const;

/** An action of the conversion state machine. */
export type ConversionTransitionAction = (typeof CONVERSION_TRANSITION_ACTIONS)[number];

/** One row of the table: where the action may start and where it ends. */
export interface ConversionTransition {
    readonly from: readonly AccommodationConversionStatus[];
    readonly to: AccommodationConversionStatus;
}

/**
 * The transition table.
 *
 * - `SAVE_PLAN` prepares (from `REQUESTED`) or re-prepares (from `PREPARED`,
 *   `SENT` or `ACCEPTED`) a conversion; the re-entry clears the acceptance.
 * - `SEND` closes the preparation; only `SENT` can be accepted or declined.
 * - `CANCEL` is available from every open status.
 * - `APPLY` requires the owner's acceptance.
 */
export const CONVERSION_TRANSITIONS: Readonly<
    Record<ConversionTransitionAction, ConversionTransition>
> = {
    SAVE_PLAN: { from: ['REQUESTED', 'PREPARED', 'SENT', 'ACCEPTED'], to: 'PREPARED' },
    SEND: { from: ['PREPARED'], to: 'SENT' },
    ACCEPT: { from: ['SENT'], to: 'ACCEPTED' },
    DECLINE: { from: ['SENT'], to: 'DECLINED' },
    CANCEL: { from: ['REQUESTED', 'PREPARED', 'SENT', 'ACCEPTED'], to: 'CANCELLED' },
    APPLY: { from: ['ACCEPTED'], to: 'APPLIED' }
};

/**
 * Tells whether an action may be applied to a conversion in `status`.
 *
 * @param params.action - The action.
 * @param params.status - The conversion's current status.
 */
export function canApplyConversionTransition({
    action,
    status
}: {
    readonly action: ConversionTransitionAction;
    readonly status: AccommodationConversionStatus;
}): boolean {
    return CONVERSION_TRANSITIONS[action].from.includes(status);
}

/**
 * The refusal for trying an action a status does not allow. `APPLY` gets its
 * own code (`CONVERSION_NOT_ACCEPTED`, AC-18.2); every other forbidden move is a
 * stale view of the row (`CONVERSION_STALE`).
 *
 * @param action - The action that was attempted.
 * @param status - The conversion's current status.
 */
export function conversionTransitionRefusal(
    action: ConversionTransitionAction,
    status: AccommodationConversionStatus
): ServiceError {
    if (action === 'APPLY') {
        return new ServiceError(
            ServiceErrorCode.CONVERSION_NOT_ACCEPTED,
            'The conversion has not been accepted yet',
            { status },
            'CONVERSION_NOT_ACCEPTED'
        );
    }
    return new ServiceError(
        ServiceErrorCode.CONVERSION_STALE,
        `The conversion cannot ${action.toLowerCase()} from ${status}`,
        { status, action },
        'CONVERSION_STALE'
    );
}
