/**
 * @file useModerationDecision.ts
 * @description Sends the decisions of a moderation queue and keeps the queue up to date.
 */

import { MODERATION_ALREADY_RESOLVED_REASON } from '@repo/schemas';
import { type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { contractErrorMessage, isApiContractError, readApiRefusal } from '@/lib/errors';
import type {
    ModerationDecisionInput,
    ModerationNotice,
    ModerationOutcome,
    ModerationQueueItem
} from '../types';

/** Input for {@link useModerationDecision}. */
export interface UseModerationDecisionInput<TItem extends ModerationQueueItem> {
    /**
     * Sends the decision. It has to send the state the card shows as `expectedState`: without
     * it the API does not detect that another person resolved the item first.
     */
    readonly mutationFn: (input: ModerationDecisionInput<TItem>) => Promise<unknown>;
    /** Key of the queue, without the page: every page refreshes after a decision. */
    readonly queryKey: QueryKey;
    /** Queue-specific copy for a refusal reason, when the generic failure is insufficient. */
    readonly refusalMessage?: (reason: string) => string | undefined;
}

/**
 * Decides over the items of a queue. After a saved decision, and also when another person
 * had already resolved the item, it refreshes the queue.
 *
 * @param input - See {@link UseModerationDecisionInput}.
 * @returns `onDecide`, `busyIds` and `notice`, to pass as they are to `ModerationQueue`. An
 *   item is busy until its queue finishes refreshing, so it cannot be decided twice.
 */
export function useModerationDecision<TItem extends ModerationQueueItem>({
    mutationFn,
    queryKey,
    refusalMessage
}: UseModerationDecisionInput<TItem>) {
    const queryClient = useQueryClient();
    const { t } = useTranslations();
    const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
    const [notice, setNotice] = useState<ModerationNotice | null>(null);
    const [failureMessage, setFailureMessage] = useState<string>();
    const { mutateAsync } = useMutation({ mutationFn, meta: { errorNotice: 'silent' } });

    function release(id: string): void {
        setBusyIds((current) => new Set([...current].filter((busyId) => busyId !== id)));
    }

    async function refresh(id: string): Promise<void> {
        try {
            await queryClient.invalidateQueries({ queryKey });
        } finally {
            release(id);
        }
    }

    async function onDecide(input: ModerationDecisionInput<TItem>): Promise<ModerationOutcome> {
        const { id } = input.item;
        setNotice(null);
        setFailureMessage(undefined);
        setBusyIds((current) => new Set([...current, id]));
        try {
            await mutateAsync(input);
        } catch (error) {
            if (isApiContractError(error)) {
                // It may have been saved: say so and read the queue again.
                setFailureMessage(contractErrorMessage({ error, t }));
                setNotice('failed');
                void refresh(id);
                return 'failed';
            }
            const reason = readApiRefusal(error)?.reason;
            if (reason !== MODERATION_ALREADY_RESOLVED_REASON) {
                setFailureMessage(reason ? refusalMessage?.(reason) : undefined);
                setNotice('failed');
                release(id);
                return 'failed';
            }
            setNotice('conflict');
            void refresh(id);
            return 'conflict';
        }
        setNotice(input.decision);
        void refresh(id);
        return 'resolved';
    }

    return { onDecide, busyIds, notice, failureMessage };
}
