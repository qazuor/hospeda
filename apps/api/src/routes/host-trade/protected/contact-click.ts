/**
 * Directory provider contact attempts (HOS-920, delivered by HOS-2187).
 *
 * ```
 * POST /api/v1/protected/host-trades/{id}/contact-click
 * GET  /api/v1/protected/host-trades/mine/contact-stats
 * ```
 *
 * ## What counts
 *
 * One tap on an OUTBOUND contact link of a provider (phone, WhatsApp, web or
 * email) by a signed-in directory viewer. Opening the contact dialog is not
 * counted: the web calls this from the anchor, never from the dialog trigger.
 * The four channels are one number on purpose ("contact attempts").
 *
 * ## The write is silent
 *
 * `POST` answers 202 `{ accepted: true }` whether the tap was recorded, dropped
 * (unknown, inactive or revoked provider, the provider's own tap) or lost to a
 * DB error, like every other telemetry beacon, so no answer is an oracle. The
 * `reason` goes to the debug log only. Dedup is one count per (account,
 * provider, 30-minute bucket), applied at read time. The stored key is a
 * pseudonymous HMAC of the account (`computeAccountKey`), never the user id.
 *
 * Gate: `HOST_TRADE_VIEW`, the directory's own gate (a viewer who cannot see
 * the directory cannot tap it).
 *
 * ## The read is the provider's own
 *
 * `GET /mine/contact-stats` is authorised by ROW OWNERSHIP like the rest of
 * `/mine` (a provider holds no `HOST_TRADE_*` permission) and is bound to
 * `owner_user_id`. A caller who owns no listing gets 404. The total is
 * lifetime-to-date since tracking began and survives the monthly rollup and the
 * 120-day purge without a jump or a drop.
 *
 * @module routes/host-trade/protected/contact-click
 */

import { PermissionEnum, ProviderContactStatsSchema, ServiceErrorCode } from '@repo/schemas';
import { ProviderContactService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { computeAccountKey } from '../../../utils/visitor-hash';

const providerContactService = new ProviderContactService({ logger: apiLogger });

/** Always `{ accepted: true }`: a record, a drop and a DB outage look identical. */
const ContactClickResponseSchema = z.object({ accepted: z.boolean() });

/**
 * Handler of the contact-click write. Exported standalone so it is unit-testable
 * against a mocked `Context` without booting Hono.
 *
 * @param ctx - The Hono request context.
 * @param params - Route params (`id`).
 * @returns `{ accepted: true }`, always.
 */
export async function handleRecordContactClick(ctx: Context, params: Record<string, unknown>) {
    const actor = getActorFromContext(ctx);
    const providerId = params.id as string;
    const result = await providerContactService.recordContactClick({
        providerId,
        actorUserId: actor.id,
        accountKey: computeAccountKey({
            userId: actor.id,
            secret: env.HOSPEDA_VIEWS_HASH_SECRET,
            purpose: 'provider-contact-account'
        })
    });
    if (!result.recorded) {
        // Logged, never surfaced.
        apiLogger.debug(
            { providerId, reason: result.reason },
            'Provider contact click not recorded (silenced)'
        );
    }
    return { accepted: true };
}

/**
 * Handler of the provider's own contact total.
 *
 * @param ctx - The Hono request context.
 * @returns The lifetime-to-date total and when measuring began.
 * @throws {ServiceError} `NOT_FOUND` when the caller owns no provider listing.
 */
export async function handleGetMyContactStats(ctx: Context) {
    const actor = getActorFromContext(ctx);
    const stats = await providerContactService.getOwnerContactStats({ ownerUserId: actor.id });
    if (!stats) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Host trade listing not found');
    }
    return stats;
}

/** POST /api/v1/protected/host-trades/{id}/contact-click */
export const protectedRecordProviderContactClickRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/contact-click',
    summary: 'Record a tap on a provider contact link',
    description:
        'Records that the signed-in directory viewer followed an outbound contact link of a provider. Fire-and-forget: always 202. One count per account, provider and 30-minute bucket; the provider own taps and inactive providers count zero.',
    tags: ['HostTrades'],
    requiredPermissions: [PermissionEnum.HOST_TRADE_VIEW],
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: ContactClickResponseSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleRecordContactClick(ctx, params),
    successStatusCode: 202,
    options: {
        customRateLimit: { requests: 30, windowMs: 60_000 }
    }
});

/** GET /api/v1/protected/host-trades/mine/contact-stats */
export const protectedGetMyContactStatsRoute = createProtectedRoute({
    method: 'get',
    path: '/mine/contact-stats',
    summary: 'Get the contact attempts of my provider listing',
    description:
        'Returns the total contact attempts (outbound taps on phone, WhatsApp, web or email) of the providers the caller owns, lifetime-to-date since tracking began. Authorised by row ownership; 404 when the caller owns no listing.',
    tags: ['HostTrades'],
    responseSchema: ProviderContactStatsSchema,
    handler: async (ctx: Context) => handleGetMyContactStats(ctx),
    options: {
        customRateLimit: { requests: 60, windowMs: 60_000 }
    }
});
