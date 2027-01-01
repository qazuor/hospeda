/**
 * Saves what a calendar sync read: the days and the outcome, together (HOS-4102).
 *
 * In two transactions, an older run could write its days between both and then be refused the
 * outcome: the connection would say OK over the days of the older one, and a booked night would
 * show as free.
 *
 * @module services/calendar-sync/save-synced-calendar
 */
import {
    accommodationCalendarSyncModel,
    accommodationOccupancyModel,
    type CredentialMark,
    withTransaction
} from '@repo/db';
import {
    type CalendarEventScopeEnum,
    CalendarSyncStatusEnum,
    type OccupancySourceEnum
} from '@repo/schemas';

/** What a run read: it is saved only while the connection is still that. */
export interface SyncRunOrigin {
    readonly credentialMark: CredentialMark;
    /** The external calendar. An iCal address is its credential, so it has none. */
    readonly onlyIfCalendarId?: string;
    readonly onlyIfEventScope?: CalendarEventScopeEnum;
    /** When the run began. */
    readonly lastSyncAt: Date;
}

/** Input shape for {@link saveSyncedCalendar}. */
export interface SaveSyncedCalendarInput {
    readonly connectionId: string;
    readonly origin: SyncRunOrigin;
    /** The days that replace the ones of this source from `fromDate` on. */
    readonly days: {
        readonly accommodationId: string;
        readonly unitId: string | null;
        readonly source: OccupancySourceEnum;
        readonly fromDate: string;
        readonly rows: readonly {
            readonly date: string;
            readonly externalEventId: string;
            readonly eventTitle?: string | null;
        }[];
        readonly createdById: string;
    };
    /** Calendar name to store only when none is stored yet. */
    readonly fallbackCalendarName?: string;
}

/** What became of the save. */
export type SavedCalendar =
    | { readonly saved: true; readonly removed: number; readonly inserted: number }
    | { readonly saved: false; readonly unitDeleted: boolean };

/**
 * Replaces the days and records the OK in one transaction. Nothing of the network goes in it.
 *
 * It locks the listing, the unit and the connection, in that order, and holds them until both
 * writes are done. If the outcome cannot be recorded, the days stay as they were.
 *
 * @param input - See {@link SaveSyncedCalendarInput}.
 * @returns The counts, or why the run was discarded.
 * @throws If a query fails. Nothing was written then.
 */
export async function saveSyncedCalendar({
    connectionId,
    origin,
    days,
    fallbackCalendarName
}: SaveSyncedCalendarInput): Promise<SavedCalendar> {
    const { lastSyncAt, ...unchanged } = origin;
    let outcomeRefused = false;
    try {
        return await withTransaction(async (tx) => {
            const written = await accommodationOccupancyModel.replaceFutureSyncOccupancy(
                { ...days, ...unchanged, runStartedAt: lastSyncAt },
                tx
            );
            if (written.aborted === true) {
                return { saved: false, unitDeleted: written.unitDeleted === true };
            }
            const recorded = await accommodationCalendarSyncModel.updateSyncState(
                {
                    ...origin,
                    connectionId,
                    lastSyncStatus: CalendarSyncStatusEnum.OK,
                    lastErrorMessage: null,
                    lastErrorKind: null,
                    ...(fallbackCalendarName === undefined ? {} : { fallbackCalendarName })
                },
                tx
            );
            if (recorded === null) {
                outcomeRefused = true;
                throw new Error('The outcome of the sync was refused');
            }
            return { saved: true, removed: written.removed, inserted: written.inserted };
        });
    } catch (error) {
        if (outcomeRefused) return { saved: false, unitDeleted: false };
        throw error;
    }
}
