import type { AccommodationOccupancy } from '@repo/schemas';
import { OccupancySourceEnum } from '@repo/schemas';
import { and, asc, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { withTransaction } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationCalendarSync } from '../../schemas/accommodation/accommodationCalendarSync.dbschema.ts';
import { accommodationOccupancy } from '../../schemas/accommodation/accommodationOccupancy.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { type CredentialMark, holdsCredential } from './calendar-sync-unit-queries.ts';
import { matchesUnit } from './unit-scope.ts';

/**
 * Conflict clause of the occupancy inserts: a day the same source already holds is skipped.
 *
 * - A common listing names NO target, so it skips on any unique key. While the index that
 *   predates the units coexists with the new one, naming only the new one would turn two
 *   simultaneous inserts of one day into a 23505 raised by the old index.
 * - A unit names the per-unit key. If the old index is still there, two units on one day
 *   must FAIL loudly: skipping would silently lose a booking.
 */
function skipOccupiedDays({ unitId }: { readonly unitId: string | null }) {
    if (unitId === null) return undefined;
    return {
        target: [
            accommodationOccupancy.accommodationId,
            accommodationOccupancy.unitId,
            accommodationOccupancy.date,
            accommodationOccupancy.source
        ]
    };
}

/**
 * Rows per `INSERT` of {@link AccommodationOccupancyModel.insertManualForUnits}. Each row binds six
 * parameters and Postgres takes at most 65,535 per statement.
 */
const MANUAL_INSERT_BATCH_ROWS = 2_000;

/** Several units of one listing over a half-open range of nights. */
interface UnitsRange {
    readonly accommodationId: string;
    readonly unitIds: readonly string[];
    readonly from: string;
    readonly to: string;
}

