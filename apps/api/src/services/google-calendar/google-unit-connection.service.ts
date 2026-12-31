/**
 * Finishes connecting a Google account to ONE unit of a complex or hotel (HOS-4098).
 *
 * The owner spent minutes at Google, so nothing that was true when they left is taken for granted:
 * the transaction that saves the connection checks again, behind the locks, that the unit is there
 * and that the listing is still theirs. A refused return changes nothing, not even the connection
 * that the unit already had, and closes at Google the grant that nobody will use.
 *
 * Unlike a common listing, which stores the `primary` alias, a unit always stores the real id of
 * its calendar: "one calendar feeds one unit" is compared by that id.
 *
 * **SECURITY**: the tokens, the calendar ids (email addresses) and their names never reach a log.
 *
 * @module services/google-calendar/google-unit-connection.service
 */

import {
    accommodationCalendarSyncModel,
    accommodationOccupancyModel,
    type DrizzleClient,
    getDb,
    isGoogleAccountInUse,
    type StoredCalendarConnection
} from '@repo/db';
import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { hideQueryValues } from '../../utils/hide-query-values.js';
import { apiLogger } from '../../utils/logger.js';
import { saveUnlessConnected } from '../calendar-sync/calendar-duplicate-check.js';
import { buildGoogleFeedDigest } from '../calendar-sync/calendar-feed-digest.js';
import { buildProviderAccountDigest } from '../calendar-sync/provider-account-digest.js';
import { GoogleCalendarApiError, listCalendars } from './google-calendar-client.js';
import { saveGoogleConnection } from './google-calendar-credential.repository.js';
import { ALL_TIME_FROM_DATE, PRIMARY_CALENDAR_ALIAS } from './google-calendar-selection.service.js';
import {
    GoogleOAuthClientError,
    type GoogleTokenResponse,
    revokeToken
} from './google-oauth-client.js';

const PROVIDER = OccupancySourceEnum.GOOGLE_CALENDAR;

/**
 * How it ended:
 * - `connected`: saved, ready for its first sync.
 * - `unit-gone`: the unit was deleted, or the listing deleted or handed to another owner.
 * - `duplicate`: its calendar already feeds another unit or listing of the owner.
 * - `error`: Google or the database failed.
 */
export type GoogleUnitConnectionResult = 'connected' | 'unit-gone' | 'duplicate' | 'error';

/** Input of {@link connectGoogleToUnit}. */
export interface ConnectGoogleToUnitInput {
    readonly accommodationId: string;
    readonly unitId: string;
    /** Who owned the listing when the permission was asked. */
    readonly ownerId: string;
    /** Who asked for it. */
    readonly createdById: string;
    /** What Google has just issued. MUST NOT be logged. */
    readonly tokens: GoogleTokenResponse;
}

/** What went wrong, without anything of Google's answer nor the values of a query. */
function describeFailure(error: unknown): string {
    if (error instanceof GoogleCalendarApiError || error instanceof GoogleOAuthClientError) {
        return error.message;
    }
    const safe = hideQueryValues({ error });
    return safe === error ? safe.name : safe.message;
}

/** Whether what the unit has imported came from this same calendar. */
function readsSameCalendar({
    previous,
    calendarId,
    feedDigest,
    accountDigest
}: {
    readonly previous: StoredCalendarConnection;
    readonly calendarId: string;
    readonly feedDigest: string;
    readonly accountDigest: string;
}): boolean {
    if (previous.feedDigest !== null) return previous.feedDigest === feedDigest;
    // Only a unit born from a converted common listing may still hold the alias.
    return previous.externalCalendarId === PRIMARY_CALENDAR_ALIAS
        ? previous.providerAccountDigest === null ||
              previous.providerAccountDigest === accountDigest
        : previous.externalCalendarId === calendarId;
}

/** Reads the connection of the unit without decrypting its credential. */
const findConnection = async (
    { accommodationId, unitId }: ConnectGoogleToUnitInput,
    tx?: DrizzleClient
): Promise<StoredCalendarConnection | null> =>
    (await accommodationCalendarSyncModel.findByAccommodationAndProvider(
        { accommodationId, unitId, provider: PROVIDER },
        tx
    )) as StoredCalendarConnection | null;

