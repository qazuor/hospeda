/**
 * @module services/commercial-proposal/proposal-send-status
 *
 * How the stored row of a proposal email reads (HOS-3250, spec section 13.2).
 * Proposal sends store reservations and skips as `failed` with an `error_message` marker.
 * The group-mail-only pending states do not establish a proposal delivery outcome.
 */

import { type CommercialProposalSendStatus, DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { DIRECT_EMAIL_PENDING_MARKER } from '../direct-email/direct-email-send.helpers.js';

/**
 * `error_message` of a row whose email was skipped because the address is not in
 * the allowlist of a non-production environment.
 */
export const PROPOSAL_SEND_SKIPPED_MARKER = 'recipient_not_allowlisted';

/** Input of {@link resolveProposalSendStatus}. */
export interface ResolveProposalSendStatusInput {
    readonly status: DirectEmailRecipientStatusEnum;
    readonly errorMessage: string | null;
}

/**
 * Maps a recipient row to the status of the proposal send. A row still reserved
 * reads `unknown`, never `failed`: the email may have left (AC-3.9).
 *
 * @param input - Stored status and error message
 * @returns The status of the send
 */
export function resolveProposalSendStatus({
    status,
    errorMessage
}: ResolveProposalSendStatusInput): CommercialProposalSendStatus {
    if (
        status === DirectEmailRecipientStatusEnum.PENDING ||
        status === DirectEmailRecipientStatusEnum.SENDING ||
        status === DirectEmailRecipientStatusEnum.NOT_SENT
    )
        return 'unknown';
    if (status === DirectEmailRecipientStatusEnum.FAILED) {
        if (errorMessage === DIRECT_EMAIL_PENDING_MARKER) return 'unknown';
        if (errorMessage === PROPOSAL_SEND_SKIPPED_MARKER) return 'skipped';
    }
    return status;
}
