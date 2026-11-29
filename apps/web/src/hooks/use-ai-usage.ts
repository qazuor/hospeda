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

    return { status: state.status, data: state.data, refresh };
}
