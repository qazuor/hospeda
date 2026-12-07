/**
 * The in-process background runner of the admin "Carga histórica" (HOS-2780 spec 7.11).
 *
 * A real backfill can take minutes. Run inside the HTTP request it would outlive
 * Cloudflare's 100-second limit (the browser gets a 524 and the report is lost), so the
 * admin route starts it here and answers 202 at once. The run itself is chunked
 * (`runIntegrationBackfill`): each chunk holds the relay lock until it commits, then
 * the run waits 500 ms with the lock released before the next chunk takes it. The
 * relay's translate step and the fan-out only TRY the lock, so they skip any tick that
 * starts while a chunk runs and get the lock in the gap between chunks; live push
 * slows down during the run but does not stop. An account closure waits for the lock,
 * so it runs at the latest after the chunk in progress.
 *
 * One run at a time PER PROCESS, guarded by an in-memory flag: a second start while one
 * runs is refused (the route answers 409). The flag does not cross processes or
 * restarts, and a run is lost if the process stops; that is acceptable because the
 * backfill is idempotent (a rerun inserts only what is missing). For large loads the
 * script (`pnpm integrations:backfill`) is the recommended path: it runs in its own
 * process and prints the report.
 *
 * @module services/integration/integration-backfill-runner
 */

import { randomUUID } from 'node:crypto';
import type { IntegrationBackfillReport } from '@repo/schemas';

/** How a background run ended. */
export type IntegrationBackfillRunOutcome =
    | { readonly runId: string; readonly ok: true; readonly report: IntegrationBackfillReport }
    | { readonly runId: string; readonly ok: false; readonly error: unknown };

/** Answer of {@link IntegrationBackfillRunner.start}. */
export type IntegrationBackfillStartDecision =
    | { readonly started: true; readonly runId: string; readonly completion: Promise<void> }
    | { readonly started: false; readonly holderRunId: string };

/** The background runner. */
export interface IntegrationBackfillRunner {
    /**
     * Starts `execute` in the background unless a run is already going on. The
     * returned `completion` settles once `onSettled` has run; it never rejects.
     */
    readonly start: (input: {
        readonly execute: () => Promise<IntegrationBackfillReport>;
        readonly onSettled: (outcome: IntegrationBackfillRunOutcome) => void;
    }) => IntegrationBackfillStartDecision;
    /** The id of the run going on, or null. */
    readonly currentRunId: () => string | null;
}

/**
 * Builds a runner with its own in-memory flag (one per process in production; tests
 * build their own).
 *
 * @param input - Optional run id generator.
 * @returns The runner.
 */
export function createIntegrationBackfillRunner(
    input: { readonly newRunId?: () => string } = {}
): IntegrationBackfillRunner {
    const newRunId = input.newRunId ?? randomUUID;
    let running: string | null = null;
    return {
        currentRunId: () => running,
        start: ({ execute, onSettled }) => {
            if (running !== null) return { started: false, holderRunId: running };
            const runId = newRunId();
            running = runId;
            const settle = (outcome: IntegrationBackfillRunOutcome) => {
                running = null;
                try {
                    onSettled(outcome);
                } catch {
                    // Reporting must never turn into an unhandled rejection.
                }
            };
            const completion = (async () => {
                try {
                    settle({ runId, ok: true, report: await execute() });
                } catch (error) {
                    settle({ runId, ok: false, error });
                }
            })();
            return { started: true, runId, completion };
        }
    };
}

/** The API process's runner. */
export const integrationBackfillRunner = createIntegrationBackfillRunner();
