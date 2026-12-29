/**
 * Protected patch user endpoint
 * Allows users to partially update their own profile
 */
import { UserIdSchema, UserSelfSchema } from '@repo/schemas';
import { ServiceError, UserService } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { transformApiInputToDomain } from '../../../utils/openapi-schema';
import { createProtectedRoute } from '../../../utils/route-factory';
import { withDomainBirthDate } from '../../../utils/user-birth-date';
import { userCache } from '../../../utils/user-cache';
import { readBanTargetPermissions } from '../admin/ban-target-permissions';
import { createTargetRuleResponse } from '../admin/target-rule-response';
import {
    assertNoConsentChange,
    UserSelfUpdateInputSchema,
    validateProtectedSettings
} from './self-update';

const userService = new UserService({
    logger: apiLogger,
    readTargetPermissions: readBanTargetPermissions
});

/**
 * PATCH /api/v1/protected/users/:id
 * Partial update user - Protected endpoint
 * Users can only update their own profile
 */
export const protectedPatchUserRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}',
    summary: 'Partial update user',
    description:
        'Updates specific fields of user profile. Users can only update their own profile.',
    tags: ['Users'],
    requestParams: { id: UserIdSchema },
    requestBody: UserSelfUpdateInputSchema,
    // Self-scoped response: keep contactInfo/location/socialNetworks (UserSelfSchema JSDoc).
    responseSchema: UserSelfSchema,
    // Ownership is enforced by UserService._canUpdate() which checks actor.id === entity.id
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;

        // Field-level permissions: `UserSelfUpdateInputSchema` constrains
        // `settings` to the four web-scoped keys at the Zod-validator layer
        // (admin keys are rejected with 400 by strict-mode parsing). The
        // post-parse runtime check below is kept as a defence-in-depth
        // safety net — it currently cannot fire because Zod would have
        // rejected an admin key earlier, but it documents the contract for
        // future readers and guards against a schema regression.
        if (body && Object.hasOwn(body, 'settings')) {
            validateProtectedSettings((body as { settings?: unknown }).settings);
            assertNoConsentChange({ c: ctx, settings: (body as { settings?: unknown }).settings });
        }

        // Transform API input (string dates) to domain format (Date objects).
        // `birthDate` is NOT touched by transformApiInputToDomain (its
        // `YYYY-MM-DD` shape doesn't match the ISO-datetime detector), so it
        // is converted explicitly afterwards (BETA-34).
        const domainInput = withDomainBirthDate(transformApiInputToDomain(body));

        const result = await userService.update(actor, id, domainInput as never);

        if (result.error) {
            const refused = createTargetRuleResponse({ ctx, error: result.error });
            if (refused) return refused;
            throw new ServiceError(result.error.code, result.error.message);
        }

        // Invalidate cache for the updated user
        if (result.data?.id) {
            userCache.invalidate(result.data.id);
        }

        return result.data;
    },
    options: {
        // 60/min is generous enough for human-driven flows on the settings page
        // (e.g. rapidly toggling several notification preferences in a row) while
        // still defending the endpoint against automated abuse. Bumped from 20
        // because 20/min was too tight when combined with reads on the same path
        // historically sharing the bucket (now fixed by method-scoped keys).
        customRateLimit: { requests: 60, windowMs: 60000 }
    }
});
