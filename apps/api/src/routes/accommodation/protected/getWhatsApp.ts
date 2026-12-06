/**
 * GET /api/v1/protected/accommodations/:id/whatsapp (HOS-2709).
 *
 * Any signed-in account (free or VIP) reads the owner's configured WhatsApp
 * number of a PUBLISHED accommodation. No plan, role or entitlement is checked
 * (owner decision 2026-11-29). The response is per-viewer and
 * `private, no-store` on success and on error; the shared-cached public payload
 * carries only the owner-derived `hasWhatsapp` flag, never the number.
 */

import { ServiceErrorCode } from '@repo/schemas';
import { AccommodationService, resolveListingWhatsappForViewer } from '@repo/service-core';

import { privateNoStoreMiddleware } from '../../../middlewares/private-no-store';
import { createPerRouteRateLimitMiddleware } from '../../../middlewares/rate-limit';
import { getActorFromContext, isGuestActor } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { apiLogger } from '../../../utils/logger';

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * Builds the viewer payload from the single listing policy.
 *
 * `entitled` and `direct` are kept for the rollout window, when an older web
 * build may still read them. They are DERIVED from the new rule (a number means
 * both are true), never from plans or entitlements.
 *
 * @param params.number - The configured number, or `null`.
 * @returns The viewer-safe payload `{ number, direct, entitled }`.
 */
export function resolveWhatsAppPayload({ number }: { readonly number: string | null }): {
    number: string | null;
    direct: boolean;
    entitled: boolean;
} {
    return { number, direct: number !== null, entitled: true };
}

const app = createRouter();

// Per-viewer contact reveal: never cached, and bounded per client so a script
// cannot walk accommodation ids (same order as the venue and experience reads).
app.use('/:id/whatsapp', createPerRouteRateLimitMiddleware({ requests: 20, windowMs: 60_000 }));
app.use('/:id/whatsapp', privateNoStoreMiddleware());

app.get('/:id/whatsapp', async (c) => {
    const actor = getActorFromContext(c);

    // Auth check — only authenticated users can ever reach a gated number.
    // Anonymous visitors get the upsell rendered by the web instead.
    if (isGuestActor(actor)) {
        return c.json(
            {
                success: false,
                error: { message: 'Authentication required', code: ServiceErrorCode.UNAUTHORIZED }
            },
            401
        );
    }

    const id = c.req.param('id');
    if (!id) {
        return c.json(
            {
                success: false,
                error: {
                    message: 'Accommodation ID is required',
                    code: ServiceErrorCode.VALIDATION_ERROR
                }
            },
            400
        );
    }

    const result = await accommodationService.getById(actor, id);

    if (result.error) {
        return c.json(
            {
                success: false,
                error: { message: result.error.message, code: result.error.code }
            },
            result.error.code === ServiceErrorCode.NOT_FOUND ? 404 : 400
        );
    }

    const accommodation = result.data ?? null;

    const outcome = resolveListingWhatsappForViewer({ listing: accommodation });
    if (!outcome.found) {
        return c.json(
            {
                success: false,
                error: { message: 'Accommodation not found', code: ServiceErrorCode.NOT_FOUND }
            },
            404
        );
    }
    const payload = resolveWhatsAppPayload({ number: outcome.number });

    apiLogger.debug(`WhatsApp resolved for ${id}: hasNumber=${payload.number !== null}`);

    return c.json({ success: true, data: payload }, 200);
});

export { app as protectedGetWhatsAppRoute };
