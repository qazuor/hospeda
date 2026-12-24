/**
 * POST /api/v1/protected/price-alerts
 * Subscribe to price-drop alerts for an accommodation — Protected endpoint.
 *
 * The response denormalizes `accommodationName` from a fresh accommodation
 * read — `AlertSubscriptionService.create()` does not re-fetch relations on
 * write (no `getDefaultWriteResponseRelations()` override), so the created
 * entity comes back flat with no `.accommodation` object attached.
 *
 * Returns 201 Created (default POST status).
 */

import type { CreatePriceAlertInput } from '@repo/schemas';
import { CreatePriceAlertInputSchema, PriceAlertResponseSchema, VerticalEnum } from '@repo/schemas';
import { AccommodationService, AlertSubscriptionService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { enforceUserGate } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const alertSubscriptionService = new AlertSubscriptionService({ logger: apiLogger });
const accommodationService = new AccommodationService({ logger: apiLogger });

export const createPriceAlertRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/',
    summary: 'Subscribe to price-drop alerts',
    description:
        'Creates a price-alert subscription for the authenticated actor on an accommodation or experience.',
    tags: ['Price Alerts'],
    requestBody: CreatePriceAlertInputSchema,
    responseSchema: PriceAlertResponseSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const input = body as CreatePriceAlertInput;
        const experience = input.experienceId
            ? await alertSubscriptionService.getPublishedExperience({
                  experienceId: input.experienceId
              })
            : undefined;

        await enforceUserGate({
            userId: actor.id,
            vertical: VerticalEnum.TOURIST,
            keys: ['price_alerts'],
            limit: async () => {
                const countResult = await alertSubscriptionService.countActive(actor);
                return {
                    key: 'max_active_alerts',
                    requested: (countResult.error ? 0 : (countResult.data?.count ?? 0)) + 1
                };
            }
        });

        const result = await alertSubscriptionService.create(actor, input);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        // biome-ignore lint/style/noNonNullAssertion: result.data is guaranteed when result.error is absent
        const alert = result.data!;

        if (experience) {
            return { ...alert, accommodationName: '', experienceName: experience.name };
        }
        const accommodationResult = alert.accommodationId
            ? await accommodationService.getById(actor, alert.accommodationId)
            : undefined;
        const accommodationName = accommodationResult?.error
            ? ''
            : (accommodationResult?.data?.name ?? '');

        return { ...alert, accommodationName };
    }
});