/** Saves the connection with one calendar, or throws the refusal having changed nothing. */
async function saveWithCalendar({
    input,
    calendarId,
    accountDigest
}: {
    readonly input: ConnectGoogleToUnitInput;
    readonly calendarId: string;
    readonly accountDigest: string;
}): Promise<void> {
    const { accommodationId, unitId, ownerId, createdById, tokens } = input;
    const feedDigest = buildGoogleFeedDigest({ calendarId });
    await saveUnlessConnected({
        scope: { accommodationId, unitId, provider: PROVIDER },
        feedDigest,
        expectedOwnerId: ownerId,
        save: async (tx) => {
            const previous = await findConnection(input, tx);
            await saveGoogleConnection(
                {
                    accommodationId,
                    unitId,
                    externalCalendarId: calendarId,
                    feedDigest,
                    accessToken: tokens.accessToken,
                    refreshToken: tokens.refreshToken ?? null,
                    tokenScope: tokens.scope ?? null,
                    tokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
                    createdById
                },
                tx
            );
            if (
                previous !== null &&
                !readsSameCalendar({ previous, calendarId, feedDigest, accountDigest })
            ) {
                // The nights of the calendar this unit no longer reads, past ones included.
                await accommodationOccupancyModel.replaceFutureSyncOccupancy(
                    {
                        accommodationId,
                        unitId,
                        source: PROVIDER,
                        fromDate: ALL_TIME_FROM_DATE,
                        rows: [],
                        createdById
                    },
                    tx
                );
            }
        }
    });
}

/**
 * Closes at Google a grant that was not stored, unless a working connection uses its account.
 *
 * It never throws nor changes the answer: the worst case is a grant that stays listed in the
 * owner's Google account, which they can remove there.
 */
async function closeUnusedGrant({
    input: { accommodationId, unitId, ownerId, tokens },
    accountDigest
}: {
    readonly input: ConnectGoogleToUnitInput;
    readonly accountDigest: string;
}): Promise<void> {
    try {
        const inUse = await isGoogleAccountInUse({
            db: getDb(),
            providerAccountDigest: accountDigest,
            ownerId,
            accommodationId
        });
        if (!inUse) await revokeToken({ token: tokens.refreshToken ?? tokens.accessToken });
    } catch (error) {
        apiLogger.warn(
            { accommodationId, unitId, error: describeFailure(error) },
            'google-unit-connection: could not close the grant of a refused connection'
        );
    }
}

/**
 * Tries the calendars in order; the next one only when the previous feeds another unit.
 *
 * @throws Whatever failed, when it is neither of the two refusals.
 */
async function saveWithFirstFree({
    input,
    calendarIds,
    accountDigest
}: {
    readonly input: ConnectGoogleToUnitInput;
    readonly calendarIds: readonly string[];
    readonly accountDigest: string;
}): Promise<Exclude<GoogleUnitConnectionResult, 'error'>> {
    for (const calendarId of calendarIds) {
        try {
            await saveWithCalendar({ input, calendarId, accountDigest });
            return 'connected';
        } catch (error) {
            if (!(error instanceof ServiceError)) throw error;
            if (error.code === ServiceErrorCode.NOT_FOUND) return 'unit-gone';
            if (error.code !== ServiceErrorCode.CALENDAR_ALREADY_CONNECTED) throw error;
        }
    }
    return 'duplicate';
}

/**
 * Connects to a unit the Google account that has just granted its permission.
 *
 * It starts with the calendar the unit already used, when the account has it, or with the main one
 * of the account; the owner chooses another afterwards. A unit that was DISCONNECTED, and whose old
 * calendar feeds another unit by now, starts with the main one too.
 *
 * @param input - The unit, who asked and the tokens.
 * @returns How it ended. It never throws.
 */
export async function connectGoogleToUnit(
    input: ConnectGoogleToUnitInput
): Promise<GoogleUnitConnectionResult> {
    let accountDigest: string | null = null;
    let result: GoogleUnitConnectionResult;
    try {
        const calendars = await listCalendars({ accessToken: input.tokens.accessToken });
        const main = calendars.find(({ primary }) => primary)?.id;
        if (main === undefined) throw new Error('The Google account has no main calendar');
        accountDigest = buildProviderAccountDigest({ primaryCalendarId: main });

        const existing = await findConnection(input);
        const first = calendars.find(({ id }) => id === existing?.externalCalendarId)?.id ?? main;
        const calendarIds = existing?.isActive || first === main ? [first] : [first, main];
        result = await saveWithFirstFree({ input, calendarIds, accountDigest });
    } catch (error) {
        apiLogger.warn(
            {
                accommodationId: input.accommodationId,
                unitId: input.unitId,
                error: describeFailure(error)
            },
            'google-unit-connection: the connection could not be completed'
        );
        result = 'error';
    }
    // An account that could not be identified may be the one of a working connection.
    if (result !== 'connected' && accountDigest !== null) {
        await closeUnusedGrant({ input, accountDigest });
    }
    return result;
}