/** Matches the rows of {@link UnitsRange}, of any source. */
function inUnitsRange({ accommodationId, unitIds, from, to }: UnitsRange) {
    return and(
        eq(accommodationOccupancy.accommodationId, accommodationId),
        inArray(accommodationOccupancy.unitId, [...unitIds]),
        gte(accommodationOccupancy.date, from),
        lt(accommodationOccupancy.date, to)
    );
}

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
 * HOS-55: every write names its unit through a REQUIRED `unitId`, `null` for a
 * common listing. Leaving it out of the sync delete would make one unit's sync
 * erase the bookings of another, so it has no default on purpose.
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
     * date. Relies on the per-source uniqueness of a day (HOS-162; per unit
     * since HOS-55, see {@link skipOccupiedDays}): re-running with a date that already has a `MANUAL` row is a
     * no-op for that date. A sync-sourced row for the same date does NOT
     * block this insert — `MANUAL` and sync sources each hold their own row
     * per date — but this call never overwrites a sync-sourced row's data,
     * matching the spec's "sync is not pierced by manual writes" invariant
     * (US-1, risk table).
     *
     * @param params.accommodationId - The accommodation to block dates on.
     * @param params.unitId - The unit, or `null` for a common listing (HOS-55).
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
            unitId: string | null;
            dates: readonly string[];
            createdById: string;
            note?: string | null;
        },
        tx?: DrizzleClient
    ): Promise<AccommodationOccupancy[]> {
        const { accommodationId, unitId, dates, createdById, note } = params;
        if (dates.length === 0) return [];

        const db = this.getClient(tx);
        const now = new Date();
        const values = dates.map((date) => ({
            accommodationId,
            unitId,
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
            .onConflictDoNothing(skipOccupiedDays({ unitId }))
            .returning();

        return inserted as AccommodationOccupancy[];
    }

    /**
     * Deletes the `MANUAL` occupancy row for a single date, if any.
     *
     * Scoped to `source='MANUAL'` on purpose: a day can have one row per
     * source (HOS-162), and the sync-sourced ones are left untouched.
     *
     * @param params.accommodationId - The accommodation to unblock a date on.
     * @param params.unitId - The unit, or `null` for a common listing (HOS-55).
     * @param params.date - `YYYY-MM-DD` date to unblock.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted (0 or 1).
     */
    async deleteManualByDate(
        params: { accommodationId: string; unitId: string | null; date: string },
        tx?: DrizzleClient
    ): Promise<number> {
        const { accommodationId, unitId, date } = params;
        const db = this.getClient(tx);
        const result = await db
            .delete(accommodationOccupancy)
            .where(
                and(
                    eq(accommodationOccupancy.accommodationId, accommodationId),
                    matchesUnit({ column: accommodationOccupancy.unitId, unitId }),
                    eq(accommodationOccupancy.date, date),
                    eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL)
                )
            )
            .returning();
        return result.length;
    }

    /**
     * Batch variant of {@link deleteManualByDate} — deletes the `MANUAL` rows
     * for every date in the list, leaving any sync-sourced rows untouched.
     *
     * @param params.accommodationId - The accommodation to unblock dates on.
     * @param params.unitId - The unit, or `null` for a common listing (HOS-55).
     * @param params.dates - `YYYY-MM-DD` dates to unblock. Empty array is a no-op.
     * @param tx - Optional transaction client.
     * @returns The number of rows deleted.
     */
    async deleteManualByDates(
        params: { accommodationId: string; unitId: string | null; dates: readonly string[] },
        tx?: DrizzleClient
    ): Promise<number> {
        const { accommodationId, unitId, dates } = params;
        if (dates.length === 0) return 0;

        const db = this.getClient(tx);
        const result = await db
            .delete(accommodationOccupancy)
            .where(
                and(
                    eq(accommodationOccupancy.accommodationId, accommodationId),
                    matchesUnit({ column: accommodationOccupancy.unitId, unitId }),
                    inArray(accommodationOccupancy.date, [...dates]),
                    eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL)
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
     *    <unit> AND source = :source AND date >= :fromDate`. The `source` scope means
     *    this NEVER deletes a `MANUAL` row, nor a row belonging to any OTHER
     *    sync source; the `date >= fromDate` bound means past occupancy is
     *    never touched.
     * 2. If `rows` is non-empty, one multi-row `INSERT ... ON CONFLICT
     *    DO NOTHING` of `isBlocked=true` rows (uniqueness is per source since
     *    HOS-162 and per unit since HOS-55). The conflict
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
     * @param params.unitId - The unit, or `null` for a common listing (HOS-55).
     * @param params.source - The sync source to replace (e.g. `GOOGLE_CALENDAR`).
     * @param params.fromDate - Inclusive lower bound, `YYYY-MM-DD`; rows before it are untouched.
     * @param params.rows - The desired blocked dates (deduped by date), each with its provenance event id.
     * @param params.createdById - The system actor recording this sync write.
     * @param params.onlyIfCalendarId - Optional guard: abort (`aborted: true`, nothing written) unless the connection still reads this calendar (HOS-3112).
     * @param params.credentialMark - Optional guard: abort unless the connection is active and still holds this credential. A disconnect keeps the credential, and nobody would free the days a late sync imports (HOS-4082).
     * @param tx - Optional transaction client; reused directly when present.
     * @returns `removed` (rows deleted) and `inserted` (rows actually inserted,
     *   excluding dates skipped by the conflict target). `aborted` when nothing was
     *   written; `unitDeleted` says it was because the unit no longer exists.
     */
    async replaceFutureSyncOccupancy(
        params: {
            accommodationId: string;
            unitId: string | null;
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
            credentialMark?: CredentialMark;
        },
        tx?: DrizzleClient
    ): Promise<{ removed: number; inserted: number; aborted?: true; unitDeleted?: true }> {
        const { accommodationId, unitId, source, fromDate, rows, createdById } = params;
        const { onlyIfCalendarId, credentialMark } = params;

        return withTransaction(async (txClient) => {
            // Lock order: listing, unit, connection. The insert below shares the listing anyway
            // (foreign key); taking it late deadlocks with whoever holds it and waits for the unit.
            if (unitId !== null) {
                await txClient
                    .select({ id: accommodations.id })
                    .from(accommodations)
                    .where(eq(accommodations.id, accommodationId))
                    .for('key share');
                const [unit] = await txClient
                    .select({ id: accommodationUnits.id })
                    .from(accommodationUnits)
                    .where(
                        and(
                            eq(accommodationUnits.id, unitId),
                            eq(accommodationUnits.accommodationId, accommodationId),
                            isNull(accommodationUnits.deletedAt)
                        )
                    )
                    .for('update');
                if (unit === undefined) {
                    return {
                        removed: 0,
                        inserted: 0,
                        aborted: true as const,
                        unitDeleted: true as const
                    };
                }
            }
            if (onlyIfCalendarId !== undefined || credentialMark !== undefined) {
                const [connection] = await txClient
                    .select({ externalCalendarId: accommodationCalendarSync.externalCalendarId })
                    .from(accommodationCalendarSync)
                    .where(
                        and(
                            eq(accommodationCalendarSync.accommodationId, accommodationId),
                            matchesUnit({ column: accommodationCalendarSync.unitId, unitId }),
                            eq(accommodationCalendarSync.provider, source),
                            credentialMark && eq(accommodationCalendarSync.isActive, true),
                            credentialMark && holdsCredential(credentialMark)
                        )
                    )
                    .for('update');
                if (
                    connection === undefined ||
                    (onlyIfCalendarId !== undefined &&
                        connection.externalCalendarId !== onlyIfCalendarId)
                ) {
                    return { removed: 0, inserted: 0, aborted: true as const };
                }
            }
            const deleted = await txClient
                .delete(accommodationOccupancy)
                .where(
                    and(
                        eq(accommodationOccupancy.accommodationId, accommodationId),
                        matchesUnit({ column: accommodationOccupancy.unitId, unitId }),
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
                unitId,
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
                .onConflictDoNothing(skipOccupiedDays({ unitId }))
                .returning();

            return { removed, inserted: insertedRows.length };
        }, tx);
    }

    /**
     * Reads what several units have in a half-open range, of any source, by date (HOS-4083).
     */
    async findByUnitsAndRange(
        params: UnitsRange,
        tx?: DrizzleClient
    ): Promise<AccommodationOccupancy[]> {
        const rows = await this.getClient(tx)
            .select()
            .from(accommodationOccupancy)
            .where(inUnitsRange(params))
            .orderBy(asc(accommodationOccupancy.date), asc(accommodationOccupancy.unitId));
        return rows as AccommodationOccupancy[];
    }

    /**
     * Blocks by hand every date of every unit (HOS-4083). It has no `ON CONFLICT`: a night that is
     * already there fails, because skipping it would report a block that was not made.
     *
     * @param tx - Required: the rows go in several statements, all or nothing.
     */
    async insertManualForUnits(
        params: {
            readonly accommodationId: string;
            readonly unitIds: readonly string[];
            readonly dates: readonly string[];
            readonly createdById: string;
            readonly note: string | null;
        },
        tx: DrizzleClient
    ): Promise<void> {
        const { unitIds, dates, ...common } = params;
        const rows = unitIds.flatMap((unitId) => dates.map((date) => ({ unitId, date })));
        for (let start = 0; start < rows.length; start += MANUAL_INSERT_BATCH_ROWS) {
            await tx.insert(accommodationOccupancy).values(
                rows.slice(start, start + MANUAL_INSERT_BATCH_ROWS).map((row) => ({
                    ...common,
                    ...row,
                    source: OccupancySourceEnum.MANUAL
                }))
            );
        }
    }

    /** Frees the nights of several units blocked by hand; the synced ones stay (HOS-4083). */
    async deleteManualByUnitsAndRange(params: UnitsRange, tx?: DrizzleClient): Promise<void> {
        await this.getClient(tx)
            .delete(accommodationOccupancy)
            .where(
                and(
                    inUnitsRange(params),
                    eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL)
                )
            );
    }
}

/** Singleton instance of AccommodationOccupancyModel for use across the application. */
export const accommodationOccupancyModel = new AccommodationOccupancyModel();
