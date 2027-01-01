/**
 * Syncs many calendar connections inside the time of one cron job (HOS-4102).
 *
 * Several run at once, so a few dead calendars do not hold the healthy ones. Nothing starts once
 * the budget is spent: what is left is `deferred`, and because the sweep goes from the most overdue
 * to the least, it goes first in the next run.
 *
 * ## The time adds up below the limit of the job
 *
 * The jobs stop at 300 s. The last sync starts before 240 s ({@link CALENDAR_SYNC_BUDGET_MS}). At
 * 35 s its `signal` aborts, which ends its requests and lets it record the failure; at 50 s its
 * failure is counted even if it has not answered. So a run ends by 290 s. A single request is
 * already capped (8 s a feed, 10 s a Google token, 15 s a page of events), but a calendar has any
 * number of pages.
 *
 * ## Four per job, eight in all
 *
 * The Google and the iCal job start at the same minute and share the connection pool with the
 * requests of the site (10 by default). A sync holds one database connection at most, and never
 * while it waits for the network. Four also caps how much one server gets at once: most feeds come
 * from the same two.
 *
 * A sync that was given up may still be waiting for a lock. Its place stays taken until it really
 * ends, or four waiting ones would let four more start, and so on.
 *
 * @module services/calendar-sync/calendar-sync-runner
 */
import type { AccommodationCalendarSync } from '@repo/schemas';
import { nameFailure } from '../../utils/hide-query-values.js';

/** No sync starts after this long since the job began. Below the 300 s of the jobs. */
export const CALENDAR_SYNC_BUDGET_MS = 240_000;

/** How many syncs each calendar job has in flight. Both jobs together never pass eight. */
export const CALENDAR_SYNC_CONCURRENCY = 4;

/** When a sync is told to give up. */
export const CALENDAR_SYNC_GIVE_UP_MS = 35_000;

/** When a sync that did not answer is counted as failed. */
export const CALENDAR_SYNC_ABANDON_MS = 50_000;

/** What became of one connection. */
export type CalendarSyncOutcome =
    | { readonly status: 'ok' | 'skipped' | 'needs-reconnect' }
    | {
          readonly status: 'error';
          /** Never the message of the failure: it may quote a calendar. */
          readonly kind: string;
      };

/** The totals of a sweep. Every connection is counted exactly once. */
export interface CalendarSyncTotals {
    readonly ok: number;
    readonly errors: number;
    readonly skipped: number;
    /** Connections only their host can fix. They are not errors of the sweep. */
    readonly needsReconnect: number;
    /** Connections that did not fit in the budget. They go first in the next run. */
    readonly deferred: number;
    /** `connectionId: kind` of each error. Text, because Sentry cuts nested objects. */
    readonly failures: readonly string[];
}

/** Input shape for {@link runCalendarSyncs}. */
export interface RunCalendarSyncsInput<Connection extends { readonly id: string }> {
    /** The connections, the most overdue first. */
    readonly connections: readonly Connection[];
    /** Syncs one connection. It should stop when `signal` aborts. */
    readonly syncOne: (input: {
        readonly connection: Connection;
        readonly signal: AbortSignal;
    }) => Promise<CalendarSyncOutcome>;
    /** When the job began: the budget also pays for reading the connections. */
    readonly startedAt: Date;
    readonly concurrency?: number;
    readonly budgetMs?: number;
    readonly now?: () => number;
}

/**
 * Orders connections from the most overdue to the least, the never synced before all.
 *
 * The same order as `findAllActiveByProvider`, for the lists of several providers together.
 *
 * @param input.connections - The connections, in any order.
 * @returns A new ordered list.
 */
export function sortMostOverdueFirst<
    Connection extends Pick<AccommodationCalendarSync, 'id' | 'lastSyncAt'>
>({ connections }: { readonly connections: readonly Connection[] }): Connection[] {
    const time = ({ lastSyncAt }: Connection) => lastSyncAt?.getTime() ?? Number.NEGATIVE_INFINITY;
    return [...connections].sort((a, b) => {
        const [left, right] = [time(a), time(b)];
        if (left !== right) return left < right ? -1 : 1;
        return a.id < b.id ? -1 : 1;
    });
}

/** Waits for something, but not past the given time. */
async function waitAtMost(work: Promise<unknown>, ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, ms));
    });
    await Promise.race([work, limit]);
    clearTimeout(timer);
}

/**
 * Runs one sync. It always answers in time, and a throw is only the error of that one.
 *
 * @returns The outcome, and a promise that resolves (never rejects) when the sync really ended.
 */
async function syncWithinLimit(
    run: (signal: AbortSignal) => Promise<CalendarSyncOutcome>
): Promise<{ readonly outcome: CalendarSyncOutcome; readonly ended: Promise<void> }> {
    const controller = new AbortController();
    const giveUp = setTimeout(
        () => controller.abort(new DOMException('The sync took too long', 'TimeoutError')),
        CALENDAR_SYNC_GIVE_UP_MS
    );
    let abandon: ReturnType<typeof setTimeout> | undefined;
    const abandoned = new Promise<CalendarSyncOutcome>((resolve) => {
        abandon = setTimeout(
            () => resolve({ status: 'error', kind: 'timeout' }),
            CALENDAR_SYNC_ABANDON_MS
        );
    });
    const settled = (async (): Promise<CalendarSyncOutcome> => {
        try {
            return await run(controller.signal);
        } catch (error) {
            // The syncs do not throw for operational failures, so this is a bug or the database.
            // Any other message could quote a calendar: only its class is told.
            return { status: 'error', kind: `threw (${nameFailure({ error })})` };
        }
    })();
    const ended = (async () => {
        await settled;
    })();
    try {
        return { outcome: await Promise.race([settled, abandoned]), ended };
    } finally {
        clearTimeout(giveUp);
        clearTimeout(abandon);
    }
}

/**
 * Syncs the connections in the given order, several at once, until the budget is spent.
 *
 * @param input - See {@link RunCalendarSyncsInput}.
 * @returns The totals. It never throws because of one connection.
 *
 * @example
 * ```ts
 * const totals = await runCalendarSyncs({
 *     connections,
 *     startedAt,
 *     syncOne: ({ connection, signal }) => syncIt(connection, signal)
 * });
 * ```
 */
export async function runCalendarSyncs<Connection extends { readonly id: string }>({
    connections,
    syncOne,
    startedAt,
    concurrency = CALENDAR_SYNC_CONCURRENCY,
    budgetMs = CALENDAR_SYNC_BUDGET_MS,
    now = Date.now
}: RunCalendarSyncsInput<Connection>): Promise<CalendarSyncTotals> {
    const deadline = startedAt.getTime() + budgetMs;
    const count = { ok: 0, error: 0, skipped: 0, 'needs-reconnect': 0 };
    const failures: string[] = [];
    let next = 0;

    const work = async (): Promise<void> => {
        while (now() < deadline) {
            const connection = connections[next];
            if (connection === undefined) return;
            next += 1;
            const { outcome, ended } = await syncWithinLimit((signal) =>
                syncOne({ connection, signal })
            );
            count[outcome.status] += 1;
            if (outcome.status === 'error') failures.push(`${connection.id}: ${outcome.kind}`);
            // At once, except for a sync that was given up and is still running.
            await waitAtMost(ended, deadline - now());
        }
    };
    await Promise.all(Array.from({ length: concurrency }, work));

    return {
        ok: count.ok,
        errors: count.error,
        skipped: count.skipped,
        needsReconnect: count['needs-reconnect'],
        deferred: connections.length - next,
        failures
    };
}
