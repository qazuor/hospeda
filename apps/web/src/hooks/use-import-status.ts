/**
 * @file use-import-status.ts
 * @description Polling hook for the async accommodation import 202+poll flow
 * (HOS-50 / SPEC-277 R3 T-012).
 *
 * Polls `GET /api/v1/protected/accommodations/import-from-url/status` every
 * ~5s while `enabled = true` and the run has not settled. Stops automatically
 * when the run settles, the deadline expires, the component unmounts, or a
 * non-transient endpoint error occurs.
 */

import type {
    AccommodationImportAsyncStartResponse,
    AccommodationImportResponse,
    ImportFailureCode
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import { accommodationsImportApi } from '@/lib/api/endpoints-protected';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The run handle echoed back from the `202` start response. */
export type ImportRunHandle = AccommodationImportAsyncStartResponse;

/** Return shape of `useImportStatus`. */
export interface UseImportStatusResult {
    /** The finalized draft, populated only once `settled` is `true` and the run succeeded. */
    readonly draft: AccommodationImportResponse | null;
    /** Machine-readable failure, populated only once `settled` is `true` and the run failed. */
    readonly failureCode: ImportFailureCode | null;
    /** Whether the Apify run has reached a terminal state. */
    readonly settled: boolean;
    /** True while the hook is actively polling (from the first fetch until settle/error/disable). */
    readonly isPolling: boolean;
    /** Client-side stop reason, translated by the caller. */
    readonly error: 'status_endpoint_error' | 'poll_timeout' | null;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const POLL_INTERVAL_MS = 5_000;
const MAX_POLL_DURATION_MS = 3 * 60_000;

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * Polls the async accommodation import status endpoint while an Apify run
 * (started by the `202` branch of `POST .../import-from-url`) is in flight.
 *
 * @param runHandle - The run handle from the `202` response, or `null` when
 *   there's nothing to poll yet (e.g. the import hasn't started, or resolved
 *   synchronously with a `200`).
 * @param enabled - Whether polling should be active. Pass `false` until a
 *   `202` response is received.
 * @returns The finalized draft/failure once settled, a polling flag, and an
 *   error string.
 */
export function useImportStatus(
    runHandle: ImportRunHandle | null,
    enabled: boolean
): UseImportStatusResult {
    const [draft, setDraft] = useState<AccommodationImportResponse | null>(null);
    const [failureCode, setFailureCode] = useState<ImportFailureCode | null>(null);
    const [settled, setSettled] = useState(false);
    const [isPolling, setIsPolling] = useState(false);
    const [error, setError] = useState<UseImportStatusResult['error']>(null);

    useEffect(() => {
        // Also reset when the caller releases a settled handle. Waiting until
        // the next run starts lets its first render consume the old outcome.
        setSettled(false);
        setDraft(null);
        setFailureCode(null);
        setError(null);

        if (!enabled || runHandle === null) {
            setIsPolling(false);
            return;
        }

        let active = true;
        let nextPoll: ReturnType<typeof setTimeout> | undefined;
        const deadline = setTimeout(() => {
            stopPolling();
            setError('poll_timeout');
        }, MAX_POLL_DURATION_MS);

        function dispose() {
            active = false;
            clearTimeout(nextPoll);
            clearTimeout(deadline);
        }

        function stopPolling() {
            dispose();
            setIsPolling(false);
        }

        async function poll(handle: ImportRunHandle) {
            const result = await accommodationsImportApi.getStatus(handle);
            // Ignore responses from timed-out, disabled or superseded runs.
            if (!active) return;

            if (!result.ok) {
                if (result.error.status !== 0 && result.error.status !== 408) {
                    stopPolling();
                    setError('status_endpoint_error');
                    return;
                }
            } else if (result.data.settled) {
                stopPolling();
                setSettled(true);
                setDraft(result.data.draft ?? null);
                setFailureCode(result.data.failureCode ?? null);
                return;
            }

            // Retry only after this request finishes; slow responses never overlap.
            nextPoll = setTimeout(() => void poll(handle), POLL_INTERVAL_MS);
        }

        setIsPolling(true);
        void poll(runHandle);
        return dispose;
    }, [enabled, runHandle]);

    return { draft, failureCode, settled, isPolling, error };
}
