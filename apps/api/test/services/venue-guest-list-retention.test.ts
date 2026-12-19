/**
 * Retention of guest-list entries (HOS-2274): the cutoff is the venue day 90 days
 * back, every status is anonymized, a second run changes nothing and the loop
 * drains a backlog in batches. The storage is an in-memory fake with the same
 * contract as the Drizzle port (`occurrence_date <= cutoff AND anonymized_at IS NULL`).
 */

import { VENUE_GUEST_LIST_ANONYMIZED_NAME, VENUE_GUEST_LIST_RETENTION_DAYS } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    anonymizeExpiredGuestListEntries,
    computeGuestListRetentionCutoff,
    type VenueGuestListRetentionPorts
} from '../../src/services/venue-guest-list-retention';

interface Row {
    id: string;
    occurrenceDate: string;
    status: string;
    displayName: string;
    anonymizedAt: Date | null;
}

function fakePorts(rows: Row[]): VenueGuestListRetentionPorts {
    return {
        anonymizeBatch: async ({ cutoffDate, limit, now }) => {
            const due = rows
                .filter((row) => row.occurrenceDate <= cutoffDate && row.anonymizedAt === null)
                .sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate))
                .slice(0, limit);
            for (const row of due) {
                row.displayName = VENUE_GUEST_LIST_ANONYMIZED_NAME;
                row.anonymizedAt = now;
            }
            return due.length;
        }
    };
}

const entry = (id: string, occurrenceDate: string, status = 'CONFIRMED'): Row => ({
    id,
    occurrenceDate,
    status,
    displayName: `Guest ${id}`,
    anonymizedAt: null
});

// 2026-12-19 is Saturday; 90 days before is 2026-09-20.
const NOW = new Date('2026-12-19T15:00:00.000Z');

describe('computeGuestListRetentionCutoff', () => {
    it('is the venue day exactly the retention window behind', () => {
        expect(VENUE_GUEST_LIST_RETENTION_DAYS).toBe(90);
        expect(computeGuestListRetentionCutoff({ now: NOW })).toBe('2026-09-20');
    });

    it('uses the Buenos Aires day, not the UTC day, around midnight', () => {
        // 01:00 UTC on the 19th is still the 18th in Buenos Aires (UTC-3).
        expect(computeGuestListRetentionCutoff({ now: new Date('2026-12-19T01:00:00.000Z') })).toBe(
            '2026-09-19'
        );
    });

    it('crosses year boundaries and honors a custom window', () => {
        expect(
            computeGuestListRetentionCutoff({
                now: new Date('2027-01-10T15:00:00.000Z'),
                retentionDays: 10
            })
        ).toBe('2026-12-31');
    });
});

describe('anonymizeExpiredGuestListEntries', () => {
    it('anonymizes only entries on or before the cutoff, whatever their status', async () => {
        const rows = [
            entry('a', '2026-09-20'),
            entry('b', '2026-08-01', 'CHECKED_IN'),
            entry('c', '2026-07-01', 'CANCELLED'),
            entry('d', '2026-09-21'),
            entry('e', '2026-12-25')
        ];

        const result = await anonymizeExpiredGuestListEntries({ now: NOW, ports: fakePorts(rows) });

        expect(result).toMatchObject({ anonymized: 3, cutoffDate: '2026-09-20' });
        expect(rows.filter((row) => row.anonymizedAt !== null).map((row) => row.id)).toEqual([
            'a',
            'b',
            'c'
        ]);
        expect(rows.find((row) => row.id === 'a')?.displayName).toBe(
            VENUE_GUEST_LIST_ANONYMIZED_NAME
        );
        expect(rows.find((row) => row.id === 'd')?.displayName).toBe('Guest d');
        expect(rows.find((row) => row.id === 'e')?.anonymizedAt).toBeNull();
    });

    it('is idempotent: a second run anonymizes nothing', async () => {
        const rows = [entry('a', '2026-01-01'), entry('b', '2026-02-01')];
        const ports = fakePorts(rows);
        await anonymizeExpiredGuestListEntries({ now: NOW, ports });
        const firstStamp = rows[0]?.anonymizedAt;

        const second = await anonymizeExpiredGuestListEntries({
            now: new Date('2026-12-20T15:00:00.000Z'),
            ports
        });

        expect(second.anonymized).toBe(0);
        expect(rows[0]?.anonymizedAt).toBe(firstStamp);
    });

    it('drains a backlog in batches and stops on the first short batch', async () => {
        const rows = Array.from({ length: 7 }, (_, i) => entry(`r${i}`, '2026-01-01'));
        const spy = vi.fn(fakePorts(rows).anonymizeBatch);

        const result = await anonymizeExpiredGuestListEntries({
            now: NOW,
            batchSize: 3,
            ports: { anonymizeBatch: spy }
        });

        expect(result).toMatchObject({ anonymized: 7, batches: 3 });
        expect(spy).toHaveBeenCalledTimes(3);
        expect(spy).toHaveBeenCalledWith({ cutoffDate: '2026-09-20', limit: 3, now: NOW });
    });

    it('does one statement and reports zero when nothing is due', async () => {
        const rows = [entry('a', '2026-12-30')];

        const result = await anonymizeExpiredGuestListEntries({ now: NOW, ports: fakePorts(rows) });

        expect(result).toMatchObject({ anonymized: 0, batches: 1 });
    });
});
