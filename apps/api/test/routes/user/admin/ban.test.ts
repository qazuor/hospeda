/**
 * Tests for the admin ban routes (HOS-2766 §6.10, §6.12, AC-10):
 * `POST /api/v1/admin/users/{id}/ban` and `POST /api/v1/admin/users/{id}/unban`.
 *
 * The refusal ORDER is the contract (apps/api/docs/error-contract.md):
 * 401 (no session) → 403 `FORBIDDEN` (no `USER_BLOCK`) → 400 `VALIDATION_ERROR`
 * (id not a UUID, invalid body) → 404 `NOT_FOUND` (missing or deleted user) →
 * 422 `VALIDATION_ERROR` with `reason: CANNOT_BAN_SELF` → 403 `FORBIDDEN` with
 * `reason: TARGET_REQUIRES_USER_BLOCK_PRIVILEGED` (D-10: the target can block
 * users and the actor lacks `USER_BLOCK_PRIVILEGED`).
 *
 * `UserService` is mocked so the assertions are about the ROUTE: the gate,
 * the validation, the forwarding and the status mapping. The service's own
 * transaction and refusal logic is covered by service-core `user.ban.test.ts`.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockBanUser, mockUnbanUser } = vi.hoisted(() => ({
    mockBanUser: vi.fn(),
    mockUnbanUser: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const BaseUserService = actual.UserService as new (
        ...args: unknown[]
    ) => Record<string, unknown>;
    class UserService extends BaseUserService {
        banUser(params: unknown) {
            return mockBanUser(params);
        }
        unbanUser(params: unknown) {
            return mockUnbanUser(params);
        }
    }
    return { ...actual, UserService };
});

import { initApp } from '../../../../src/app.js';
import { readBanTargetPermissions } from '../../../../src/routes/user/admin/ban-target-permissions.js';
import type { AppOpenAPI } from '../../../../src/types.js';

describe('Admin user ban routes (HOS-2766)', () => {
    let app: AppOpenAPI;

    const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
    const TARGET_ID = '22222222-2222-4222-8222-222222222222';
    const banPath = (id: string) => `/api/v1/admin/users/${id}/ban`;
    const unbanPath = (id: string) => `/api/v1/admin/users/${id}/unban`;
    const BLOCKER_PERMS = ['access.panelAdmin', 'user.block'] as const;
    const PRIVILEGED_PERMS = ['access.panelAdmin', 'user.block', 'user.block.privileged'] as const;
    const privilegedTargetError = {
        error: {
            code: ServiceErrorCode.FORBIDDEN,
            message:
                'FORBIDDEN: Requires USER_BLOCK_PRIVILEGED to ban or unban a user who can block users',
            details: { reason: 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED' },
            reason: 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED'
        }
    };

    const headers = (perms: readonly string[]): Record<string, string> => ({
        authorization: 'Bearer mock-token',
        'user-agent': 'vitest',
        'content-type': 'application/json',
        'x-mock-actor-id': ACTOR_ID,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(perms)
    });
    const guestHeaders = { 'user-agent': 'vitest', 'content-type': 'application/json' };

    const post = async (
        path: string,
        opts: { headers: Record<string, string>; body?: unknown }
    ): Promise<{ status: number; body: Record<string, unknown> }> => {
        const response = await app.request(path, {
            method: 'POST',
            headers: opts.headers,
            body: JSON.stringify(opts.body ?? {})
        });
        return {
            status: response.status,
            body: (await response.json()) as Record<string, unknown>
        };
    };
    const errorOf = (body: Record<string, unknown>) =>
        body.error as { code?: string; reason?: string; details?: unknown } | undefined;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockBanUser.mockReset();
        mockUnbanUser.mockReset();
        mockBanUser.mockResolvedValue({
            data: {
                userId: TARGET_ID,
                banned: true,
                banExpires: null,
                revokedSessionCount: 4,
                changedFields: ['banned', 'banReason']
            }
        });
        mockUnbanUser.mockResolvedValue({
            data: {
                userId: TARGET_ID,
                banned: false,
                banExpires: null,
                revokedSessionCount: 0,
                changedFields: ['banned', 'banReason']
            }
        });
    });

    describe('POST /{id}/ban', () => {
        it('bans and answers 200 with the revoked session count', async () => {
            // Arrange
            const expiresAt = new Date(Date.now() + 86_400_000).toISOString();

            // Act
            const { status, body } = await post(banPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS),
                body: { reason: 'Spam', expiresAt }
            });

            // Assert
            expect(status).toBe(200);
            expect(body.data).toEqual({
                userId: TARGET_ID,
                banned: true,
                banExpires: null,
                revokedSessionCount: 4
            });
            expect(mockBanUser).toHaveBeenCalledWith(
                expect.objectContaining({ userId: TARGET_ID, reason: 'Spam', expiresAt })
            );
            expect((mockBanUser.mock.calls[0]?.[0] as { actor: { id: string } }).actor.id).toBe(
                ACTOR_ID
            );
        });

        it('401: no session, even with an invalid body', async () => {
            // Act
            const { status } = await post(banPath('not-a-uuid'), {
                headers: guestHeaders,
                body: {}
            });

            // Assert
            expect(status).toBe(401);
            expect(mockBanUser).not.toHaveBeenCalled();
        });

        it('403 FORBIDDEN: a session without USER_BLOCK, even with an invalid body', async () => {
            // Act
            const { status, body } = await post(banPath('not-a-uuid'), {
                headers: headers(['access.panelAdmin', 'user.read.all', 'user.update.any']),
                body: { reason: '' }
            });

            // Assert
            expect(status).toBe(403);
            expect(errorOf(body)?.code).toBe(ServiceErrorCode.FORBIDDEN);
            expect(mockBanUser).not.toHaveBeenCalled();
        });

        it.each([
            ['a non-UUID id', 'not-a-uuid', { reason: 'Spam' }],
            ['an empty reason', TARGET_ID, { reason: '' }],
            ['a missing reason', TARGET_ID, {}],
            ['a past expiry', TARGET_ID, { reason: 'Spam', expiresAt: '2000-01-01T00:00:00Z' }]
        ])('400 VALIDATION_ERROR: %s', async (_label, id, payload) => {
            // Act
            const { status, body } = await post(banPath(id), {
                headers: headers(BLOCKER_PERMS),
                body: payload
            });

            // Assert
            expect(status).toBe(400);
            expect(errorOf(body)?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(mockBanUser).not.toHaveBeenCalled();
        });

        it('404 NOT_FOUND: the service says the user does not exist', async () => {
            // Arrange
            mockBanUser.mockResolvedValue({
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'User not found' }
            });

            // Act
            const { status, body } = await post(banPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS),
                body: { reason: 'Spam' }
            });

            // Assert
            expect(status).toBe(404);
            expect(errorOf(body)?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('422 VALIDATION_ERROR reason CANNOT_BAN_SELF: the actor bans themselves', async () => {
            // Arrange
            mockBanUser.mockResolvedValue({
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'An actor cannot ban their own account',
                    details: { reason: 'CANNOT_BAN_SELF' },
                    reason: 'CANNOT_BAN_SELF'
                }
            });

            // Act
            const { status, body } = await post(banPath(ACTOR_ID), {
                headers: headers(BLOCKER_PERMS),
                body: { reason: 'Oops' }
            });

            // Assert
            expect(status).toBe(422);
            expect(errorOf(body)?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(errorOf(body)?.reason).toBe('CANNOT_BAN_SELF');
            expect(errorOf(body)?.details).toEqual({ reason: 'CANNOT_BAN_SELF' });
        });

        it('500, never a 4xx, when the service fails internally (revocation rolled back)', async () => {
            // Arrange
            mockBanUser.mockResolvedValue({
                error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'boom' }
            });

            // Act
            const { status } = await post(banPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS),
                body: { reason: 'Spam' }
            });

            // Assert
            expect(status).toBe(500);
        });

        it('hands the service the effective-permission reader of the target (D-10)', async () => {
            // Act
            await post(banPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS),
                body: { reason: 'Spam' }
            });

            // Assert
            expect(mockBanUser).toHaveBeenCalledWith(
                expect.objectContaining({ readTargetPermissions: readBanTargetPermissions })
            );
        });

        it('403 FORBIDDEN reason TARGET_REQUIRES_USER_BLOCK_PRIVILEGED: the target can block users', async () => {
            // Arrange
            mockBanUser.mockResolvedValue(privilegedTargetError);

            // Act
            const { status, body } = await post(banPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS),
                body: { reason: 'Spam' }
            });

            // Assert
            expect(status).toBe(403);
            expect(errorOf(body)?.code).toBe(ServiceErrorCode.FORBIDDEN);
            expect(errorOf(body)?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
            expect(errorOf(body)?.details).toEqual({
                reason: 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED'
            });
        });

        it('200: an actor with USER_BLOCK_PRIVILEGED bans a privileged target', async () => {
            // Act
            const { status } = await post(banPath(TARGET_ID), {
                headers: headers(PRIVILEGED_PERMS),
                body: { reason: 'Compromised account' }
            });

            // Assert
            expect(status).toBe(200);
            const forwarded = mockBanUser.mock.calls[0]?.[0] as {
                actor: { permissions: readonly string[] };
            };
            expect(forwarded.actor.permissions).toContain('user.block.privileged');
        });
    });

    describe('POST /{id}/unban', () => {
        it('unbans and answers 200 without revoking anything', async () => {
            // Act
            const { status, body } = await post(unbanPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS)
            });

            // Assert
            expect(status).toBe(200);
            expect(body.data).toEqual({
                userId: TARGET_ID,
                banned: false,
                banExpires: null,
                revokedSessionCount: 0
            });
            expect(mockUnbanUser).toHaveBeenCalledWith(
                expect.objectContaining({ userId: TARGET_ID })
            );
        });

        it('403 FORBIDDEN: a session without USER_BLOCK', async () => {
            // Act
            const { status } = await post(unbanPath(TARGET_ID), {
                headers: headers(['access.panelAdmin', 'user.read.all'])
            });

            // Assert
            expect(status).toBe(403);
            expect(mockUnbanUser).not.toHaveBeenCalled();
        });

        it('400 VALIDATION_ERROR: a non-UUID id', async () => {
            // Act
            const { status } = await post(unbanPath('not-a-uuid'), {
                headers: headers(BLOCKER_PERMS)
            });

            // Assert
            expect(status).toBe(400);
            expect(mockUnbanUser).not.toHaveBeenCalled();
        });

        it('404 NOT_FOUND: the service says the user does not exist', async () => {
            // Arrange
            mockUnbanUser.mockResolvedValue({
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'User not found' }
            });

            // Act
            const { status } = await post(unbanPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS)
            });

            // Assert
            expect(status).toBe(404);
        });

        it('hands the service the effective-permission reader of the target (D-10)', async () => {
            // Act
            await post(unbanPath(TARGET_ID), { headers: headers(BLOCKER_PERMS) });

            // Assert
            expect(mockUnbanUser).toHaveBeenCalledWith(
                expect.objectContaining({ readTargetPermissions: readBanTargetPermissions })
            );
        });

        it('403 FORBIDDEN reason TARGET_REQUIRES_USER_BLOCK_PRIVILEGED: the target can block users', async () => {
            // Arrange
            mockUnbanUser.mockResolvedValue(privilegedTargetError);

            // Act
            const { status, body } = await post(unbanPath(TARGET_ID), {
                headers: headers(BLOCKER_PERMS)
            });

            // Assert
            expect(status).toBe(403);
            expect(errorOf(body)?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
        });

        it('200: an actor with USER_BLOCK_PRIVILEGED unbans a privileged target', async () => {
            // Act
            const { status } = await post(unbanPath(TARGET_ID), {
                headers: headers(PRIVILEGED_PERMS)
            });

            // Assert
            expect(status).toBe(200);
        });
    });
});
