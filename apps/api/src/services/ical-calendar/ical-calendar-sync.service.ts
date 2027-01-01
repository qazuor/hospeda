/**
 * iCal feed occupancy sync service (HOS-162 Phase 3 — Layer C).
 *
 * Orchestrates one sync run for a single accommodation's iCal feed
 * connection, PARAMETERIZED by `provider` (`AIRBNB` / `BOOKING` / `OTHER`) so
 * one service handles all three iCal-backed sources instead of duplicating
 * this module three times. Mirrors `google-calendar-sync.service.ts`'s
 * declarative full-window reconcile shape (see that module's doc for the
 * full "why declarative" rationale — it applies identically here): fetch the
 * feed, compute the desired blocked-date set, atomically REPLACE all future
 * `source = <provider>` occupancy rows with it, never touching `MANUAL` or
 * another provider's rows.
 *
 * Unlike Google, there is no token refresh step and no pagination — a single
 * `fetchAndParseIcsFeed` call (Phase B, already committed) does the fetch +
 * parse + half-open-range date derivation in one step and returns the final
 * row set directly. This service's job is thin: read the credential, call
 * the parser, reconcile, and persist sync state.
 *
 * ## Failure handling
 *
 * This service never throws for operational failures — it records the
 * outcome on the connection's sync-state columns (`lastSyncStatus` OK/ERROR,
 * `lastErrorMessage`, `lastSyncAt`) and returns a discriminated
 * {@link IcalCalendarSyncResult}, exactly like the Google sync service.
 *
 * ## Host notification on a broken/expired feed (spec §14.4)
 *
 * The HOS-162 spec calls for notifying the HOST when their feed becomes
 * unreadable (fetch error, unparseable, or an empty/non-calendar response) —
 * while the feed stays broken, dates that are actually booked on the
 * external platform may keep showing as available on Hospeda, risking a
 * double booking. {@link notifyHostOfBrokenFeed} sends
 * `NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN` (a dedicated
 * host-facing, TRANSACTIONAL template — see
 * `packages/notifications/src/templates/calendar-sync/accommodation-calendar-feed-broken.tsx`)
 * to the host who connected the feed (`credential.createdById`), with a CTA
 * linking back to that accommodation's calendar-sync panel in the host
 * editor so they can reconnect it.
 *
 * The recipient's email/display name and the accommodation's display name
 * are not carried on the credential, so this resolves them via `userModel`
 * and `accommodationModel` first. This is still fire-and-forget and NEVER
 * blocks or masks the sync's own ERROR result — the resolution + send runs
 * inside an un-awaited async IIFE, and any failure anywhere in that chain
 * (lookup or send) is caught and logged via `apiLogger.warn`, exactly like
 * the AI provider model-sync's fail-open `syncAiProviderModels` swallow
 * pattern. Raw fetch/parse error detail (`kind`/`message`) is deliberately
 * NOT included in the host-facing email — it stays in the connection's
 * `lastErrorMessage` column and operational logs, not the host's inbox.
 *
 * ## Notify only on the OK/PENDING → ERROR transition (HOS-162 judgment-day
 * Fix A2)
 *
 * The cron re-runs every 6h. A feed that STAYS broken must not re-email the
 * host on every single pass forever — that is spam, not a signal. The write
 * that records the failure answers the status it replaced, and the notification
 * is only dispatched when that status was NOT already `ERROR` — i.e. exactly on
 * the transition INTO the broken state. It is the write that decides, not a
 * read before it, so two runs that fail at once send one email (HOS-4102).
 * A second, third, ... Nth consecutive failure still records `ERROR` +
 * `lastErrorMessage` (so the connection status/UI stays accurate and the
 * cron's own outcome accounting is unaffected) but sends no further email
 * until the feed recovers (`OK`) or the host reconnects (`PENDING`) and
 * breaks again. The state is of ONE connection, so the failure of a unit never
 * hides the failure of another.
 *
 * @module services/ical-calendar/ical-calendar-sync.service
 */

