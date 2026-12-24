/**
 * POST /api/v1/protected/accommodations/:id/calendar-sync/connect-google
 *
 * Owner self-service: start the Google Calendar connect (OAuth) flow for an
 * accommodation (HOS-157 Phase 2 — Layer 4, spec section 6).
 *
 * Gate model (mirrors the manual occupancy write routes): ownership +
 * `ACCOMMODATION_OCCUPANCY_MANAGE` are enforced inline via
 * `assertOccupancyManageAccess`; external calendar connections run without
 * the former billing entitlement during the transition.
 * The listing access resolver requires the route capability on the owner.
 *
 * The handler does NOT redirect the browser itself — it returns the Google
 * authorization URL so the web app (which made an authenticated fetch) can
 * navigate the user there. The one-time CSRF `state` binds the accommodation +
 * user server-side (see `calendar-oauth-state.ts`); `access_type=offline` +
 * `prompt=consent` guarantee Google issues a refresh token.
 *
 * @module routes/accommodation/protected/calendarConnectGoogle
 */

import { AccommodationIdSchema, VerticalEnum } from '@repo/schemas';
import { assertOccupancyManageAccess } from '@repo/service-core';
import type { Context } from 'hono';
import { setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import {
    CALENDAR_OAUTH_STATE_COOKIE,
    CALENDAR_OAUTH_STATE_COOKIE_MAX_AGE_S,
    generateCalendarOAuthState
} from '../../../services/google-calendar/calendar-oauth-state';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Google's OAuth 2.0 authorization endpoint. */
const GOOGLE_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Read-only Calendar scope — the ONLY scope this integration ever requests. */
const CALENDAR_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

const ConnectGoogleResponseSchema = z.object({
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

const ConnectGoogleBodySchema = z.object({
    returnTo: SafeReturnToSchema.optional()
});

/**
 * POST /api/v1/protected/accommodations/:id/calendar-sync/connect-google
 *
 * Returns the Google OAuth authorization URL the web app should send the host
 * to. Requires ownership + `ACCOMMODATION_OCCUPANCY_MANAGE` and a live
 * `CAN_SYNC_EXTERNAL_CALENDAR` entitlement.
 */
export const protectedCalendarConnectGoogleRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/calendar-sync/connect-google',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose (HOS-1809): the route's contract is the `externalSync`
        // trait key ALONE, exactly what the literal capability asked before. A
        // `write` intent would also demand the section key and change the
        // entitlement answered to an owner who lacks both.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Start the Google Calendar connect flow (owner)',
    description:
        'Returns the Google OAuth authorization URL for connecting an accommodation to a ' +
        'Google Calendar for occupancy sync. Requires ACCOMMODATION_OCCUPANCY_MANAGE, ' +
        'ownership, and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    requestBody: ConnectGoogleBodySchema,
    responseSchema: ConnectGoogleResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;
        const returnTo = (body as { returnTo?: string }).returnTo;

        // Ownership + MANAGE (throws ServiceError NOT_FOUND / FORBIDDEN).
        await assertOccupancyManageAccess({ actor, accommodationId });

        if (!env.HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID || !env.HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI) {
            throw new HTTPException(503, {
                message: 'Google Calendar sync is not configured'
            });
        }

        const state = generateCalendarOAuthState({
            accommodationId,
            userId: actor.id,
            ...(returnTo === undefined ? {} : { returnTo })
        });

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
});
