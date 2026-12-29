import type { CommercialProposalSendInput, CommercialProposalSendResult } from '@repo/schemas';

/** Editable email content. The session, not the form, owns the idempotency key. */
export type ProposalSendFields = Omit<CommercialProposalSendInput, 'idempotencyKey'>;

/** An immutable attempt, including the proposal and version it was prepared for. */
export interface ProposalSendRequest {
    readonly id: string;
    readonly versionNumber: number;
    readonly body: CommercialProposalSendInput;
}

/** One dialog session. An uncertain attempt retains its complete request. */
export interface ProposalSendSession {
    readonly status: 'editing' | 'sending' | CommercialProposalSendResult['status'];
    readonly idempotencyKey: string;
    readonly request: ProposalSendRequest | null;
    readonly error: string | null;
    readonly mayHaveLeft: boolean;
}

/** Explicit events accepted by the send session reducer. */
export type ProposalSendEvent =
    | {
          readonly type: 'send';
          readonly id: string;
          readonly versionNumber: number;
          readonly fields: ProposalSendFields;
      }
    | {
          readonly type: 'result';
          readonly key: string;
          readonly result: CommercialProposalSendResult;
      }
    | { readonly type: 'uncertain'; readonly key: string }
    | { readonly type: 'refused'; readonly key: string }
    | { readonly type: 'checkAgain' }
    | { readonly type: 'close'; readonly newKey: string }
    | { readonly type: 'retry'; readonly newKey: string }
    | { readonly type: 'sendAgain'; readonly newKey: string; readonly confirmed: boolean };

/** Creates an editable session with a key supplied by its caller. */
export function createProposalSendSession({
    idempotencyKey
}: {
    readonly idempotencyKey: string;
}): ProposalSendSession {
    return { status: 'editing', idempotencyKey, request: null, error: null, mayHaveLeft: false };
}

/** Pure transition table. Invalid events are ignored, including stale network responses. */
export function transitionProposalSendSession({
    session,
    event
}: {
    readonly session: ProposalSendSession;
    readonly event: ProposalSendEvent;
}): ProposalSendSession {
    switch (event.type) {
        case 'close':
            return session.status === 'sent' && event.newKey !== session.idempotencyKey
                ? createProposalSendSession({ idempotencyKey: event.newKey })
                : session;
        case 'send':
            if (session.status !== 'editing') return session;
            return {
                ...session,
                status: 'sending',
                error: null,
                request: {
                    id: event.id,
                    versionNumber: event.versionNumber,
                    body: {
                        ...structuredClone(event.fields),
                        idempotencyKey: session.idempotencyKey
                    }
                }
            };
        case 'checkAgain':
            return session.status === 'unknown' && session.request
                ? { ...session, status: 'sending', error: null }
                : session;
        case 'retry':
            return (session.status === 'failed' ||
                session.status === 'suppressed' ||
                session.status === 'skipped') &&
                event.newKey !== session.idempotencyKey
                ? createProposalSendSession({ idempotencyKey: event.newKey })
                : session;
        case 'sendAgain':
            return session.status === 'unknown' &&
                event.confirmed &&
                event.newKey !== session.idempotencyKey
                ? createProposalSendSession({ idempotencyKey: event.newKey })
                : session;
        case 'result':
            return session.status === 'sending' && event.key === session.idempotencyKey
                ? {
                      ...session,
                      status: event.result.status,
                      error: event.result.error,
                      mayHaveLeft: event.result.status === 'unknown'
                  }
                : session;
        case 'uncertain':
            return session.status === 'sending' && event.key === session.idempotencyKey
                ? { ...session, status: 'unknown', mayHaveLeft: true }
                : session;
        case 'refused':
            // A refusal says nothing about an earlier uncertain attempt with this key.
            return session.status === 'sending' && event.key === session.idempotencyKey
                ? session.mayHaveLeft
                    ? { ...session, status: 'unknown' }
                    : { ...session, status: 'editing', request: null }
                : session;
    }
}

/** Whether the content fields must stay frozen. */
export function isProposalSendLocked({
    session
}: {
    readonly session: ProposalSendSession;
}): boolean {
    return session.status !== 'editing';
}
