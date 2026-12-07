/**
 * HOS-2780 PR 5 (spec 7.11, AC-19): the pure chunk helpers of the historical backfill.
 *
 * - Windows are ascending, half-open, about `chunkSize` instants each, the first and
 *   the last unbounded.
 * - A draft dated before its window's start is counted per type; none without a start.
 */
import { describe, expect, it } from 'vitest';
import {
    countIntegrationDraftsBeforeWindow,
    planIntegrationBackfillWindows
} from '../../../src/services/integration/backfill-integration-windows';

const at = (iso: string) => new Date(iso);

describe('planIntegrationBackfillWindows', () => {
    it('cuts one unbounded window when there are no more instants than the chunk size', () => {
        // Arrange
        const instants = [at('2026-01-01T00:00:00Z'), at('2026-02-01T00:00:00Z')];

        // Act
        const windows = planIntegrationBackfillWindows({ instants, chunkSize: 2 });

        // Assert
        expect(windows).toEqual([{}]);
    });

    it('cuts ascending half-open windows of about chunkSize instants, skipping repeated bounds', () => {
        // Arrange: unsorted, with a repeated instant.
        const instants = [
            at('2026-03-01T00:00:00Z'),
            at('2026-01-01T00:00:00Z'),
            at('2026-02-01T00:00:00Z'),
            at('2026-02-01T00:00:00Z')
        ];

        // Act
        const windows = planIntegrationBackfillWindows({ instants, chunkSize: 1 });

        // Assert
        expect(windows).toEqual([
            { until: at('2026-02-01T00:00:00Z') },
            { from: at('2026-02-01T00:00:00Z'), until: at('2026-03-01T00:00:00Z') },
            { from: at('2026-03-01T00:00:00Z') }
        ]);
    });
});

describe('countIntegrationDraftsBeforeWindow', () => {
    const drafts = [
        { draft: { type: 'trial.ended' as const, occurredAt: at('2026-01-01T00:00:00Z') } },
        { draft: { type: 'trial.ended' as const, occurredAt: at('2026-01-02T00:00:00Z') } },
        { draft: { type: 'user.created' as const, occurredAt: at('2026-02-01T00:00:00Z') } },
        { draft: { type: 'user.created' as const, occurredAt: at('2026-03-01T00:00:00Z') } }
    ];

    it('counts per type the drafts dated before the window start (the start itself is inside)', () => {
        // Act
        const counts = countIntegrationDraftsBeforeWindow({
            drafts,
            from: at('2026-02-01T00:00:00Z')
        });

        // Assert
        expect(Object.fromEntries(counts)).toEqual({ 'trial.ended': 2 });
    });

    it('counts nothing for a window without a start', () => {
        // Act
        const counts = countIntegrationDraftsBeforeWindow({ drafts });

        // Assert
        expect(counts.size).toBe(0);
    });
});
