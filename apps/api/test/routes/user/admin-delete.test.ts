/**
 * Unit tests for the admin user delete route (GAP-009).
 *
 * Verifies that the PII-critical soft delete emits a USER_ADMIN_MUTATION
 * audit log entry with the correct actorId, targetUserId, and operation
 * fields. The permanent hard delete route was retired by V6.7 (HOS-1477,
 * AC:V6:25).
 *
 * Pattern: mock `createAdminRoute` to capture the handler function directly,
 * then invoke it with a mock context. This avoids instantiating the full
 * Hono application and all its middleware chain.
 *
 * @module test/routes/user/admin-delete
 * @see SPEC-026 GAP-009
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted refs - available inside vi.mock factories.
// ---------------------------------------------------------------------------

/**
 * Stores the handler captured from createAdminRoute for each route file.
 * Keys are the path string from the route config.
 */
const { capturedHandlers } = vi.hoisted(() => ({
    capturedHandlers: new Map<
        string,
        (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>
    >()
}));

const { auditLogSpy, mockSoftDeleteAccount, readTargetSpy } = vi.hoisted(() => ({
    readTargetSpy: vi.fn(),
    auditLogSpy: vi.fn(),
    mockSoftDeleteAccount: vi.fn()
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

// Intercept createAdminRoute to capture the raw handler function.
vi.mock('../../../src/utils/route-factory', () => ({
    createAdminRoute: vi.fn(
        (config: {
            path: string;
            handler: (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>;
        }) => {
            capturedHandlers.set(config.path, config.handler);
            // Return something that resembles a Hono router stub (not used by tests)
            return config.handler;
        }
    )
}));

// Spy on auditLog while keeping AuditEventType intact.
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../../src/utils/audit-logger')>();
    return {
        ...original,
        auditLog: (...args: Parameters<typeof original.auditLog>) => {
            auditLogSpy(...args);
        }
    };
});

// Mock actor resolution.
vi.mock('../../../src/utils/actor', () => ({
    getActorFromContext: vi.fn()
}));

// Mock UserService so no real DB calls happen.
vi.mock('@repo/service-core', () => ({
    CANNOT_BAN_SELF: 'CANNOT_BAN_SELF',
    CANNOT_BAN_LAST_SUPER_ADMIN: 'CANNOT_BAN_LAST_SUPER_ADMIN',
    ACCOUNT_CLOSED: 'ACCOUNT_CLOSED',
    CANNOT_DELETE_SELF: 'CANNOT_DELETE_SELF',
    CANNOT_DELETE_LAST_SUPER_ADMIN: 'CANNOT_DELETE_LAST_SUPER_ADMIN',
    SUBJECT_OUTRANKS_ACTOR: 'SUBJECT_OUTRANKS_ACTOR',
    TARGET_REQUIRES_USER_BLOCK_PRIVILEGED: 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED',
    UserService: vi.fn(function () {
        return {
            softDeleteAccount: mockSoftDeleteAccount
        };
    }),
    ServiceError: class ServiceError extends Error {
        constructor(
            public readonly code: string,
            message: string
        ) {
            super(message);
            this.name = 'ServiceError';
        }
    }
}));

// The reader pulls the whole actor resolver in; only its identity matters here.
vi.mock('../../../src/routes/user/admin/ban-target-permissions', () => ({
    readBanTargetPermissions: readTargetSpy
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        log: vi.fn()
    }
}));

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../src/utils/actor';
import { AuditEventType } from '../../../src/utils/audit-logger';

// Trigger module execution so createAdminRoute captures the handlers.
await import('../../../src/routes/user/admin/delete');

const mockGetActorFromContext = vi.mocked(getActorFromContext);

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const ADMIN_ACTOR: Actor = {
    id: 'admin-actor-id',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.USER_DELETE, PermissionEnum.USER_HARD_DELETE]
};

const TARGET_USER_ID = 'target-user-id-123';

function buildMockContext(): Record<string, unknown> {
    return {
        get: vi.fn(),
        set: vi.fn(),
        json: vi.fn(() => new Response())
    };
}

/** Retrieve the captured handler for a given route path. Throws if not found. */
function getHandler(
    path: string
): (ctx: unknown, params: unknown, body: unknown) => Promise<unknown> {
    const handler = capturedHandlers.get(path);
    if (!handler) {
        throw new Error(`No handler captured for path: ${path}`);
    }
    return handler;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Admin user delete routes - audit log [SPEC-026 GAP-009]', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetActorFromContext.mockReturnValue(ADMIN_ACTOR);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // -------------------------------------------------------------------------
    // Soft delete (DELETE /admin/users/{id})
    // -------------------------------------------------------------------------

    describe('adminDeleteUserRoute handler (soft delete)', () => {
        it('should emit USER_ADMIN_MUTATION audit log with soft_delete operation on success', async () => {
            // Arrange
            mockSoftDeleteAccount.mockResolvedValue({ data: { count: 1 }, error: undefined });
            const handler = getHandler('/{id}');
            const ctx = buildMockContext() as unknown as Context;
            const params = { id: TARGET_USER_ID };

            // Act
            await handler(ctx, params, {});

            // Assert: auditLog called exactly once with correct payload
            expect(auditLogSpy).toHaveBeenCalledOnce();
            const entry = auditLogSpy.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(entry).toMatchObject({
                auditEvent: AuditEventType.USER_ADMIN_MUTATION,
                actorId: ADMIN_ACTOR.id,
                targetUserId: TARGET_USER_ID,
                operation: 'soft_delete'
            });
        });

        it('should NOT emit audit log when service returns an error', async () => {
            // Arrange
            mockSoftDeleteAccount.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'User not found' }
            });
            const handler = getHandler('/{id}');
            const ctx = buildMockContext() as unknown as Context;
            const params = { id: TARGET_USER_ID };

            // Act: handler throws ServiceError before reaching auditLog
            await expect(handler(ctx, params, {})).rejects.toThrow();

            // Assert
            expect(auditLogSpy).not.toHaveBeenCalled();
        });

        it('should capture the actorId of the performing admin', async () => {
            // Arrange
            const otherAdmin = { ...ADMIN_ACTOR, id: 'other-admin-id' };
            mockGetActorFromContext.mockReturnValue(otherAdmin);
            mockSoftDeleteAccount.mockResolvedValue({ data: { count: 1 }, error: undefined });
            const handler = getHandler('/{id}');
            const ctx = buildMockContext() as unknown as Context;

            // Act
            await handler(ctx, { id: TARGET_USER_ID }, {});

            // Assert
            const entry = auditLogSpy.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(entry.actorId).toBe('other-admin-id');
        });

        it('should use soft_delete (not hard_delete) as the operation field', async () => {
            // Arrange
            mockSoftDeleteAccount.mockResolvedValue({ data: { count: 1 }, error: undefined });
            const handler = getHandler('/{id}');
            const ctx = buildMockContext() as unknown as Context;

            // Act
            await handler(ctx, { id: TARGET_USER_ID }, {});

            // Assert
            const entry = auditLogSpy.mock.calls[0]?.[0] as Record<string, unknown>;
            expect(entry.operation).toBe('soft_delete');
            expect(entry.operation).not.toBe('hard_delete');
        });
    });

    // -------------------------------------------------------------------------
    // Refusals (HOS-4437, AC-F5-10.6)
    // -------------------------------------------------------------------------

    describe('refusals by target', () => {
        it('asks the service with the uncached reader of the target permissions', async () => {
            mockSoftDeleteAccount.mockResolvedValue({ data: { count: 1 }, error: undefined });

            await getHandler('/{id}')(buildMockContext(), { id: TARGET_USER_ID }, {});

            expect(mockSoftDeleteAccount).toHaveBeenCalledWith({
                actor: ADMIN_ACTOR,
                userId: TARGET_USER_ID,
                readTargetPermissions: readTargetSpy
            });
        });

        it.each([
            ['TARGET_REQUIRES_USER_BLOCK_PRIVILEGED', 'FORBIDDEN', 403],
            ['SUBJECT_OUTRANKS_ACTOR', 'FORBIDDEN', 403],
            ['CANNOT_DELETE_SELF', 'VALIDATION_ERROR', 422],
            ['CANNOT_DELETE_LAST_SUPER_ADMIN', 'VALIDATION_ERROR', 422]
        ])('answers %s as %s %i, without an audit entry', async (reason, code, status) => {
            mockSoftDeleteAccount.mockResolvedValue({
                data: undefined,
                error: { code, message: 'refused', reason, details: { reason } }
            });
            const ctx = buildMockContext();

            await getHandler('/{id}')(ctx, { id: TARGET_USER_ID }, {});

            expect(ctx.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    success: false,
                    error: expect.objectContaining({ code, reason, details: { reason } })
                }),
                status,
                undefined
            );
            expect(auditLogSpy).not.toHaveBeenCalled();
        });
    });

    // -------------------------------------------------------------------------
    // AuditEventType constant
    // -------------------------------------------------------------------------

    describe('AuditEventType.USER_ADMIN_MUTATION', () => {
        it('should equal "user.admin.mutation"', () => {
            expect(AuditEventType.USER_ADMIN_MUTATION).toBe('user.admin.mutation');
        });
    });
});
