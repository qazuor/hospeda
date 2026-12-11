import { describe, expect, it } from 'vitest';
import { computeUncoveredDays, reopenGapsFromEvents } from '../../src/trial/trial-uncovered-days';

const DAY = 86_400_000;

describe('HOS-2966 trial uncovered days', () => {
    it('sums the expired gap of every reopen and ignores negative gaps', () => {
        const base = new Date('2026-10-01T00:00:00.000Z');
        const { uncoveredDays } = computeUncoveredDays({
            reopens: [
                { previousEndsAt: base, reopenedAt: new Date(base.getTime() + 4 * DAY) },
                { previousEndsAt: base, reopenedAt: new Date(base.getTime() - DAY) }
            ]
        });
        expect(uncoveredDays).toBe(4);
    });

    it('reads gaps only from trial.reopened events with a valid endsAt', () => {
        const occurredAt = new Date('2026-10-10T00:00:00.000Z');
        const gaps = reopenGapsFromEvents({
            events: [
                {
                    eventType: 'trial.reopened',
                    changes: [{ field: 'endsAt', old: '2026-10-05T00:00:00.000Z' }],
                    occurredAt
                },
                {
                    eventType: 'trial.reopened',
                    changes: [{ field: 'endsAt', old: 'bad' }],
                    occurredAt
                },
                {
                    eventType: 'trial.extended',
                    changes: [{ field: 'endsAt', old: '2026-10-05T00:00:00.000Z' }],
                    occurredAt
                }
            ]
        });
        expect(gaps).toEqual([
            { previousEndsAt: new Date('2026-10-05T00:00:00.000Z'), reopenedAt: occurredAt }
        ]);
    });
});
