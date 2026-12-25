/**
 * @route GET /api/v1/protected/profile/status
 *
 * Profile status endpoint (SPEC-113 T-113-06).
 *
 * Returns the two profile-completion flags plus account-type information for
 * the authenticated user.  The web middleware calls this in parallel with the
 * session check on every protected route so it can decide whether to redirect
 * the user to `completar-perfil/` or `agregar-contrasena/`.
 *
 * Deliberately returns only the minimum flags needed by the middleware — it is
 * NOT a full user profile endpoint.
 */

import { accounts, eq, getDb, users as usersTable } from '@repo/db';
import { ProfileStatusResponseSchema, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { canChooseProfileNewsletter } from './newsletter-choice';

/**
 * GET /api/v1/protected/profile/status
 *
 * Returns profile completion flags and account-type info for the authenticated
 * user, with initial newsletter eligibility.
 */
export const profileStatusRoute = createProtectedRoute({
    method: 'get',
    path: '/status',
    summary: 'Get profile completion status for the authenticated user',
    description:
        'Returns profile completion and account-type flags, including whether onboarding should offer a newsletter choice.',
    tags: ['Profile'],
    responseSchema: ProfileStatusResponseSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        const db = getDb();

        const [userRows, userAccounts, canChooseNewsletter] = await Promise.all([
            db
                .select({
                    profileCompleted: usersTable.profileCompleted,
                    setPasswordPrompted: usersTable.setPasswordPrompted,
                    claimedAt: usersTable.claimedAt
                })
                .from(usersTable)
                .where(eq(usersTable.id, actor.id))
                .limit(1),
            db
                .select({ providerId: accounts.providerId })
                .from(accounts)
                .where(eq(accounts.userId, actor.id)),
            canChooseProfileNewsletter({ userId: actor.id })
        ]);

        const userRow = userRows[0];
        if (!userRow) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'User not found');
        }

        const hasOAuthAccount = userAccounts.some((a) =>
            ['google', 'facebook'].includes(a.providerId)
        );
        const hasCredentialAccount = userAccounts.some((a) => a.providerId === 'credential');

        return {
            profileCompleted: userRow.profileCompleted ?? false,
            setPasswordPrompted: userRow.setPasswordPrompted ?? false,
            hasOAuthAccount,
            hasCredentialAccount,
            canChooseNewsletter,
            // Nobody claims an account without accepting the terms.
            termsAccepted: userRow.claimedAt !== null
        };
    }
});
