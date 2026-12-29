/**
 * Protected update user endpoint
 * Allows users to update their own profile
 */
import { UserIdSchema, UserSelfSchema, type UserUpdateInput } from '@repo/schemas';
import { ServiceError, UserService } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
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
 * PUT /api/v1/protected/users/:id
 * Update user - Protected endpoint
 * Users can only update their own profile
 */
export const protectedUpdateUserRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}',
    summary: 'Update user',
    description: 'Updates user information. Users can only update their own profile.',
    tags: ['Users'],
    requestParams: {
        id: UserIdSchema
    },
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
        const { id } = params;
        // `birthDate` arrives as a `YYYY-MM-DD` string / `''` / `null` per
        // `BirthDateHttpInputSchema` and is converted to the domain `Date |
        // null` shape `UserService.update` expects (BETA-34).
        const userData = withDomainBirthDate(body) as UserUpdateInput;

        // Field-level permissions: `UserSelfUpdateInputSchema` constrains
        // `settings` to the web-scoped allowlist at the validator layer, so
        // Zod rejects admin keys with 400 before this handler runs. The
        // post-parse check below is kept as defence-in-depth only.
        // SPEC-096 / REQ-096-05 / T-032.
        if (body && Object.hasOwn(body, 'settings')) {
            validateProtectedSettings((body as { settings?: unknown }).settings);
            assertNoConsentChange({ c: ctx, settings: (body as { settings?: unknown }).settings });
        }

        const result = await userService.update(actor, id as string, userData);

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
    }
});
