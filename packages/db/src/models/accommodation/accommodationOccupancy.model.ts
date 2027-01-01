import type { AccommodationOccupancy, CalendarEventScopeEnum } from '@repo/schemas';
import { OccupancySourceEnum } from '@repo/schemas';
import { and, asc, eq, gte, inArray, lt, notExists, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { withTransaction } from '../../client.ts';
import { accommodationCalendarSync } from '../../schemas/accommodation/accommodationCalendarSync.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * Model for the `accommodation_occupancy` table (HOS-43 Phase 1).
 *
 * Extends `BaseModelImpl` for the generic CRUD surface (used sparingly here —
 * most callers should go through the dedicated methods below, which encode
 * the range/idempotency/source semantics the spec requires) plus five
 * domain-specific query methods:
 *
 * - {@link findByAccommodationAndRange} — half-open date range read, backs
 *   the `GET .../occupancy?from&to` endpoints.
 * - {@link findByAccommodation} — full occupancy list, backs the host
 *   calendar UI.
 * - {@link batchUpsertManual} — idempotent bulk insert of `MANUAL` rows,
 *   backs `PATCH .../occupancy/batch` with `isBlocked: true`.
 * - {@link deleteManualByDate} / {@link deleteManualByDates} — delete ONLY
 *   `MANUAL` rows, so sync-sourced rows (Phase 2/3) are never removable by
 *   the manual toggle UI.
 *
 * HOS-157 Phase 2 adds the sync counterpart of the above, scoped by `source`
 * so it can never touch `MANUAL` rows:
 *
 * - {@link replaceFutureSyncOccupancy} — atomically deletes every future
 *   row for one sync source and re-inserts a fresh declarative set in a
 *   single transaction; the core primitive of the HOS-157 declarative
 *   full-window reconcile. Never touches `MANUAL` rows, nor any OTHER sync
 *   source's rows (source-scoped delete + `ON CONFLICT DO NOTHING` on
 *   `(accommodationId, date, source)` — HOS-162: the unique index is
 *   source-scoped, so two sync sources can each hold their own row for the
 *   same date without one silently dropping the other's insert).
 *
 * Reconciliation note: there is currently NO index on `external_event_id` —
 * an accepted Phase 2 limitation given the small per-accommodation row
 * counts (a multi-day event is at most a few dozen rows). Do not add one
 * without a documented need.
 */
export class AccommodationOccupancyModel extends BaseModelImpl<AccommodationOccupancy> {
    protected table = accommodationOccupancy;
    public entityName = 'accommodationOccupancy';

    protected getTableName(): string {
        return 'accommodationOccupancy';
    }

    /**
     * Finds all occupancy rows for an accommodation within a half-open date
     * range: `date >= from AND date < to`.
     *
     * The upper bound is exclusive by design — mirrors the "check-out day is
     * free" semantics documented in the spec (section 5): a stay that checks
     * out on `to` does NOT block `to` itself.
     *
     * @param params.accommodationId - The accommodation to query.
     * @param params.from - Inclusive lower bound, `YYYY-MM-DD`.
     * @param params.to - Exclusive upper bound, `YYYY-MM-DD`.
     * @param tx - Optional transaction client.
     * @returns Rows ordered by `date` ascending.
     */
    async findByAccommodationAndRange(
        params: { accommodationId: string; from: string; to: string },
        tx?: DrizzleClient
    ): Promise<AccommodationOccupancy[]> {
        const { accommodationId, from, to } = params;
        const db = this.getClient(tx);
        const rows = await db
            .select()
            .from(accommodationOccupancy)
            .where(
                and(
                    eq(accommodationOccupancy.accommodationId, accommodationId),
                    gte(accommodationOccupancy.date, from),
                    lt(accommodationOccupancy.date, to)
                )
            )
            .orderBy(asc(accommodationOccupancy.date));
        return rows as AccommodationOccupancy[];
    }

    /**
     * Finds every occupancy row for an accommodation, regardless of date.
     * Backs the host calendar UI, which renders the full set of blocked days
     * across all visible months client-side.
     *
     * @param params.accommodationId - The accommodation to query.
     * @param tx - Optional transaction client.
     * @returns Rows ordered by `date` ascending.
     */
    async findByAccommodation(
        params: { accommodationId: string },
        tx?: DrizzleClient
    ): Promise<AccommodationOccupancy[]> {
        const db = this.getClient(tx);
        const rows = await db
            .select()
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.accommodationId, params.accommodationId))
            .orderBy(asc(accommodationOccupancy.date));
        return rows as AccommodationOccupancy[];
    }

    /**
     * Idempotently inserts one `source=MANUAL`, `isBlocked=true` row per
     * date. Relies on the `(accommodation_id, date, source)` unique index
     * (HOS-162): re-running with a date that already has a `MANUAL` row is a
     * no-op for that date. A sync-sourced row for the same date does NOT
     * block this insert — `MANUAL` and sync sources each hold their own row
     * per date — but this call never overwrites a sync-sourced row's data,
     * matching the spec's "sync is not pierced by manual writes" invariant
     * (US-1, risk table).
     *
     * @param params.accommodationId - The accommodation to block dates on.
     * @param params.dates - `YYYY-MM-DD` dates to insert. Empty array is a no-op.
     * @param params.createdById - The host (or system actor) creating these rows.
     * @param params.note - Optional note applied to every inserted row.
     * @param tx - Optional transaction client.
     * @returns The rows actually inserted (excludes dates that already had a
     *   row and were skipped by the conflict target).
     */
    async batchUpsertManual(
        params: {
            accommodationId: string;
            dates: readonly string[];
            createdById: string;
            note?: string | null;
        },
        tx?: DrizzleClient
    ): Promise<AccommodationOccupancy[]> {
        const { accommodationId, dates, createdById, note } = params;
        if (dates.length === 0) return [];

        const db = this.getClient(tx);
        const now = new Date();
        const values = dates.map((date) => ({
            accommodationId,
            date,
            isBlocked: true,
            source: OccupancySourceEnum.MANUAL,
            externalEventId: null,
            note: note ?? null,
            createdById,
            createdAt: now,
            updatedAt: now
        }));

        const inserted = await db
            .insert(accommodationOccupancy)
            .values(values)
            .onConflictDoNothing({
                target: [
                    accommodationOccupancy.accommodationId,
                    accommodationOccupancy.date,
                    accommodationOccupancy.source
                ]
            })
            .returning();

        return inserted as AccommodationOccupancy[];
    }

    /**
     * Deletes the `MANUAL` occupancy row for a single date, if any.
     *
     * Scoped to `source='MANUAL'` on purpose — a sync-sourced row for the
     * same `(accommodationId, date)` is left untouched. Since HOS-162 the
     * unique index is `(accommodationId, date, source)`, so a given day can
     * legitimately have several rows (one per source); this method only
     * ever removes the `MANUAL` one.
     *
     * @param params.accommodationId - The accommodation to unblock a date on.
     * @param params.date - `YYYY-MM-DD` date to unblock.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted (0 or 1).
     */
    async deleteManualByDate(
        params: { accommodationId: string; date: string },
        tx?: DrizzleClient
    ): Promise<number> {
        const { accommodationId, date } = params;
        const db = this.getClient(tx);
        const result = await db
            .delete(accommodationOccupancy)
            .where(
                and(
                    eq(accommodationOccupancy.accommodationId, accommodationId),
                    eq(accommodationOccupancy.date, date),
                    eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL)
                )
            )
            .returning();
        return result.length;
    }

    /**
     * Batch variant of {@link deleteManualByDate} — deletes the `MANUAL` rows
     * for every date in the list, leaving any sync-sourced rows for those
     * same dates untouched. Since HOS-162 a given date may have several rows
     * (one per source); this only ever removes the `MANUAL` one(s).
     *
     * @param params.accommodationId - The accommodation to unblock dates on.
     * @param params.dates - `YYYY-MM-DD` dates to unblock. Empty array is a no-op.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted.
     */
    async deleteManualByDates(
        params: { accommodationId: string; dates: readonly string[] },
        tx?: DrizzleClient
    ): Promise<number> {
        const { accommodationId, dates } = params;
        if (dates.length === 0) return 0;

        const db = this.getClient(tx);
        const result = await db
            .delete(accommodationOccupancy)
            .where(
                and(
                    eq(accommodationOccupancy.accommodationId, accommodationId),
                    inArray(accommodationOccupancy.date, [...dates]),
                    eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL)
                )
            )
            .returning();
        return result.length;
    }

    /**
     * Deletes the rows of the named sources for these dates (HOS-4609): `MANUAL`
     * rows when named, and sync rows only when their calendar is no longer
     * connected —
     * no `accommodation_calendar_sync` row with the same accommodation and
     * provider and `is_active = true`. An active connection that is failing
     * (or holds an expired token) still counts as connected.
     *
     * One single statement on purpose: the connection test and the delete see
     * the same snapshot, so a connected provider's days are never deleted.
     *
     * @param params.accommodationId - The accommodation to free dates on.
     * @param params.dates - `YYYY-MM-DD` dates. Empty array is a no-op.
     * @param params.sources - The only sources whose rows may be deleted.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted.
     */
    async deleteReleasableByDates(
        params: {
            accommodationId: string;
            dates: readonly string[];
            sources: readonly OccupancySourceEnum[];
        },
        tx?: DrizzleClient
    ): Promise<number> {
        const { accommodationId, dates, sources } = params;
        if (dates.length === 0 || sources.length === 0) return 0;

        const db = this.getClient(tx);
        const activeConnection = db
            .select({ one: sql`1` })
            .from(accommodationCalendarSync)
            .where(
                and(
                    eq(
                        accommodationCalendarSync.accommodationId,
                        accommodationOccupancy.accommodationId
                    ),
                    eq(accommodationCalendarSync.provider, accommodationOccupancy.source),
                    eq(accommodationCalendarSync.isActive, true)
                )
            );
        const result = await db
            .delete(accommodationOccupancy)
            .where(
                and(
                    eq(accommodationOccupancy.accommodationId, accommodationId),
                    inArray(accommodationOccupancy.date, [...dates]),
                    inArray(accommodationOccupancy.source, [...sources]),
                    or(
                        eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL),
                        notExists(activeConnection)
                    )
                )
            )
            .returning();
        return result.length;
    }

    /**
     * Atomically replaces every FUTURE sync-sourced row for one source with a
     * fresh declarative set of blocked dates — the core primitive of the
     * HOS-157 declarative full-window reconcile (fetch all live events →
     * compute the desired blocked-date set → replace the DB rows in one shot).
     *
     * Runs inside a single transaction: when no `tx` is passed a new one is
     * opened; when a `tx` IS passed it is reused directly (never a nested
     * transaction — {@link withTransaction} reuses the existing client). The
     * two steps are therefore all-or-nothing:
     *
     * 1. `DELETE FROM accommodation_occupancy WHERE accommodation_id = :id AND
     *    source = :source AND date >= :fromDate`. The `source` scope means
     *    this NEVER deletes a `MANUAL` row, nor a row belonging to any OTHER
     *    sync source; the `date >= fromDate` bound means past occupancy is
     *    never touched.
     * 2. If `rows` is non-empty, one multi-row `INSERT ... ON CONFLICT
     *    (accommodation_id, date, source) DO NOTHING` of `isBlocked=true`
     *    rows (HOS-162: the conflict target is source-scoped). The conflict
     *    clause leaves any `MANUAL` row, or any OTHER sync source's row, on a
     *    shared date intact — so a host's manual block is never overwritten,
     *    and two sync sources (e.g. `AIRBNB` and `BOOKING`) can each hold
     *    their own row for the same date without one dropping the other's
     *    insert (the cross-provider collision this method used to allow).
     *
     * The caller MUST dedupe `rows` by date (at most one entry per date); the
     * conflict target only guards against a pre-existing row (typically
     * `MANUAL`), not against duplicate desired dates within this same batch.
     *
     * @param params.accommodationId - The accommodation being reconciled.
     * @param params.source - The sync source to replace (e.g. `GOOGLE_CALENDAR`).
     * @param params.fromDate - Inclusive lower bound, `YYYY-MM-DD`; rows before it are untouched.
     * @param params.rows - The desired blocked dates (deduped by date), each with its provenance event id.
     * @param params.createdById - The system actor recording this sync write.
     * @param params.onlyIfCalendarId - Optional guard: abort (`aborted: true`, nothing written) unless the connection still reads this calendar (HOS-3112).
     * @param tx - Optional transaction client; reused directly when present.
     * @returns `removed` (rows deleted) and `inserted` (rows actually inserted,
     *   excluding dates skipped by the conflict target).
     */
    async replaceFutureSyncOccupancy(
        params: {
            accommodationId: string;
            source: OccupancySourceEnum;
            fromDate: string;
            rows: readonly {
                date: string;
                externalEventId: string;
                /** External event title/summary, if the feed exposed one (HOS-175). */
                eventTitle?: string | null;
            }[];
            createdById: string;
            /**
             * HOS-3112: the external calendar id the caller READ its events from.
             * When given, the write only happens if the connection row still points
             * at that calendar; the row is locked `FOR UPDATE` for the transaction,
             * so a concurrent calendar change either commits first (this call then
             * aborts) or waits for this one (its purge then removes what was written).
             * Without it a sync that started before a calendar change would re-insert
             * the OLD calendar's days, and past rows are never deleted again.
             */
            onlyIfCalendarId?: string;
            /**
             * HOS-4604: the event scope the caller filtered with. Checked under the
             * same row lock as `onlyIfCalendarId`, so a run that started before the
             * host changed the scope cannot write with the old one.
             */
            onlyIfEventScope?: CalendarEventScopeEnum;
        },
        tx?: DrizzleClient
    ): Promise<{ removed: number; inserted: number; aborted?: true }> {
        const { accommodationId, source, fromDate, rows, createdById, onlyIfCalendarId } = params;
        const { onlyIfEventScope } = params;

        return withTransaction(async (txClient) => {
            if (onlyIfCalendarId !== undefined) {
                const [connection] = await txClient
                    .select({
                        externalCalendarId: accommodationCalendarSync.externalCalendarId,
                        eventScope: accommodationCalendarSync.eventScope
                    })
                    .from(accommodationCalendarSync)
                    .where(
                        and(
                            eq(accommodationCalendarSync.accommodationId, accommodationId),
                            eq(accommodationCalendarSync.provider, source)
                        )
                    )
                    .for('update');
                if (
                    connection === undefined ||
                    connection.externalCalendarId !== onlyIfCalendarId ||
                    (onlyIfEventScope !== undefined && connection.eventScope !== onlyIfEventScope)
                ) {
                    return { removed: 0, inserted: 0, aborted: true as const };
                }
            }
            const deleted = await txClient
                .delete(accommodationOccupancy)
                .where(
                    and(
                        eq(accommodationOccupancy.accommodationId, accommodationId),
                        eq(accommodationOccupancy.source, source),
                        gte(accommodationOccupancy.date, fromDate)
                    )
                )
                .returning();
            const removed = deleted.length;

            if (rows.length === 0) {
                return { removed, inserted: 0 };
            }

            const now = new Date();
            const values = rows.map((row) => ({
                accommodationId,
                date: row.date,
                isBlocked: true,
                source,
                externalEventId: row.externalEventId,
                eventTitle: row.eventTitle ?? null,
                note: null,
                createdById,
                createdAt: now,
                updatedAt: now
            }));

            const insertedRows = await txClient
                .insert(accommodationOccupancy)
                .values(values)
                .onConflictDoNothing({
                    target: [
                        accommodationOccupancy.accommodationId,
                        accommodationOccupancy.date,
                        accommodationOccupancy.source
                    ]
                })
                .returning();

            return { removed, inserted: insertedRows.length };
        }, tx);
    }
}

/** Singleton instance of AccommodationOccupancyModel for use across the application. */
export const accommodationOccupancyModel = new AccommodationOccupancyModel();
