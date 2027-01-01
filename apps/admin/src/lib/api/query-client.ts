/**
 * @file query-client.ts
 * @description The TanStack Query client of the panel, and the single place that hears every
 * failure: it tells the person (HOS-3907) and reports to Sentry (HOS-3919).
 */

import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import {
    isApiContractError,
    isApiError,
    isNetworkError,
    reportApiError,
    reportError,
    reportNetworkError,
    showErrorToast
} from '@/lib/errors';

/** On the server there is nobody to tell and no Sentry of the browser. */
const isServer = (): boolean => typeof window === 'undefined';

/**
 * Hands a failed request to the reporter, which leaves out the 4xx, the cancelled ones and
 * whatever it already reported. A failure that is not of a request is not reported here.
 */
function reportRequestFailure(error: unknown): void {
    if (isServer()) return;
    if (isApiContractError(error)) reportError({ error });
    else if (isApiError(error)) reportApiError(error);
    else if (isNetworkError(error)) reportNetworkError(error);
}

/**
 * Creates the query client of the panel. Call it inside a `useState` lazy initializer: on the
 * server each request needs its own, or the cache of one leaks into another.
 *
 * Every mutation that fails raises a notice, unless it declares
 * `meta: { errorNotice: 'silent' }` because its screen already shows the error. The rule never
 * guesses whether another notice appeared: with two failures at once, that would hide one.
 *
 * @returns A new client with an empty cache
 */
export function createAdminQueryClient(): QueryClient {
    const client = new QueryClient({
        // Runs once per failed fetch, after the last retry.
        queryCache: new QueryCache({ onError: reportRequestFailure }),
        mutationCache: new MutationCache({
            onError: (error, _variables, _context, mutation) => {
                reportRequestFailure(error);
                // The write may have succeeded. Refresh active reads, never the write itself.
                if (isApiContractError(error)) void client.invalidateQueries();
                if (isServer() || mutation.meta?.errorNotice === 'silent') return;
                // The client lives above `ToastProvider`, so this goes through the module
                // bridge. `showErrorToast` skips the cancelled requests.
                showErrorToast({ error, report: false });
            }
        }),
        defaultOptions: {
            queries: {
                staleTime: 5 * 60 * 1000, // 5 minutes - data considered fresh
                gcTime: 30 * 60 * 1000, // 30 minutes - cache garbage collection time
                retry: (failureCount, error) => {
                    if (isApiContractError(error)) return false;
                    // Skip retries on any response that carries a status code.
                    // 4xx (including 429 rate-limit) and 5xx will not succeed on
                    // retry in this admin: 4xx is permanent per the request, and
                    // most 5xx are schema-mismatch responses that retrying just
                    // amplifies (SPEC-117
                    // M-2 — every API failure used to produce 4 visible network
                    // entries). Only retry genuine network failures (no status).
                    if (error instanceof Error && 'status' in error) {
                        const status = (error as { status: number }).status;
                        if (typeof status === 'number' && status >= 400) {
                            return false;
                        }
                    }
                    // Network errors / unknown shape: retry up to 2 times.
                    return failureCount < 2;
                },
                refetchOnWindowFocus: false // Avoid unnecessary refetches
            },
            mutations: {
                retry: false // Don't retry mutations by default
            }
        }
    });
    return client;
}
