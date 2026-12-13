/**
 * HOS-2780 PR 5 (spec 7.11): the in-process background runner of the admin backfill.
 * One run at a time per runner; a second start while one runs is refused with the
 * holder's id; the slot frees when the run ends, whether it succeeded or threw; the
 * outcome reaches `onSettled`, and a throwing `onSettled` never rejects `completion`.
 */
import type { IntegrationBackfillReport } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    createIntegrationBackfillRunner,
    type IntegrationBackfillRunOutcome
} from '../../../src/services/integration/integration-backfill-runner';

const REPORT: IntegrationBackfillReport = {
    clientId: '7f1c1b8e-4c4f-4b55-9a3a-1d2b3c4d5e6f',
    dryRun: false,
    facts: 1,
    inserted: 1,
    skipped: 0,
    quarantined: 0,
    deferred: 0,
    byType: [{ type: 'user.created', inserted: 1, skipped: 0 }],
    failures: []
};

/** A promise and the function that resolves it. */
function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe('integration backfill runner', () => {
    it('runs one at a time, refuses a second start with the holder id, and frees the slot at the end', async () => {
        // Arrange
        const ids = ['run-1', 'run-2'];
        const runner = createIntegrationBackfillRunner({ newRunId: () => ids.shift() ?? 'x' });
        const gate = deferred<IntegrationBackfillReport>();
        const outcomes: IntegrationBackfillRunOutcome[] = [];

        // Act
        const first = runner.start({
            execute: () => gate.promise,
            onSettled: (outcome) => outcomes.push(outcome)
        });
        const second = runner.start({
            execute: async () => REPORT,
            onSettled: (outcome) => outcomes.push(outcome)
        });
        const runningId = runner.currentRunId();
        gate.resolve(REPORT);
        if (first.started) await first.completion;
        const third = runner.start({
            execute: async () => REPORT,
            onSettled: (outcome) => outcomes.push(outcome)
        });
        if (third.started) await third.completion;

        // Assert
        expect(first).toMatchObject({ started: true, runId: 'run-1' });
        expect(second).toEqual({ started: false, holderRunId: 'run-1' });
        expect(runningId).toBe('run-1');
        expect(third).toMatchObject({ started: true, runId: 'run-2' });
        expect(outcomes).toEqual([
            { runId: 'run-1', ok: true, report: REPORT },
            { runId: 'run-2', ok: true, report: REPORT }
        ]);
        expect(runner.currentRunId()).toBeNull();
    });

    it('reports a thrown run as failed and frees the slot; a throwing onSettled never rejects', async () => {
        // Arrange
        const runner = createIntegrationBackfillRunner();
        const failure = new Error('boom');
        const onSettled = vi.fn(() => {
            throw new Error('reporting broke');
        });

        // Act
        const decision = runner.start({
            execute: async () => {
                throw failure;
            },
            onSettled
        });
        if (decision.started) await expect(decision.completion).resolves.toBeUndefined();

        // Assert
        expect(onSettled).toHaveBeenCalledWith(
            expect.objectContaining({ ok: false, error: failure })
        );
        expect(runner.currentRunId()).toBeNull();
    });
});
