/**
 * GET /api/v1/protected/experiences/:id/whatsapp (HOS-2709)
 *
 * The number behind the WhatsApp button of an experience, for any signed-in
 * account (free or VIP; no plan, role or entitlement is checked). The public
 * page is session-blind and edge-cached, so the number is NEVER in the HTML or
 * the public payload: a client island asks here, with the visitor's session.
 *
 * Answers (error contract order): 401 for a guest (the protected tier rejects it
 * before the handler), 400 for a malformed id, 404 for an unknown, unpublished
 * or deleted experience (indistinguishable). For a published experience it
 * answers 200 with `{ number }`, `null` when the owner configured none.
 * Per-viewer, `private, no-store` on success and on error.
 *
 * @module routes/experience/protected/getWhatsapp
 */
import {
    ExperienceService,
    entityNotFoundError,
    resolveListingWhatsappForViewer
} from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { privateNoStoreMiddleware } from '../../../middlewares/private-no-store';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/** Response of the endpoint. */
const ExperienceWhatsappResponseSchema = z.object({
    number: z.string().nullable()
});

/** Reads the number. Exported standalone so the route test can call it directly. */
export async function handleGetExperienceWhatsapp(_ctx: Context, params: Record<string, unknown>) {
    // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`, the
    // same accessor the venue contact routes use.
    const model = (
        experienceService as unknown as {
            model: { findOne: (where: { id: string }) => Promise<unknown> };
        }
    ).model;
    const row = await model.findOne({ id: params.id as string });
    const outcome = resolveListingWhatsappForViewer({
        listing: (row ?? null) as Parameters<typeof resolveListingWhatsappForViewer>[0]['listing']
    });
    if (!outcome.found) {
        throw entityNotFoundError({ entityName: ExperienceService.ENTITY_NAME });
    }
    return { number: outcome.number };
}

export const protectedGetExperienceWhatsappRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/whatsapp',
    summary: 'Get the WhatsApp number of an experience (signed-in visitors)',
    description:
        "Returns the experience's WhatsApp number to any signed-in visitor of a published experience. Per-viewer, private and uncached.",
    tags: ['Experience'],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: ExperienceWhatsappResponseSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleGetExperienceWhatsapp(ctx, params),
    options: {
        // A contact reveal for any signed-in account: bounded per client, same
        // order as the accommodation and venue reads.
        customRateLimit: { requests: 20, windowMs: 60_000 },
        middlewares: [privateNoStoreMiddleware()]
    }
});
