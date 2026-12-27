/**
 * @file auth-session-hooks.ts
 * @description Better Auth `databaseHooks.session.create` hooks, extracted
 * from `auth.ts` (HOS-2766) so each Better Auth instance (one per surface)
 * can share them. Hooks declared inline inside `betterAuth({...})` cannot be
 * imported or unit tested, which is why they live here.
 */

import { AnalyticsEvents } from '@repo/analytics';
import type { AuthSurface } from '@repo/config';
import { and, asc, eq, getDb, isNull, sessions, userRole } from '@repo/db';
import { createLogger } from '@repo/logger';
import { RoleEnum } from '@repo/schemas';
import { APIError } from 'better-auth/api';
import { captureServerAnalyticsEvent } from './analytics-client';
import { isUserSoftDeleted } from './auth-deleted-user-guard';
import { resolveSignInVisitor, type SignupContextLike } from './auth-signup-analytics';
import { assertAccountClaimed, resumeInterruptedClaim } from './auth-unclaimed-guard';
import { resolveSessionAuthMethod } from './session-auth-method';

const logger = createLogger('auth');

/**
 * Maximum number of concurrent active sessions per user.
 *
 * When a new session is created and the user already has this many active
 * sessions, the oldest session (by `createdAt`) is deleted automatically
 * (FIFO eviction). This prevents unbounded session accumulation from
 * forgotten log-ins on multiple devices.
 *
 * Value chosen to accommodate legitimate multi-device usage (phone, tablet,
 * desktop, work computer) while bounding the attack surface.
 */
export const MAX_SESSIONS_PER_USER = 10;

/**
 * Minimal structural shape of the Better Auth endpoint context the session
 * hooks read. Loose on purpose so the real `GenericEndpointContext` is accepted.
 */
export interface SessionHookContext extends SignupContextLike {
    readonly params?: Record<string, string | undefined>;
}

function resolveAnalyticsUserType(
    roles: readonly (string | null | undefined)[]
): 'staff' | 'owner' | 'tourist' {
    if (
        roles.includes(RoleEnum.ADMIN) ||
        roles.includes(RoleEnum.CLIENT_MANAGER) ||
        roles.includes(RoleEnum.SUPER_ADMIN) ||
        roles.includes(RoleEnum.EDITOR)
    ) {
        return 'staff';
    }
    if (
        roles.includes(RoleEnum.HOST) ||
        roles.includes(RoleEnum.VENUE_OWNER) ||
        roles.includes(RoleEnum.EXPERIENCE_OWNER)
    ) {
        return 'owner';
    }
    return 'tourist';
}

/**
 * Input for {@link createSessionCreateBefore}. RO-RO.
 */
export interface CreateSessionCreateBeforeInput {
    /**
     * The surface the hook is built for. It is written on every session the
     * hook lets through, and the per-user cap counts only this surface's rows
     * (HOS-2766 AC-5): a web sign-in never evicts an admin session.
     */
    readonly surface: AuthSurface;
    /**
     * Longest life of a new session, in seconds. Better Auth gives a sign-in
     * with `rememberMe: false` a fixed 24 hours whatever `session.expiresIn`
     * says, which is longer than an admin session may last (HOS-4417).
     */
    readonly maxLifetimeSeconds?: number;
}

/**
 * Shortens an expiry that goes past the longest life allowed. Never extends it.
 */
function capExpiry({
    expiresAt,
    maxLifetimeSeconds
}: {
    readonly expiresAt: unknown;
    readonly maxLifetimeSeconds: number | undefined;
}): { readonly expiresAt?: Date } {
    if (maxLifetimeSeconds === undefined || !(expiresAt instanceof Date)) return {};
    const latest = new Date(Date.now() + maxLifetimeSeconds * 1000);
    return expiresAt > latest ? { expiresAt: latest } : {};
}

