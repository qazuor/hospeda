/**
 * What a calendar sync run may write on its connection (HOS-4102).
 *
 * A run reads the connection, spends seconds on the network and writes at the end. Meanwhile the
 * owner can disconnect, reconnect or choose another calendar, and another run can finish first.
 * The conditions go in the `WHERE` of the write itself: a write that waits for another one to
 * commit checks the row again, while a read before the write would not.
 */
import type {
    AccommodationCalendarSync,
    CalendarEventScopeEnum,
    CalendarSyncStatusEnum
} from '@repo/schemas';
import { and, eq, getTableColumns, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { accommodationCalendarSync } from '../../schemas/accommodation/accommodationCalendarSync.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { type CredentialMark, holdsCredential } from './calendar-sync-unit-queries.ts';

/** What a run read before going to the network. Each part that is given must still hold. */
export interface SyncRunSource {
    /** The credential it used. The connection must also be active. */
    readonly credentialMark?: CredentialMark;
    /** The external calendar it read. An iCal address is its credential, so it has none. */
    readonly onlyIfCalendarId?: string;
    /** The event scope it filtered with. */
    readonly onlyIfEventScope?: CalendarEventScopeEnum;
    /**
     * When it began: what a run that began later recorded stays. Two that began in the same
     * millisecond have no order, so the first one to save wins. A run records only once.
     */
    readonly runStartedAt?: Date;
}

/**
 * Whether the connection is still the one a run read, and no other run that began with it or
 * later recorded its outcome.
 *
 * @param source - What the run read.
 * @returns The condition, or `undefined` when nothing is given.
 */
export function isStillTheSource({
    credentialMark,
    onlyIfCalendarId,
    onlyIfEventScope,
    runStartedAt
}: SyncRunSource): SQL | undefined {
    const sync = accommodationCalendarSync;
    return and(
        credentialMark && eq(sync.isActive, true),
        credentialMark && holdsCredential(credentialMark),
        onlyIfCalendarId === undefined ? undefined : eq(sync.externalCalendarId, onlyIfCalendarId),
        onlyIfEventScope === undefined ? undefined : eq(sync.eventScope, onlyIfEventScope),
        runStartedAt && or(isNull(sync.lastSyncAt), lt(sync.lastSyncAt, runStartedAt))
    );
}

/** Input shape for `AccommodationCalendarSyncModel.updateSyncState`. */
export interface UpdateSyncStateInput extends Omit<SyncRunSource, 'runStartedAt'> {
    readonly connectionId: string;
    readonly syncToken?: string | null;
    /** When the run BEGAN, so that two runs are told apart by what they read first. */
    readonly lastSyncAt: Date;
    readonly lastSyncStatus: CalendarSyncStatusEnum;
    readonly lastErrorMessage?: string | null;
    /** Kind of the failure; `null` clears it (HOS-4604). */
    readonly lastErrorKind?: AccommodationCalendarSync['lastErrorKind'];
    /** Calendar name to store only when none is stored yet (HOS-4604). */
    readonly fallbackCalendarName?: string;
}

/** The connection after a run was recorded, with the status it had just before. */
export type RecordedSyncState = AccommodationCalendarSync & {
    readonly previousSyncStatus: CalendarSyncStatusEnum;
};

/**
 * Records the outcome of a run, and tells the status it replaced.
 *
 * The previous status comes from the same statement, which locks the row before reading it: of two
 * runs that fail at once, only one sees the connection leave a status other than `ERROR`.
 *
 * @param input.db - The client or transaction to run on.
 * @param input.state - The outcome, and what the run read. See {@link UpdateSyncStateInput}.
 * @returns The row, or `null` when nothing was written.
 */
export async function recordSyncState({
    db,
    state
}: {
    readonly db: DrizzleClient;
    readonly state: UpdateSyncStateInput;
}): Promise<RecordedSyncState | null> {
    const { connectionId, syncToken, lastSyncAt, lastSyncStatus } = state;
    const { lastErrorMessage, lastErrorKind, fallbackCalendarName, credentialMark } = state;
    const sync = accommodationCalendarSync;
    const previous = db
        .select({ id: sync.id, status: sync.lastSyncStatus })
        .from(sync)
        .where(eq(sync.id, connectionId))
        .for('update')
        .as('previous');

    const rows = await db
        .update(sync)
        .set({
            ...(syncToken === undefined ? {} : { syncToken }),
            lastSyncAt,
            lastSyncStatus,
            ...(lastErrorMessage === undefined ? {} : { lastErrorMessage }),
            ...(lastErrorKind === undefined ? {} : { lastErrorKind }),
            // HOS-4604: the stored name is the one the host sees (their own
            // override), so the calendar's own title only fills a blank.
            ...(fallbackCalendarName === undefined
                ? {}
                : {
                      externalCalendarName: sql`COALESCE(${sync.externalCalendarName}, ${fallbackCalendarName})`
                  }),
            updatedAt: new Date()
        })
        .from(previous)
        .where(
            and(
                eq(sync.id, previous.id),
                isStillTheSource({
                    ...state,
                    runStartedAt: credentialMark === undefined ? undefined : lastSyncAt
                })
            )
        )
        .returning({ ...getTableColumns(sync), previousSyncStatus: previous.status });
    return (rows[0] as RecordedSyncState | undefined) ?? null;
}
