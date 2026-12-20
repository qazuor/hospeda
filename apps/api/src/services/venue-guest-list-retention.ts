/**
 * Retention of venue guest-list entries (HOS-2274, owner decision 2026-11-16).
 *
 * A guest-list entry holds the guest's profile name (PII). Ninety days after the
 * OCCURRENCE date (not after the sign-up) the name is overwritten with
 * `VENUE_GUEST_LIST_ANONYMIZED_NAME` and `anonymized_at` is set. The row itself
 * stays: the venue's headcount and the event's history keep working, only the
 * person is gone.
 *
 * - Every status is covered (confirmed, checked in, no-show, cancelled), and
 *   soft-deleted rows too: they hold the same PII.
 * - Idempotent: an anonymized row (`anonymized_at` set) is never selected again,
 *   so a second run finds nothing.
 * - Batched by id through the partial retention index
 *   (`venueGuestListEntry_retention_idx`, `occurrence_date WHERE anonymized_at IS
 *   NULL`), so a backlog never holds one long lock.
 * - "Today" is the Buenos Aires calendar day, the same zone `occurrence_date`
 *   is expressed in (a venue day, not an instant).
 *
 * @module apps/api/services/venue-guest-list-retention
 */

import { getDb, venueGuestListEntries } from '@repo/db';
import {
    getVenueEventZonedNow,
    VENUE_GUEST_LIST_ANONYMIZED_NAME,
    VENUE_GUEST_LIST_RETENTION_DAYS
} from '@repo/schemas';
import { and, asc, inArray, isNull, lte } from 'drizzle-orm';

/** Rows anonymized per statement: bounded locks and memory. */
export const VENUE_GUEST_LIST_RETENTION_BATCH_SIZE = 500;

/** Safety stop so a misbehaving port can never loop forever. */
const MAX_BATCHES = 10_000;

/** Storage access, injectable so the loop is testable without a database. */
export interface VenueGuestListRetentionPorts {
    /**
     * Anonymizes up to `limit` not-yet-anonymized entries whose occurrence date is
     * on or before `cutoffDate`, and returns how many rows it changed.
     */
    readonly anonymizeBatch: (input: {
        readonly cutoffDate: string;
        readonly limit: number;
        readonly now: Date;
    }) => Promise<number>;
}

/** Input of {@link anonymizeExpiredGuestListEntries}. */
export interface AnonymizeExpiredGuestListEntriesInput {
    /** Reference instant (injectable for tests). */
    readonly now?: Date;
    /** Rows per statement (injectable for tests). */
    readonly batchSize?: number;
    /** Storage access (defaults to Drizzle). */
    readonly ports?: VenueGuestListRetentionPorts;
}

/** Output of {@link anonymizeExpiredGuestListEntries}. */
export interface AnonymizeExpiredGuestListEntriesOutput {
    /** Entries anonymized by this run. */
    readonly anonymized: number;
    /** Statements issued (the last one found fewer rows than the batch size). */
    readonly batches: number;
    /** Newest occurrence date that was eligible, `YYYY-MM-DD`. */
    readonly cutoffDate: string;
}

/**
 * The newest occurrence date whose entries are due for anonymization: the venue
 * day `retentionDays` before today. An entry is due when its occurrence date is
 * on or before this day (the occurrence date plus the retention window has
 * arrived).
 *
 * Pure: UTC arithmetic on the calendar day, never a local-time `Date` hop.
 *
 * @param input.now - Reference instant
 * @param input.retentionDays - Retention window in days (defaults to the policy constant)
 * @returns The cutoff as `YYYY-MM-DD`
 */
export function computeGuestListRetentionCutoff(input: {
    readonly now: Date;
    readonly retentionDays?: number;
}): string {
    const retentionDays = input.retentionDays ?? VENUE_GUEST_LIST_RETENTION_DAYS;
    const [year = 0, month = 1, day = 1] = getVenueEventZonedNow({ now: input.now })
        .date.split('-')
        .map(Number);
    return new Date(Date.UTC(year, month - 1, day) - retentionDays * 86_400_000)
        .toISOString()
        .slice(0, 10);
}

/** Drizzle-backed storage access. */
export function createDrizzleGuestListRetentionPorts(): VenueGuestListRetentionPorts {
    return {
        anonymizeBatch: async ({ cutoffDate, limit, now }) => {
            const db = getDb();
            const due = await db
                .select({ id: venueGuestListEntries.id })
                .from(venueGuestListEntries)
                .where(
                    and(
                        lte(venueGuestListEntries.occurrenceDate, cutoffDate),
                        isNull(venueGuestListEntries.anonymizedAt)
                    )
                )
                .orderBy(asc(venueGuestListEntries.occurrenceDate), asc(venueGuestListEntries.id))
                .limit(limit);
            if (due.length === 0) return 0;
            // The anonymized_at guard repeats on the update: a concurrent run that got to a row
            // first leaves it alone instead of being counted twice.
            const changed = await db
                .update(venueGuestListEntries)
                .set({
                    displayName: VENUE_GUEST_LIST_ANONYMIZED_NAME,
                    anonymizedAt: now,
                    updatedAt: now
                })
                .where(
                    and(
                        inArray(
                            venueGuestListEntries.id,
                            due.map((row) => row.id)
                        ),
                        isNull(venueGuestListEntries.anonymizedAt)
                    )
                )
                .returning({ id: venueGuestListEntries.id });
            return changed.length;
        }
    };
}

/**
 * Anonymizes every guest-list entry whose occurrence date is more than the
 * retention window behind.
 *
 * @param input - Optional reference instant, batch size and ports.
 * @returns How many entries were anonymized, in how many statements, and the cutoff used.
 */
export async function anonymizeExpiredGuestListEntries(
    input: AnonymizeExpiredGuestListEntriesInput = {}
): Promise<AnonymizeExpiredGuestListEntriesOutput> {
    const now = input.now ?? new Date();
    const batchSize = input.batchSize ?? VENUE_GUEST_LIST_RETENTION_BATCH_SIZE;
    const ports = input.ports ?? createDrizzleGuestListRetentionPorts();
    const cutoffDate = computeGuestListRetentionCutoff({ now });

    let anonymized = 0;
    let batches = 0;
    while (batches < MAX_BATCHES) {
        const changed = await ports.anonymizeBatch({ cutoffDate, limit: batchSize, now });
        batches++;
        anonymized += changed;
        if (changed < batchSize) break;
    }
    return { anonymized, batches, cutoffDate };
}
