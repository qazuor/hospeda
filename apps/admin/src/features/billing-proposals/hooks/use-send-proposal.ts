import {
    CommercialProposalSendInputSchema,
    CommercialProposalSendResultSchema
} from '@repo/schemas';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { fetchApi } from '@/lib/api/client';
import { isApiError } from '@/lib/errors';
import { isProposalGone } from '../lib/proposal-errors';
import {
    createProposalSendSession,
    isProposalSendLocked,
    type ProposalSendEvent,
    type ProposalSendFields,
    type ProposalSendRequest,
    transitionProposalSendSession
} from '../lib/proposal-send-session';
import { proposalKeys } from './use-proposal-queries';

/** One instance per open dialog. Its target and complete uncertain request are frozen. */
export function useSendProposal({
    id,
    versionNumber
}: {
    readonly id: string;
    readonly versionNumber: number;
}) {
    const target = useRef({ id, versionNumber });
    const client = useQueryClient();
    const [session, setSession] = useState(() =>
        createProposalSendSession({ idempotencyKey: crypto.randomUUID() })
    );
    const current = useRef(session);
    const mutation = useMutation({
        retry: false,
        meta: { errorNotice: 'silent' },
        mutationFn: async (request: ProposalSendRequest) => {
            const { data } = await fetchApi({
                path: `/api/v1/admin/commercial-proposals/${encodeURIComponent(request.id)}/versions/${request.versionNumber}/send`,
                route: '/api/v1/admin/commercial-proposals/:id/versions/:number/send',
                method: 'POST',
                body: request.body,
                schema: CommercialProposalSendResultSchema
            });
            return data;
        }
    });
    const dispatch = (event: ProposalSendEvent) => {
        const next = transitionProposalSendSession({ session: current.current, event });
        current.current = next;
        setSession(next);
        return next;
    };
    const execute = async (event: ProposalSendEvent) => {
        const previous = current.current;
        const next = dispatch(event);
        if (next === previous || next.status !== 'sending' || !next.request) return;
        const key = next.idempotencyKey;
        mutation.reset();
        try {
            const result = await mutation.mutateAsync(next.request);
            dispatch({ type: 'result', key, result });
            void client.invalidateQueries({
                queryKey: proposalKeys.detail({ id: target.current.id })
            });
            void client.invalidateQueries({ queryKey: proposalKeys.lists() });
        } catch (error) {
            dispatch({
                type:
                    isApiError(error) && error.status >= 400 && error.status < 500
                        ? 'refused'
                        : 'uncertain',
                key
            });
            if (isProposalGone({ error })) {
                void client.resetQueries({
                    queryKey: proposalKeys.detail({ id: target.current.id })
                });
                void client.resetQueries({ queryKey: proposalKeys.lists() });
            }
        }
    };
    return {
        session,
        mayHaveLeft: session.mayHaveLeft,
        isLocked: isProposalSendLocked({ session }),
        error: mutation.error,
        send: async ({ fields }: { readonly fields: ProposalSendFields }) => {
            const parsed = CommercialProposalSendInputSchema.safeParse({
                ...fields,
                idempotencyKey: current.current.idempotencyKey
            });
            if (!parsed.success) throw parsed.error;
            const { idempotencyKey: _key, ...validated } = parsed.data;
            await execute({ type: 'send', ...target.current, fields: validated });
        },
        checkAgain: () => execute({ type: 'checkAgain' }),
        close: () => {
            if (current.current.status === 'sent') mutation.reset();
            return dispatch({ type: 'close', newKey: crypto.randomUUID() });
        },
        retry: () => {
            mutation.reset();
            return dispatch({ type: 'retry', newKey: crypto.randomUUID() });
        },
        sendAgain: ({ confirmed }: { readonly confirmed: boolean }) => {
            if (confirmed) mutation.reset();
            return dispatch({ type: 'sendAgain', newKey: crypto.randomUUID(), confirmed });
        }
    };
}
