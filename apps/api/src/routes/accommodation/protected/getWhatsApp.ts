/**
 * GET /api/v1/protected/accommodations/:id/whatsapp (HOS-2709).
 *
 * Any signed-in account (free or VIP) reads the owner's configured WhatsApp
 * number of a PUBLISHED accommodation. No plan, role or entitlement is checked
 * (owner decision 2026-11-29). The response is per-viewer and
 * `private, no-store` on success and on error; the shared-cached public payload
 * carries only the owner-derived `hasWhatsapp` flag, never the number.
 */

import { AccommodationIdSchema, ServiceErrorCode } from '@repo/schemas';
import { AccommodationService, resolveListingWhatsappForViewer } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';

import { protectedAuthMiddleware } from '../../../middlewares/authorization';
import { createWhatsappReadRateLimits } from '../../../middlewares/whatsapp-read-guards';
import { getActorFromContext } from '../../../utils/actor';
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

// Per-viewer contact reveal: never cached, and bounded by the budget the three
// WhatsApp reads share, per user and per IP, so a script cannot walk listing ids.
// `private, no-store` on every answer is set at the app level (`whatsappReadNoStore`),
// so it also covers the errors produced before this router runs.
app.use('/:id/whatsapp', protectedAuthMiddleware());
for (const limiter of createWhatsappReadRateLimits()) app.use('/:id/whatsapp', limiter);

app.get('/:id/whatsapp', async (c) => {
    const actor = getActorFromContext(c);

    const parsedId = AccommodationIdSchema.safeParse(c.req.param('id'));
    if (!parsedId.success) {
        return c.json(
            {
                success: false,
                error: {
                    message: 'Invalid accommodation ID',
                    code: ServiceErrorCode.VALIDATION_ERROR
                }
            },
            400
        );
    }
    const id = parsedId.data;

    const result = await accommodationService.getById(actor, id);

    if (
        result.error &&
        result.error.code !== ServiceErrorCode.NOT_FOUND &&
        result.error.code !== ServiceErrorCode.GONE
    ) {
        throw new ServiceError(result.error.code, result.error.message);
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
