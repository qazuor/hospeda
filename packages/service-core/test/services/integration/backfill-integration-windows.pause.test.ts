/**
 * HOS-2780 PR 5 (spec 7.11, AC-19): the backfill's chunk loop yields between chunks.
 *
 * The relay's translate step and the fan-out only TRY the relay lock and skip their tick
 * while a chunk holds it, so the loop sleeps between two chunks (never before the first
 * nor after the last), and not at all with a pause of 0.
 */
import { describe, expect, it, vi } from 'vitest';
import type { IntegrationBackfillWindow } from '../../../src/services/integration/backfill-integration-facts';
import {
    INTEGRATION_BACKFILL_CHUNK_PAUSE_MS,
    runIntegrationBackfillChunks
} from '../../../src/services/integration/backfill-integration-windows';

const WINDOWS: readonly IntegrationBackfillWindow[] = [
    { until: new Date('2026-02-01T00:00:00Z') },
    { from: new Date('2026-02-01T00:00:00Z'), until: new Date('2026-03-01T00:00:00Z') },
    { from: new Date('2026-03-01T00:00:00Z') }
];

describe('runIntegrationBackfillChunks', () => {
    it('defaults to a 500 ms pause', () => {
        expect(INTEGRATION_BACKFILL_CHUNK_PAUSE_MS).toBe(500);
    });

    it('runs every window in order and sleeps the pause between two chunks only', async () => {
        // Arrange
        const steps: string[] = [];
        const runChunk = vi.fn(async (window: IntegrationBackfillWindow) => {
            steps.push(`chunk:${window.from?.toISOString() ?? 'start'}`);
        });
        const sleep = vi.fn(async (ms: number) => {
            steps.push(`sleep:${ms}`);
        });

        // Act
        await runIntegrationBackfillChunks({ windows: WINDOWS, runChunk, pauseMs: 500, sleep });

        // Assert
        expect(steps).toEqual([
            'chunk:start',
            'sleep:500',
            'chunk:2026-02-01T00:00:00.000Z',
            'sleep:500',
            'chunk:2026-03-01T00:00:00.000Z'
        ]);
    });

    it('does not sleep with a pause of 0', async () => {
        // Arrange
        const sleep = vi.fn(async () => undefined);

        // Act
        await runIntegrationBackfillChunks({
            windows: WINDOWS,
            runChunk: async () => undefined,
            pauseMs: 0,
            sleep
        });

        // Assert
        expect(sleep).not.toHaveBeenCalled();
    });

    it('stops at the first failing chunk without sleeping after it', async () => {
        // Arrange
        const sleep = vi.fn(async () => undefined);
        const runChunk = vi.fn(async (window: IntegrationBackfillWindow) => {
            if (window.from) throw new Error('chunk failed');
        });

        // Act
        const run = runIntegrationBackfillChunks({ windows: WINDOWS, runChunk, pauseMs: 5, sleep });

        // Assert
        await expect(run).rejects.toThrow('chunk failed');
        expect(runChunk).toHaveBeenCalledTimes(2);
        expect(sleep).toHaveBeenCalledTimes(1);
    });
});
