import { describe, expect, it } from 'vitest';
import {
    createProposalSendSession,
    isProposalSendLocked,
    type ProposalSendSession,
    transitionProposalSendSession as transition
} from '@/features/billing-proposals/lib/proposal-send-session';

const fields = {
    to: 'ana@example.test',
    subject: 'Proposal',
    bodyJson: {
        type: 'doc' as const,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
    }
};
const initial = createProposalSendSession({ idempotencyKey: 'key-1' });
const sending = transition({
    session: initial,
    event: { type: 'send', id: 'proposal', versionNumber: 3, fields }
});
const unknown = transition({ session: sending, event: { type: 'uncertain', key: 'key-1' } });

describe('proposal send session', () => {
    it('freezes the complete request and reuses it verbatim after uncertainty', () => {
        expect(unknown.status).toBe('unknown');
        expect(isProposalSendLocked({ session: unknown })).toBe(true);
        expect(
            transition({
                session: unknown,
                event: {
                    type: 'send',
                    id: 'other',
                    versionNumber: 4,
                    fields: { ...fields, to: 'other@example.test' }
                }
            })
        ).toBe(unknown);
        const checking = transition({ session: unknown, event: { type: 'checkAgain' } });
        expect(checking.request).toBe(sending.request);
        expect(checking.idempotencyKey).toBe('key-1');
        expect(checking.status).toBe('sending');
    });
    it('only rotates a failed key on explicit retry', () => {
        const failed = transition({
            session: sending,
            event: {
                type: 'result',
                key: 'key-1',
                result: { status: 'failed', error: 'Unavailable' }
            }
        });
        expect(failed.idempotencyKey).toBe('key-1');
        const retry = transition({ session: failed, event: { type: 'retry', newKey: 'key-2' } });
        expect(retry).toEqual({
            status: 'editing',
            idempotencyKey: 'key-2',
            request: null,
            error: null,
            mayHaveLeft: false
        });
    });
    it('requires confirmation to rotate an uncertain key', () => {
        expect(
            transition({
                session: unknown,
                event: { type: 'sendAgain', newKey: 'key-2', confirmed: false }
            })
        ).toBe(unknown);
        expect(
            transition({
                session: unknown,
                event: { type: 'sendAgain', newKey: 'key-2', confirmed: true }
            }).idempotencyKey
        ).toBe('key-2');
        expect(transition({ session: unknown, event: { type: 'retry', newKey: 'key-2' } })).toBe(
            unknown
        );
    });
    it('keeps the unused key after a 4xx refusal', () => {
        const refused = transition({ session: sending, event: { type: 'refused', key: 'key-1' } });
        expect(refused.status).toBe('editing');
        expect(refused.idempotencyKey).toBe('key-1');
        expect(isProposalSendLocked({ session: refused })).toBe(false);
    });
    it.each([
        'uncertain',
        'result'
    ] as const)('retains uncertainty from %s through repeated refusals', (type) => {
        let session = transition({
            session: sending,
            event:
                type === 'uncertain'
                    ? { type, key: 'key-1' }
                    : { type, key: 'key-1', result: { status: 'unknown', error: null } }
        });
        for (let attempt = 0; attempt < 3; attempt++) {
            session = transition({ session, event: { type: 'checkAgain' } });
            expect(session.mayHaveLeft).toBe(true);
            session = transition({ session, event: { type: 'refused', key: 'key-1' } });
            expect(session.status).toBe('unknown');
            expect(session.request).toBe(sending.request);
            expect(isProposalSendLocked({ session })).toBe(true);
        }
        const fresh = transition({
            session,
            event: { type: 'sendAgain', newKey: 'key-2', confirmed: true }
        });
        expect(fresh.mayHaveLeft).toBe(false);
    });
    it.each([
        'editing',
        'sending',
        'sent',
        'failed',
        'suppressed',
        'skipped',
        'unknown'
    ] as const)('rejects inappropriate key rotation in %s', (status) => {
        const session: ProposalSendSession = { ...sending, status };
        if (status !== 'failed' && status !== 'suppressed' && status !== 'skipped')
            expect(transition({ session, event: { type: 'retry', newKey: 'key-2' } })).toBe(
                session
            );
        if (status !== 'unknown')
            expect(
                transition({
                    session,
                    event: { type: 'sendAgain', newKey: 'key-2', confirmed: true }
                })
            ).toBe(session);
        if (status !== 'unknown')
            expect(transition({ session, event: { type: 'checkAgain' } })).toBe(session);
    });
    it.each([
        'sent',
        'failed',
        'suppressed',
        'skipped',
        'unknown'
    ] as const)('records %s without changing the key', (status) => {
        const next = transition({
            session: sending,
            event: { type: 'result', key: 'key-1', result: { status, error: null } }
        });
        expect(next.status).toBe(status);
        expect(next.idempotencyKey).toBe('key-1');
        expect(next.request).toBe(sending.request);
    });
    it('ignores a late response from a different attempt', () => {
        expect(
            transition({
                session: sending,
                event: { type: 'result', key: 'old-key', result: { status: 'sent', error: null } }
            })
        ).toBe(sending);
    });
});
