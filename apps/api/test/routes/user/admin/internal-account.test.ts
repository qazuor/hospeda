/**
 * Tests for the admin internal-account route (HOS-3026):
 * `PUT /api/v1/admin/users/{id}/internal-account`.
 *
 * The refusal ORDER is the contract (apps/api/docs/error-contract.md):
 * 401 (no session) → 403 `FORBIDDEN` (no `MANAGE_USERS`) → 400
 * `VALIDATION_ERROR` (id not a UUID, invalid body) → 404 `NOT_FOUND` → 403 with the
 * reason of the privileged-target rule (HOS-4498).
 *
 * `UserService` is mocked so the assertions are about the ROUTE: the gate, the
 * validation, the forwarding and the status mapping. The write itself is covered
 * by service-core `user.internal-account.test.ts`.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSetInternalAccount, mockAuditLog } = vi.hoisted(() => ({
    mockSetInternalAccount: vi.fn(),
    mockAuditLog: vi.fn()
}));

vi.mock('../../../../src/utils/audit-logger', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, auditLog: mockAuditLog };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const BaseUserService = actual.UserService as new (
        ...args: unknown[]
    ) => Record<string, unknown>;
    class UserService extends BaseUserService {
        setInternalAccount(params: unknown) {
            return mockSetInternalAccount(params);
        }
    }
    return { ...actual, UserService };
});

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

describe('Admin internal-account route (HOS-3026)', () => {
    let app: AppOpenAPI;

    const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
    const TARGET_ID = '22222222-2222-4222-8222-222222222222';
    const path = (id: string) => `/api/v1/admin/users/${id}/internal-account`;
    const MANAGER_PERMS = ['access.panelAdmin', 'user.manage'] as const;
    const MARKED_AT = '2026-12-13T12:00:00.000Z';

    const headers = (perms: readonly string[]): Record<string, string> => ({
        authorization: 'Bearer mock-token',
        'user-agent': 'vitest',
        'content-type': 'application/json',
        'x-mock-actor-id': ACTOR_ID,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(perms)
    });
    const guestHeaders = { 'user-agent': 'vitest', 'content-type': 'application/json' };

    const put = async (
        target: string,
        opts: { headers: Record<string, string>; body?: unknown }
    ): Promise<{ status: number; body: Record<string, unknown> }> => {
        const response = await app.request(target, {
            method: 'PUT',
            headers: opts.headers,
            body: JSON.stringify(opts.body ?? {})
        });
        return {
            status: response.status,
            body: (await response.json()) as Record<string, unknown>
        };
    };
    const errorOf = (body: Record<string, unknown>) => body.error as { code?: string } | undefined;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockSetInternalAccount.mockReset();
        mockAuditLog.mockReset();
        mockSetInternalAccount.mockImplementation(
            async ({ internal }: { readonly internal: boolean }) => ({
                data: {
                    userId: TARGET_ID,
                    isInternalAccount: internal,
                    internalAccountMarkedAt: new Date(MARKED_AT),
                    internalAccountMarkedById: ACTOR_ID,
                    changed: true
                }
            })
        );
    });

    it.each([true, false])('sets internal=%s and answers 200 with the marker', async (internal) => {
        // Act
        const { status, body } = await put(path(TARGET_ID), {
            headers: headers(MANAGER_PERMS),
            body: { internal }
        });

        // Assert
        expect(status).toBe(200);
        expect(body.data).toEqual({
            userId: TARGET_ID,
            isInternalAccount: internal,
            internalAccountMarkedAt: MARKED_AT,
            internalAccountMarkedById: ACTOR_ID,
            changed: true
        });
        expect(mockAuditLog).toHaveBeenCalledTimes(1);
        expect(mockAuditLog).toHaveBeenCalledWith(
            expect.objectContaining({
                actorId: ACTOR_ID,
                targetUserId: TARGET_ID,
                operation: internal ? 'mark_internal' : 'unmark_internal'
            })
        );
        const call = mockSetInternalAccount.mock.calls[0]?.[0] as {
            readonly userId: string;
            readonly internal: boolean;
            readonly actor: { readonly id: string };
        };
        expect(call.userId).toBe(TARGET_ID);
        expect(call.internal).toBe(internal);
        expect(call.actor.id).toBe(ACTOR_ID);
    });

    it.each([
        true,
        false
    ])('a no-op (internal=%s already stored) answers 200 and writes NO audit entry', async (internal) => {
        // Arrange
        mockSetInternalAccount.mockResolvedValue({
            data: {
                userId: TARGET_ID,
                isInternalAccount: internal,
                internalAccountMarkedAt: new Date(MARKED_AT),
                internalAccountMarkedById: ACTOR_ID,
                changed: false
            }
        });

        // Act
        const { status, body } = await put(path(TARGET_ID), {
            headers: headers(MANAGER_PERMS),
            body: { internal }
        });

        // Assert
        expect(status).toBe(200);
        expect((body.data as { changed: boolean }).changed).toBe(false);
        expect(mockAuditLog).not.toHaveBeenCalled();
    });

    it('401: no session, even with an invalid body', async () => {
        // Act
        const { status } = await put(path('not-a-uuid'), { headers: guestHeaders, body: {} });

        // Assert
        expect(status).toBe(401);
        expect(mockSetInternalAccount).not.toHaveBeenCalled();
    });

    it('403 FORBIDDEN: an admin session without MANAGE_USERS, even with an invalid body', async () => {
        // Act: USER_UPDATE_ANY and USER_READ_ALL are not enough.
        const { status, body } = await put(path('not-a-uuid'), {
            headers: headers(['access.panelAdmin', 'user.read.all', 'user.update.any']),
            body: {}
        });

        // Assert
        expect(status).toBe(403);
        expect(errorOf(body)?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(mockSetInternalAccount).not.toHaveBeenCalled();
    });

    it.each([
        ['a non-UUID id', 'not-a-uuid', { internal: true }],
        ['a missing flag', TARGET_ID, {}],
        ['a non-boolean flag', TARGET_ID, { internal: 'yes' }],
        ['an unknown key', TARGET_ID, { internal: true, email: 'x@example.com' }]
    ])('400 VALIDATION_ERROR: %s', async (_label, id, payload) => {
        // Act
        const { status, body } = await put(path(id), {
            headers: headers(MANAGER_PERMS),
            body: payload
        });

        // Assert
        expect(status).toBe(400);
        expect(errorOf(body)?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockSetInternalAccount).not.toHaveBeenCalled();
    });

    it('404 NOT_FOUND: the service says the user does not exist', async () => {
        // Arrange
        mockSetInternalAccount.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'User not found' }
        });

        // Act
        const { status, body } = await put(path(TARGET_ID), {
            headers: headers(MANAGER_PERMS),
            body: { internal: true }
        });

        // Assert
        expect(status).toBe(404);
        expect(errorOf(body)?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it.each([
        'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED',
        'SUBJECT_OUTRANKS_ACTOR'
    ])('403 FORBIDDEN with %s, and no audit entry (HOS-4498)', async (reason) => {
        // Arrange
        mockSetInternalAccount.mockResolvedValue({
            error: { code: ServiceErrorCode.FORBIDDEN, message: 'refused', reason }
        });

        // Act
        const { status, body } = await put(path(TARGET_ID), {
            headers: headers(MANAGER_PERMS),
            body: { internal: true }
        });

        // Assert
        expect(status).toBe(403);
        expect(body.error).toMatchObject({ code: ServiceErrorCode.FORBIDDEN, reason });
        expect(mockAuditLog).not.toHaveBeenCalled();
    });
});