import {
    accommodationCalendarSyncModel,
    accommodationModel,
    accommodationOccupancyModel,
    accommodationUnitModel,
    type CredentialMark,
    userModel
} from '@repo/db';
import { NotificationType } from '@repo/notifications';
import { CalendarSyncStatusEnum, OccupancySourceEnum } from '@repo/schemas';
import { env } from '../../utils/env.js';
import { hideQueryValues, nameFailure } from '../../utils/hide-query-values.js';
import { apiLogger } from '../../utils/logger.js';
import { sendNotification } from '../../utils/notification-helper.js';
import { completeFeedDigest } from '../calendar-sync/calendar-duplicate-check.js';
import { buildIcalFeedDigest } from '../calendar-sync/calendar-feed-digest.js';
import {
    getMonthStartInMarketTimezone,
    getTodayInMarketTimezone
} from '../calendar-sync/date-range.js';
import { getIcalCredential, type IcalProvider } from './ical-credential.repository.js';
import {
    fetchAndParseIcsFeed,
    type IcalParseFailure,
    type IcalParseResult
} from './ical-parser.js';

/**
 * Human-readable label for each {@link IcalProvider}, used in the host-facing
 * broken-feed notification's subject and body.
 */
const ICAL_PROVIDER_LABELS: Record<IcalProvider, string> = {
    [OccupancySourceEnum.AIRBNB]: 'Airbnb',
    [OccupancySourceEnum.BOOKING]: 'Booking.com',
    [OccupancySourceEnum.OTHER]: 'tu calendario externo'
};

/**
 * Outcome of a single {@link syncAccommodationIcalCalendar} run.
 */
export type IcalCalendarSyncResult =
    | {
          readonly status: 'ok';
          /** Number of future rows removed by the reconcile (replaced set). */
          readonly removed: number;
          /** Number of occupancy rows inserted this run. */
          readonly inserted: number;
      }
    | {
          readonly status: 'skipped';
          /** Why the run was skipped (no connection / inactive / its unit was deleted / disconnected or replaced meanwhile). */
          readonly reason: 'no-connection' | 'inactive' | 'unit-deleted' | 'credential-changed';
      }
    | {
          readonly status: 'error';
          /** Classifies the failure for the caller — mirrors {@link IcalParseFailure.kind}, plus `unknown` for a DB/reconcile failure. */
          readonly kind: IcalParseFailure['kind'] | 'unknown';
          /** Human-readable failure detail (also stored on the connection). */
          readonly message: string;
      };

/**
 * Builds the deep link back to an accommodation's calendar-sync panel in the
 * host editor (`apps/web`), used as the CTA in the broken-feed notification.
 *
 * The panel itself (`CalendarSyncPanel.client.tsx`) is mounted inside the
 * accommodation editor page at `/{locale}/mi-cuenta/propiedades/{id}/editar`,
 * under `id="calendar-sync"` — the URL carries the matching `#calendar-sync`
 * fragment (HOS-162 judgment-day Fix #2) so the link scrolls the host
 * straight to the sync panel instead of landing at the top of the editor
 * page.
 *
 * The calendars of the units are in the calendar section. `unitId` names the one
 * that failed, for the panel of a unit (U8.3); until then the page ignores it.
 *
 * @param input.accommodationId - The accommodation whose editor page to link to.
 * @param input.unitId - The unit whose calendar failed, or `null` for a common listing.
 * @returns The full reconnect URL, ending in `#calendar-sync`.
 */
function buildReconnectUrl({
    accommodationId,
    unitId
}: {
    readonly accommodationId: string;
    readonly unitId: string | null;
}): string {
    const siteUrl = env.HOSPEDA_SITE_URL ?? 'https://hospeda.com.ar';
    const editorUrl = `${siteUrl}/es/mi-cuenta/propiedades/${accommodationId}/editar`;
    return unitId === null
        ? `${editorUrl}#calendar-sync`
        : `${editorUrl}/calendario?unitId=${unitId}#calendar-sync`;
}

/**
 * Notifies the host who connected a broken/expired iCal feed, as
 * fire-and-forget background work. See the module doc's "Host notification"
 * section.
 *
 * Resolves the host's email/display name (`userModel`) and the
 * accommodation's display name (`accommodationModel`) before sending, since
 * neither is carried on the decrypted {@link IcalCredential}. This function
 * is synchronous and never throws: the resolution + send runs inside an
 * un-awaited async IIFE, and any failure anywhere in that chain (a lookup
 * failure, a host with no email on file, or the send itself failing) is
 * caught and logged via `apiLogger.warn`. A notification failure can never
 * replace or mask the sync's own `error` result, which is already computed
 * and persisted before this is called.
 *
 * @param params.accommodationId - The accommodation whose feed failed.
 * @param params.unitId - The unit of the feed, which the email names, or `null`.
 * @param params.provider - The iCal provider (`AIRBNB` / `BOOKING` / `OTHER`).
 * @param params.hostUserId - The host who connected this feed (the recipient).
 * @param params.kind - The parse/fetch failure classification (logging only — never sent to the host).
 */
