/**
 * @file use-ai-usage.ts
 * @description Reads the monthly AI quota balances of the signed-in viewer
 * (HOS-2674). Enabled only for a signed-in viewer: a guest never reaches the
 * endpoint. A failure is swallowed into `status: 'error'` so the chat and the
 * AI search stay fully usable, and nothing raw reaches the screen.
 *
 * @module hooks/use-ai-usage
 */

import type { AiUsageResponse, AiUsageScope } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { aiUsageApi } from '@/lib/api/endpoints-protected-ai-usage';

/** Largest delay `setTimeout` accepts (2^31 - 1 ms); a longer one fires at once. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;
/** Grace after `resetsAt` so the server has crossed into the new period. */
const RESET_REFETCH_SLACK_MS = 1_000;
/** Wait before retrying when the payload still names a reset in the past. */
const STALE_RESET_RETRY_MS = 30_000;

/** Lifecycle of one usage read. */
export type AiUsageStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Input of {@link useAiUsage}. */
export interface UseAiUsageInput {
    /** `tourist` (chat + search balances) or `owner` (chat balance per vertical). */
    readonly scope: AiUsageScope;
    /** Fetch only when true (signed-in viewer, panel open). */
    readonly enabled: boolean;
}

/** Return shape of {@link useAiUsage}. */
export interface UseAiUsageResult {
    readonly status: AiUsageStatus;
    /** Last successful payload. Kept while a refresh is in flight. */
    readonly data?: AiUsageResponse;
    /** Refetches the balances. Call it after a `done` frame or a limit refusal. */
    readonly refresh: () => void;
}

/**
 * Loads `GET /protected/users/me/ai-usage` for the given scope.
 *
 * The apiClient resolves the API base URL itself, so no `apiUrl` is taken.
 *
 * @param input - {@link UseAiUsageInput}
 * @returns {@link UseAiUsageResult}
 */
export function useAiUsage({ scope, enabled }: UseAiUsageInput): UseAiUsageResult {
    const [state, setState] = useState<{
        readonly status: AiUsageStatus;
        readonly data?: AiUsageResponse;
    }>({ status: 'idle' });
    // Monotonic request id: only the latest request may write state, and an
    // unmount or a disable invalidates everything in flight.
    const requestRef = useRef(0);

    const load = useCallback(
        async ({ background }: { readonly background: boolean }) => {
            const id = ++requestRef.current;
            if (!background) setState((prev) => ({ status: 'loading', data: prev.data }));
            try {
                const result = await aiUsageApi.getMine({ scope });
                if (id !== requestRef.current) return;
                if (result.ok) {
                    setState({ status: 'ready', data: result.data });
                } else {
                    setState((prev) => ({ status: 'error', data: prev.data }));
                }
            } catch {
                if (id !== requestRef.current) return;
                setState((prev) => ({ status: 'error', data: prev.data }));
            }
        },
        [scope]
    );

    useEffect(() => {
        if (!enabled) {
            requestRef.current += 1;
            setState({ status: 'idle' });
            return;
        }
        void load({ background: false });
        return () => {
            requestRef.current += 1;
        };
    }, [enabled, load]);

    const refresh = useCallback(() => {
        if (!enabled) return;
        void load({ background: true });
    }, [enabled, load]);

    // A panel left open across the monthly reset (00:00 on the 1st, Argentina)
    // would stay exhausted: refetch once `resetsAt` passes. The timer is capped at
    // the setTimeout limit and re-armed when the reset is farther away; a tab that
    // was asleep also checks on becoming visible, because timers stall there.
    const resetsAt = state.data?.period.resetsAt;
    useEffect(() => {
        if (!enabled || resetsAt === undefined) return;
        const resetMs = Date.parse(resetsAt);
        if (Number.isNaN(resetMs)) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const arm = () => {
            const remaining = resetMs + RESET_REFETCH_SLACK_MS - Date.now();
            if (remaining <= 0) {
                // Already past: the payload is stale. Retry slowly so a server
                // that keeps answering the old period cannot spin a tight loop.
                timer = setTimeout(refresh, STALE_RESET_RETRY_MS);
                return;
            }
            if (remaining > MAX_TIMER_DELAY_MS) {
                timer = setTimeout(arm, MAX_TIMER_DELAY_MS);
                return;
            }
            timer = setTimeout(refresh, remaining);
        };
        const onVisible = () => {
            if (document.visibilityState === 'visible' && Date.now() >= resetMs) refresh();
        };
        arm();
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            if (timer !== undefined) clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [enabled, resetsAt, refresh]);

    return { status: state.status, data: state.data, refresh };
}