/**
 * Builds the `session.create.before` hook.
 *
 * - H-163: refuses a deleted account BEFORE anything else. Deleting an account
 *   writes `users.deleted_at` and leaves the credential row untouched, so the
 *   password keeps verifying; this is the single choke point every credential
 *   type (OAuth included) must pass. It runs before the eviction on purpose: a
 *   refused sign-in must not cost a live session its slot.
 * - Enforces the per-user, per-surface concurrent session cap (FIFO
 *   eviction). Never blocks session creation.
 * - Records how the session was authenticated (`authMethod`) and which app
 *   minted it (`surface`).
 * - Caps the expiry at the surface's session lifetime.
 *
 * @param input - {@link CreateSessionCreateBeforeInput}
 * @returns The hook to install under `databaseHooks.session.create.before`.
 */
export function createSessionCreateBefore({
    surface,
    maxLifetimeSeconds
}: CreateSessionCreateBeforeInput) {
    return async <TSession extends { readonly userId: string }>(
        session: TSession,
        context: SessionHookContext | null | undefined
    ) => {
        const db = getDb();
        const userId = session.userId;

        if (await isUserSoftDeleted({ userId })) {
            logger.warn({ userId }, 'Refused session creation for a deleted account');
            throw new APIError('FORBIDDEN', {
                message: 'This account has been deleted.',
                code: 'ACCOUNT_DELETED'
            });
        }

        // HOS-354: an operator entering this account takes no slot and evicts nobody.
        const isActAs = Boolean((session as { readonly impersonatedBy?: unknown }).impersonatedBy);
        if (!isActAs) await assertAccountClaimed({ userId });

        // Fetch this user's existing sessions of the same surface, oldest first
        const existingSessions = isActAs
            ? []
            : await db
                  .select({ id: sessions.id, createdAt: sessions.createdAt })
                  .from(sessions)
                  .where(
                      and(
                          eq(sessions.userId, userId),
                          eq(sessions.surface, surface),
                          isNull(sessions.impersonatedBy)
                      )
                  )
                  .orderBy(asc(sessions.createdAt));

        if (existingSessions.length >= MAX_SESSIONS_PER_USER) {
            // Delete the oldest session to make room (FIFO)
            const oldest = existingSessions[0];
            if (oldest) {
                await db.delete(sessions).where(eq(sessions.id, oldest.id));

                logger.info(
                    {
                        userId,
                        surface,
                        evictedSessionId: oldest.id,
                        sessionCount: existingSessions.length,
                        limit: MAX_SESSIONS_PER_USER
                    },
                    'Oldest session evicted to enforce per-user session limit'
                );
            }
        }

        // Allow session creation to proceed
        return {
            data: {
                ...session,
                ...capExpiry({
                    expiresAt: (session as { readonly expiresAt?: unknown }).expiresAt,
                    maxLifetimeSeconds
                }),
                authMethod: resolveSessionAuthMethod({
                    path: context?.path,
                    providerId: context?.params?.providerId ?? context?.params?.id
                }),
                surface
            }
        };
    };
}

/**
 * `session.create.after` hook: captures the `sign_in_completed` analytics
 * event. Non-blocking: a failure is logged and swallowed.
 *
 * @param session - The created session.
 * @param context - The Better Auth endpoint context of the hook.
 */
export async function sessionCreateAfter(
    session: { readonly userId: string } & Readonly<Record<string, unknown>>,
    context: SessionHookContext | null | undefined
): Promise<void> {
    // The customer did not sign in: an operator entered their account (HOS-354).
    if (session.impersonatedBy) return;
    void resumeInterruptedClaim({ userId: session.userId });
    try {
        const visitor = resolveSignInVisitor({ session, context });
        const db = getDb();
        const rows = await db
            .select({ role: userRole.role })
            .from(userRole)
            .where(eq(userRole.userId, session.userId));

        const roles = rows.map((row) => row.role);
        const effectiveRoles = roles.length > 0 ? roles : [RoleEnum.USER];

        captureServerAnalyticsEvent({
            distinctId: session.userId,
            name: AnalyticsEvents.signInCompleted,
            properties: {
                role: effectiveRoles.length === 1 ? effectiveRoles[0] : undefined,
                user_type: resolveAnalyticsUserType(effectiveRoles)
            },
            ...(visitor ? { visitor } : {})
        });
    } catch (error) {
        logger.warn(
            {
                userId: session.userId,
                error: error instanceof Error ? error.message : String(error)
            },
            'Failed to capture sign_in_completed (non-blocking)'
        );
    }
}