function notifyHostOfBrokenFeed(params: {
    readonly accommodationId: string;
    readonly unitId: string | null;
    readonly provider: IcalProvider;
    readonly hostUserId: string;
    readonly kind: IcalParseFailure['kind'];
}): void {
    const { accommodationId, unitId, provider, hostUserId, kind } = params;

    void (async () => {
        const [host, accommodation, unit] = await Promise.all([
            userModel.findById(hostUserId),
            accommodationModel.findById(accommodationId),
            unitId === null ? null : accommodationUnitModel.findById(unitId)
        ]);

        if (!host?.email) {
            apiLogger.warn(
                { accommodationId, provider, hostUserId },
                'ical-calendar-sync: cannot notify host of broken feed — no host email on file'
            );
            return;
        }

        const accommodationName = accommodation?.name ?? accommodation?.slug ?? 'tu alojamiento';

        await sendNotification({
            type: NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN,
            recipientEmail: host.email,
            recipientName: host.displayName ?? host.firstName ?? host.email,
            userId: hostUserId,
            accommodationName,
            ...(unit?.name ? { unitName: unit.name } : {}),
            providerLabel: ICAL_PROVIDER_LABELS[provider],
            reconnectUrl: buildReconnectUrl({ accommodationId, unitId })
        });
    })().catch((notificationError: unknown) => {
        apiLogger.warn(
            {
                accommodationId,
                unitId,
                provider,
                kind,
                error: nameFailure({ error: notificationError })
            },
            'ical-calendar-sync: failed to send broken-feed host notification (non-fatal)'
        );
    });
}

/** The connection a run works on, with its listing and provider for the logs. */
interface ConnectionRef {
    readonly accommodationId: string;
    readonly provider: IcalProvider;
    readonly connectionId: string;
}

/** What a run read. The address of a feed is its credential, so the mark covers it too. */
interface RunSource {
    readonly credentialMark: CredentialMark;
    /** When the run began. */
    readonly lastSyncAt: Date;
}

/** What {@link recordFailure} wrote. */
interface RecordedFailure {
    readonly result: IcalCalendarSyncResult;
    /** Whether this very write took the connection to `ERROR`. */
    readonly becameBroken: boolean;
}

const DISCARDED = { status: 'skipped', reason: 'credential-changed' } as const;

/**
 * Records a failed sync on the connection's sync-state columns and returns
 * the matching error result. Never throws.
 *
 * @param connection - The connection whose sync failed.
 * @param source - What the attempt read.
 * @param kind - Failure classification for the caller.
 * @param message - Human-readable failure detail.
 * @returns The `error` result, or {@link DISCARDED} when the attempt arrived late.
 */
const recordFailure = async (
    connection: ConnectionRef,
    source: RunSource,
    kind: IcalParseFailure['kind'] | 'unknown',
    message: string
): Promise<RecordedFailure> => {
    const result = { status: 'error', kind, message } as const;
    try {
        const row = await accommodationCalendarSyncModel.updateSyncState({
            ...source,
            connectionId: connection.connectionId,
            lastSyncStatus: CalendarSyncStatusEnum.ERROR,
            lastErrorMessage: message
        });
        if (row === null) return { result: DISCARDED, becameBroken: false };
        return { result, becameBroken: row.previousSyncStatus !== CalendarSyncStatusEnum.ERROR };
    } catch (persistError) {
        apiLogger.error(
            {
                ...connection,
                error: hideQueryValues({ error: persistError }).message
            },
            'ical-calendar-sync: failed to persist ERROR sync state'
        );
        return { result, becameBroken: false };
    }
};

/**
 * Waits for a feed until the caller gives up. The request has its own timeout, but resolving the
 * host of the address does not, and a run that never ends would never be recorded (HOS-4102).
 */
const untilGivenUp = async (
    reading: Promise<IcalParseResult>,
    signal: AbortSignal | undefined
): Promise<IcalParseResult> => {
    if (signal === undefined) return reading;
    const gaveUp: IcalParseFailure = {
        ok: false,
        kind: 'fetch_error',
        message: 'The feed took too long to answer'
    };
    if (signal.aborted) return gaveUp;
    let giveUp: () => void = () => undefined;
    const limit = new Promise<IcalParseResult>((resolve) => {
        giveUp = () => resolve(gaveUp);
    });
    signal.addEventListener('abort', giveUp, { once: true });
    try {
        return await Promise.race([reading, limit]);
    } finally {
        signal.removeEventListener('abort', giveUp);
    }
};

