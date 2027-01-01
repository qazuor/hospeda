/**
 * What the Google Calendar routes of a common listing and those of a unit share (HOS-4098):
 * starting the connect flow, listing the calendars of the account and choosing one. Each route
 * keeps its own gate and checks the listing, and the unit if there is one, before calling these.
 *
 * @module routes/accommodation/protected/calendarGoogle.shared
 */
import {
    type CalendarEventScopeEnum,
    type GoogleCalendarListResponse,
    type SelectGoogleCalendarResponse,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import {
    CALENDAR_OAUTH_STATE_COOKIE,
    CALENDAR_OAUTH_STATE_COOKIE_MAX_AGE_S,
    type ConsumedCalendarOAuthState,
    generateCalendarOAuthState
} from '../../../services/google-calendar/calendar-oauth-state';
import {
    listGoogleCalendars,
    selectGoogleCalendar
} from '../../../services/google-calendar/google-calendar-selection.service';
import { env } from '../../../utils/env';
import type { CalendarOwnerScope } from './calendarSync.shared';

/** Google's OAuth 2.0 authorization endpoint. */
const GOOGLE_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Read-only Calendar scope — the ONLY scope this integration ever requests. */
const CALENDAR_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

/** Answer of the routes that start the connect flow. */
export const ConnectGoogleResponseSchema = z.object({
    authorizeUrl: z.string().url()
});

/**
 * Optional same-origin relative path to return the browser to after the OAuth
 * callback completes (e.g. the editor page). This is an EARLY sanity filter
 * only — the authoritative open-redirect guard lives in the callback's
 * `buildWebRedirect`, which resolves the value with `new URL()` and rejects it
 * unless the resulting origin equals the site origin. The string checks here
 * reject the obvious cases (protocol-relative `//`, a scheme, backslashes, and
 * ANY C0 control character — the WHATWG URL parser strips tab/LF/CR anywhere in
 * the string, so `/\t/evil.com` would otherwise resolve off-origin).
 */
export const SafeReturnToSchema = z
    .string()
    .max(512)
    .refine(
        (value) =>
            value.startsWith('/') &&
            !value.startsWith('//') &&
            !value.includes('://') &&
            !value.includes('\\') &&
            // Reject ANY C0 control char (charCode < 0x20): the WHATWG URL parser
            // strips tab/LF/CR anywhere in the string, so a value like `/<TAB>/evil.com`
            // would otherwise resolve off-origin. Checked by code, not a literal-control
            // regex, so no control byte lives in this source file.
            ![...value].some((ch) => ch.charCodeAt(0) < 0x20),
        { message: 'returnTo must be a same-origin relative path' }
    );

/** Body of the routes that start the connect flow. */
export const ConnectGoogleBodySchema = z.object({
    returnTo: SafeReturnToSchema.optional()
});

/**
 * Starts the connect flow: binds the request to a one-time `state`, sets it as a cookie and builds
 * the address of Google's consent screen.
 *
 * @param input.ctx - The request, already authorized.
 * @param input.request - What the callback will need. Only the `state` that names it travels.
 * @returns The address the web app must send the browser to.
 * @throws {HTTPException} 503 when the integration is not configured.
 */
export function startGoogleConnect({
    ctx,
    request
}: {
    readonly ctx: Context;
    readonly request: ConsumedCalendarOAuthState;
}): z.infer<typeof ConnectGoogleResponseSchema> {
    if (!env.HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID || !env.HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI) {
        throw new HTTPException(503, {
            message: 'Google Calendar sync is not configured'
        });
    }

    const state = generateCalendarOAuthState(request);

    // Double-submit CSRF cookie: the public callback re-checks that the
    // browser completing the flow presents this same state via cookie, so
    // an attacker cannot hand a victim a callback URL carrying the
    // attacker's own state (login-CSRF / calendar hijack). SameSite=Lax so
    // the cookie still rides Google's top-level redirect back to the
    // callback; HttpOnly so page scripts can't read it; Secure in prod.
    setCookie(ctx, CALENDAR_OAUTH_STATE_COOKIE, state, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: env.NODE_ENV === 'production',
        path: '/',
        maxAge: CALENDAR_OAUTH_STATE_COOKIE_MAX_AGE_S
    });

    const authorizeUrl = new URL(GOOGLE_AUTHORIZATION_URL);
    authorizeUrl.searchParams.set('client_id', env.HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID);
    authorizeUrl.searchParams.set('redirect_uri', env.HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('scope', CALENDAR_READONLY_SCOPE);
    // access_type=offline + prompt=consent are REQUIRED for Google to return
    // a refresh_token (without it there is no way to refresh the access token
    // and the connection dies at the first expiry).
    authorizeUrl.searchParams.set('access_type', 'offline');
    authorizeUrl.searchParams.set('prompt', 'consent');
    authorizeUrl.searchParams.set('state', state);

    return { authorizeUrl: authorizeUrl.toString() };
}

/** The refusals that listing the calendars and choosing one have in common. */
const notConnected = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.NOT_FOUND,
        'There is no active Google Calendar connection for this accommodation.'
    );
const googleUnavailable = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.SERVICE_UNAVAILABLE,
        'We could not read your Google calendars. Try again in a moment.'
    );

/**
 * Lists the calendars of the connected account and which one is synced.
 *
 * @param scope - The unit or common listing, already authorized.
 * @throws {ServiceError} `NOT_FOUND` without an active connection, `SERVICE_UNAVAILABLE` when
 *   Google cannot be read.
 */
export async function readGoogleCalendars(
    scope: CalendarOwnerScope
): Promise<GoogleCalendarListResponse> {
    const result = await listGoogleCalendars(scope);
    if (result.status === 'not_connected') throw notConnected();
    if (result.status === 'upstream_error') throw googleUnavailable();
    return {
        calendars: [...result.calendars],
        selectedCalendarId: result.selectedCalendarId,
        storedCalendarMissing: result.storedCalendarMissing
    };
}

/**
 * Chooses the calendar to sync and syncs it.
 *
 * @param input.scope - The unit or common listing, already authorized.
 * @param input.calendarId - One of the calendars of the connected account.
 * @param input.eventScope - Which events block days (HOS-4604); omitted, the stored one stays.
 * @throws {ServiceError} `NOT_FOUND`, `VALIDATION_ERROR` when it is not one of the account,
 *   `SERVICE_UNAVAILABLE`, or `CALENDAR_ALREADY_CONNECTED` (409), which leaves the previous one.
 */
export async function chooseGoogleCalendar({
    scope,
    calendarId,
    eventScope
}: {
    readonly scope: CalendarOwnerScope;
    readonly calendarId: string;
    readonly eventScope?: CalendarEventScopeEnum;
}): Promise<SelectGoogleCalendarResponse> {
    const result = await selectGoogleCalendar({ ...scope, calendarId, eventScope });
    switch (result.status) {
        case 'not_connected':
            throw notConnected();
        case 'invalid_calendar':
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'That calendar does not belong to the connected Google account.'
            );
        case 'upstream_error':
            throw googleUnavailable();
        case 'ok':
            return {
                calendarId: result.calendarId,
                calendarName: result.calendarName,
                sync: result.sync
            };
    }
}
