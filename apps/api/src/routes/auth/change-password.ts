/**
 * Change Password Endpoint
 * Allows authenticated users to change their password.
 * Also clears the passwordChangeRequired flag and the mustChangePassword
 * column (SPEC-239 T-041: venue or experience owner forced-password-change gate), and
 * closes every other session of the account, of the web and of the panel (HOS-4419).
 */
import { accounts, getDb, UserModel, users } from '@repo/db';
import {
    ChangePasswordInputSchema,
    ChangePasswordResponseSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { revokeUserSessions, ServiceError, withServiceTransaction } from '@repo/service-core';
import { compare, hash } from 'bcryptjs';
import { and, eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { declareActAs } from '../../middlewares/act-as-class';
import { resolveClientIp } from '../../middlewares/rate-limit';
import { AuditEventType, auditLog } from '../../utils/audit-logger';
import { describeErrorSafely } from '../../utils/describe-error-safely';
import { apiLogger } from '../../utils/logger';
import { createSimpleRoute } from '../../utils/route-factory';

export const changePasswordRoute = createSimpleRoute({
    method: 'post',
    path: '/change-password',
    options: { middlewares: [declareActAs('DENY')] },
    summary: 'Change current user password',
    description:
        'Changes the authenticated user password, clears the forced password change flag and closes every other session of the account.',
    tags: ['Auth'],
    responseSchema: ChangePasswordResponseSchema,
    handler: async (c: Context) => {
        const user = c.get('user');
        if (!user?.id) {
            throw new HTTPException(401, { message: 'Authentication required' });
        }

        // The change keeps THIS session and closes the others: without knowing which one
        // it is, it would close them all or none.
        const currentSessionId = c.get('session')?.id;
        if (!currentSessionId) {
            throw new HTTPException(401, { message: 'Authentication required' });
        }

        const body = await c.req.json();
        const { currentPassword, newPassword } = ChangePasswordInputSchema.parse(body);

        // Read credential account and verify password BEFORE opening the transaction —
        // bcrypt.compare is CPU-bound and should not hold a DB connection open.
        const db = getDb();

        const [account] = await db
            .select()
            .from(accounts)
            .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, 'credential')))
            .limit(1);

        if (!account?.password) {
            throw new HTTPException(400, { message: 'No credential account found' });
        }

        // 2. Verify current password (outside tx — CPU-bound, no DB needed)
        const isValid = await compare(currentPassword, account.password);
        if (!isValid) {
            // HOS-612: a raw `HTTPException` carries no ServiceErrorCode, so the
            // client's `code === 'PASSWORD_INCORRECT'` check never matched and
            // the raw English message leaked through. `ChangePasswordForm.client.tsx`
            // already knows how to translate this exact code — it just never
            // received it.
            throw new ServiceError(
                ServiceErrorCode.PASSWORD_INCORRECT,
                'Current password is incorrect'
            );
        }

        // 3. Hash new password (outside tx — CPU-bound, no DB needed)
        const hashedPassword = await hash(newPassword, 12);

        // 4 & 5. Atomically update accounts + clear passwordChangeRequired flag.
        // Both writes must succeed together: a partial update (password changed but
        // flag not cleared, or vice-versa) would leave the user in an inconsistent state.
        const { revokedCount } = await withServiceTransaction(async (ctx) => {
            // biome-ignore lint/style/noNonNullAssertion: tx is always defined inside withServiceTransaction
            const tx = ctx.tx!;

            // 4. Update password in accounts table
            await tx
                .update(accounts)
                .set({ password: hashedPassword, updatedAt: new Date() })
                .where(eq(accounts.id, account.id));

            // 5. Clear legacy passwordChangeRequired flag (adminInfo) + SPEC-239
            //    mustChangePassword column so the venue or experience owner gate is lifted.
            try {
                const userModel = new UserModel();
                const dbUser = await userModel.findById(user.id, tx);

                if (dbUser?.adminInfo?.passwordChangeRequired) {
                    await userModel.update(
                        { id: user.id },
                        { adminInfo: { ...dbUser.adminInfo, passwordChangeRequired: false } },
                        tx
                    );
                }

                // SPEC-239 T-041: unconditionally clear mustChangePassword column so
                // the mustChangePasswordGate middleware stops blocking this user.
                // We use a raw update on the users table because UserModel.update
                // routes through the Zod update schema which may not expose this
                // column. The `users` Drizzle table reference is imported at the
                // top of this file from @repo/db.
                await tx
                    .update(users)
                    .set({ mustChangePassword: false, updatedAt: new Date() })
                    .where(eq(users.id, user.id));
            } catch (error) {
                apiLogger.warn({
                    message: 'Failed to clear passwordChangeRequired / mustChangePassword flags',
                    error: describeErrorSafely(error)
                });
                // Non-fatal: password update must still commit even if flag clear fails
            }

            // 6. Close the other sessions (HOS-4419). Fatal, so outside the `try`: a new
            //    password that leaves a stolen session alive must not be reported as done.
            return revokeUserSessions({
                userId: user.id,
                exceptSessionId: currentSessionId,
                tx
            });
        });

        apiLogger.info({ message: `Password changed for user ${user.id}` });

        auditLog({
            auditEvent: AuditEventType.AUTH_PASSWORD_CHANGED,
            actorId: user.id,
            // Never the rate-limit key, which can be a header the caller wrote.
            ip: resolveClientIp({ c }).trustedIp,
            surface: c.get('authSurface'),
            revokedCount
        });

        return {
            success: true,
            message: 'Password changed successfully',
            otherSessionsClosed: revokedCount
        };
    }
});