/**
 * Runs one iCal feed → occupancy sync for a single accommodation + provider,
 * as a declarative full-window reconcile (see module doc).
 *
 * @param params.accommodationId - The accommodation whose connection to sync.
 * @param params.unitId - The unit of the connection, or `null` for a common listing.
 * @param params.provider - The iCal provider to sync (`AIRBNB` / `BOOKING` / `OTHER`).
 * @param params.signal - Gives up on the feed when it aborts; the failure is recorded.
 * @returns A discriminated {@link IcalCalendarSyncResult}. Never throws for
 * operational failures — the outcome is also persisted on the connection.
 *
 * @example
 * ```ts
 * const result = await syncAccommodationIcalCalendar({ accommodationId, unitId: null, provider: OccupancySourceEnum.AIRBNB });
 * if (result.status === 'error') { // host may need to fix/reconnect the feed
 * }
 * ```
 */
export const syncAccommodationIcalCalendar = async (params: {
    readonly accommodationId: string;
    readonly unitId: string | null;
    readonly provider: IcalProvider;
    readonly signal?: AbortSignal;
}): Promise<IcalCalendarSyncResult> => {
    const { accommodationId, unitId, provider, signal } = params;
    const runStartedAt = new Date();

    const credential = await getIcalCredential({ accommodationId, unitId, provider });
    if (credential === null) {
        return { status: 'skipped', reason: 'no-connection' };
    }
    if (!credential.isActive) {
        return { status: 'skipped', reason: 'inactive' };
    }
    const { connectionId, credentialMark } = credential;
    const source = { credentialMark, lastSyncAt: runStartedAt };
    const connection = { accommodationId, provider, connectionId };

    // Same "today in the AR market zone" anchor Google Calendar sync uses —
    // see `getTodayInMarketTimezone`'s doc for why UTC would be wrong here.
    // `fromDate` bounds what is REPLACED (deleted + re-inserted): today forward.
    // `importFromDate` bounds what is IMPORTED (HOS-3115): the first of the
    // month, plus every day of a stay still in progress. Past rows are
    // append-only: the model never deletes before `fromDate`, and inserts with
    // ON CONFLICT DO NOTHING, so an existing past row is never rewritten.
    const fromDate = getTodayInMarketTimezone();
    const importFromDate = getMonthStartInMarketTimezone({ today: fromDate });

    const parseResult = await untilGivenUp(
        fetchAndParseIcsFeed({
            feedUrl: credential.feedUrl,
            fromDate: importFromDate,
            today: fromDate
        }),
        signal
    );

    if (!parseResult.ok) {
        const { kind, message } = parseResult;
        const { result, becameBroken } = await recordFailure(connection, source, kind, message);
        if (becameBroken) {
            notifyHostOfBrokenFeed({
                accommodationId,
                unitId,
                provider,
                hostUserId: credential.createdById,
                kind
            });
        }
        return result;
    }

    let removed: number;
    let inserted: number;
    try {
        const written = await accommodationOccupancyModel.replaceFutureSyncOccupancy({
            accommodationId,
            unitId,
            source: provider,
            fromDate,
            // Map the parser's `title` onto the model's `eventTitle` column (HOS-175).
            rows: parseResult.rows.map((row) => ({
                date: row.date,
                externalEventId: row.externalEventId,
                eventTitle: row.title
            })),
            createdById: credential.createdById,
            credentialMark,
            runStartedAt
        });
        if (written.aborted === true) {
            return {
                status: 'skipped',
                reason: written.unitDeleted === true ? 'unit-deleted' : 'credential-changed'
            };
        }
        ({ removed, inserted } = written);
    } catch (error) {
        const { message } = hideQueryValues({ error });
        return (await recordFailure(connection, source, 'unknown', message)).result;
    }

    const synced = await accommodationCalendarSyncModel.updateSyncState({
        ...source,
        connectionId,
        lastSyncStatus: CalendarSyncStatusEnum.OK,
        lastErrorMessage: null
    });
    if (synced === null) return DISCARDED;

    if (!credential.hasFeedDigest) {
        await completeFeedDigest({
            ...connection,
            externalCalendarId: null,
            credentialMark,
            resolveDigest: () => buildIcalFeedDigest({ feedUrl: credential.feedUrl })
        });
    }

    return { status: 'ok', removed, inserted };
};
