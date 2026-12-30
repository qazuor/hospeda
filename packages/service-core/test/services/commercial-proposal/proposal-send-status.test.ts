import { DirectEmailRecipientStatusEnum as Stored } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    PROPOSAL_SEND_SKIPPED_MARKER,
    resolveProposalSendStatus
} from '../../../src/services/commercial-proposal/proposal-send-status.js';
import { DIRECT_EMAIL_PENDING_MARKER } from '../../../src/services/direct-email/direct-email-send.helpers.js';

describe('resolveProposalSendStatus (HOS-3272)', () => {
    it.each([
        ['a group-only pending row', Stored.PENDING, null, 'unknown'],
        ['a group-only sending row', Stored.SENDING, null, 'unknown'],
        ['a group-only not-sent row', Stored.NOT_SENT, null, 'unknown'],
        ['a pending row', Stored.FAILED, DIRECT_EMAIL_PENDING_MARKER, 'unknown'],
        ['a not allowlisted row', Stored.FAILED, PROPOSAL_SEND_SKIPPED_MARKER, 'skipped'],
        ['a provider failure', Stored.FAILED, 'invalid sender', 'failed'],
        ['a failure without text', Stored.FAILED, null, 'failed'],
        ['a suppressed address', Stored.SUPPRESSED, null, 'suppressed'],
        ['a sent row', Stored.SENT, null, 'sent'],
        ['a delivered webhook', Stored.DELIVERED, null, 'delivered'],
        ['an opened webhook', Stored.OPENED, null, 'opened'],
        ['a bounced webhook', Stored.BOUNCED, 'pending', 'bounced']
    ])('reads %s (AC-3.9, AC-3.10)', (_case, status, errorMessage, expected) => {
        expect(resolveProposalSendStatus({ status, errorMessage })).toBe(expected);
    });

    it('writes the skipped marker the sender will use', () => {
        expect(PROPOSAL_SEND_SKIPPED_MARKER).toBe('recipient_not_allowlisted');
    });
});
