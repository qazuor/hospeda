/**
 * @file change-password.test.ts
 * @description Regression test for HOS-612 — a wrong current password on
 * `POST /api/v1/protected/auth/change-password` answered a raw `HTTPException`
 * carrying only `message: 'Current password is incorrect'`, with no
 * `error.code`. `ChangePasswordForm.client.tsx` already branches on
 * `body.error?.code === 'PASSWORD_INCORRECT'` to show a localized, field-level
 * message — but the code never matched because the route never sent it, so
 * the raw English string leaked through the generic error banner instead.
 *
 * This pins two things:
 * 1. The route itself now throws `ServiceError(ServiceErrorCode.PASSWORD_INCORRECT)`
 *    instead of a bare `HTTPException`.
 * 2. Both wire-format twins (`handleRouteError`, `createErrorHandler`) turn that
 *    `ServiceError` into an HTTP 400 body carrying `error.code === 'PASSWORD_INCORRECT'`
 *    — the exact shape the frontend already expects.
 *
 * @module test/routes/auth/change-password
 */

import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { compare } from 'bcryptjs';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Module mocks (declared BEFORE imports that depend on them).
// ---------------------------------------------------------------------------

// The global test setup (`test/setup.ts`) replaces `@repo/service-core`'s
// top-level export with a mock module whose `ServiceError` is a DIFFERENT
// class than the real one `response-helpers.ts` imports from the
// `@repo/service-core/types` subpath (which stays unmocked). In production
// both paths re-export the identical class, so `instanceof` agrees; under the
// global mock they diverge, and `handleRouteError`'s `instanceof ServiceError`
// check silently falls through to the generic-Error branch (500). Restoring
// the real module here keeps every `ServiceError` reference in this file — the
// route's own throw, and both twin formatters — pointing at the same class.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    withServiceTransaction: (work: (ctx: { tx: unknown }) => Promise<unknown>) => work({ tx: TX }),
    revokeUserSessions
}));

vi.mock('../../../src/utils/route-factory', () => ({
    createSimpleRoute: vi.fn((config: { handler: unknown }) => config.handler)
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('../../../src/utils/audit-logger', () => ({
    AuditEventType: { AUTH_PASSWORD_CHANGED: 'AUTH_PASSWORD_CHANGED' },
    auditLog: vi.fn()
}));

const { ACCOUNT_ROW, TX, getDb, revokeUserSessions, savePassword } = vi.hoisted(() => {
    const savePassword = vi.fn(async () => undefined);
    return {
        ACCOUNT_ROW: { id: 'account-1', password: 'hashed-current-password' },
        TX: { update: () => ({ set: () => ({ where: savePassword }) }) },
        getDb: vi.fn(),
        revokeUserSessions: vi.fn(async () => ({ revokedCount: 2 })),
        savePassword
    };
});

vi.mock('@repo/db', () => {
    const selectChain = {
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([ACCOUNT_ROW])
    };
    return {
        getDb: getDb.mockImplementation(() => ({ select: () => selectChain })),
        UserModel: class {
            findById = async () => null;
        },
        accounts: { id: 'id', userId: 'user_id', providerId: 'provider_id', password: 'password' },
        users: { id: 'id', mustChangePassword: 'must_change_password' }
    };
});

vi.mock('bcryptjs', () => ({
    compare: vi.fn().mockResolvedValue(false),
    hash: vi.fn().mockResolvedValue('new-hashed-password')
}));

vi.mock('../../../src/utils/env', () => ({
    env: { NODE_ENV: 'test', HOSPEDA_API_DEBUG_ERRORS: false },
    validateApiEnv: vi.fn(),
    getRateLimitConfig: () => ({ trustProxy: true, trustedProxies: [] }),
    getResponseConfig: () => ({
        formatEnabled: true,
        includeMetadata: false,
        includeVersion: false,
        includeRequestId: false,
        apiVersion: 'v1',
        errorMessage: 'An unexpected error occurred'
    })
}));

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { createErrorHandler } from '../../../src/middlewares/response';
import { changePasswordRoute } from '../../../src/routes/auth/change-password';
import { auditLog } from '../../../src/utils/audit-logger';
import { handleRouteError } from '../../../src/utils/response-helpers';

// `createSimpleRoute` is mocked to hand back the handler itself.
const handler = changePasswordRoute as unknown as (c: Context) => Promise<unknown>;

/** Builds a minimal Hono `Context` stub carrying an authenticated actor + body. */
function makeContext(
    body: unknown,
    variables: Record<string, unknown> = { user: { id: 'user-1' }, session: { id: 'session-1' } }
): Context {
    return {
        get: vi.fn((key: string) => variables[key]),
        req: {
            json: vi.fn().mockResolvedValue(body),
            header: vi.fn().mockReturnValue(undefined)
        }
    } as unknown as Context;
}

type Captured = { code: string; status: number | undefined };

/** Minimal response-formatter context capturing the JSON body + status. */
function makeResponseContext(): { ctx: Context; calls: Captured[] } {
    const calls: Captured[] = [];
    const ctx = {
        req: { method: 'POST', path: '/change-password' },
        res: { headers: { get: () => null } },
        get: (key: string) => (key === 'requestId' ? 'req-hos612-1' : undefined),
        json: (jsonBody: unknown, status?: number) => {
            const typed = jsonBody as { error?: { code?: string } };
            calls.push({ code: typed.error?.code ?? '<none>', status });
            return { body: jsonBody, status } as unknown as Response;
        }
    } as unknown as Context;
    return { ctx, calls };
}

describe('POST /protected/auth/change-password — PASSWORD_INCORRECT (HOS-612)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('throws a ServiceError carrying ServiceErrorCode.PASSWORD_INCORRECT, not a bare HTTPException', async () => {
        // Arrange
        const ctx = makeContext({ currentPassword: 'WrongPass1!', newPassword: 'NewPass123!' });

        // Act
        const err = await handler(ctx).catch((caught: unknown) => caught);

        // Assert
        expect(err).toBeInstanceOf(ServiceError);
        expect((err as ServiceError).code).toBe(ServiceErrorCode.PASSWORD_INCORRECT);
        expect((err as ServiceError).message).toBe('Current password is incorrect');
    });

    it('formats to HTTP 400 with error.code PASSWORD_INCORRECT through the route-factory formatter', () => {
        // Arrange
        const error = new ServiceError(
            ServiceErrorCode.PASSWORD_INCORRECT,
            'Current password is incorrect'
        );
        const { ctx, calls } = makeResponseContext();

        // Act
        handleRouteError(error, ctx);

        // Assert — this is exactly what ChangePasswordForm.client.tsx branches on
        expect(calls[0]?.status).toBe(400);
        expect(calls[0]?.code).toBe('PASSWORD_INCORRECT');
    });

    it('formats to HTTP 400 with error.code PASSWORD_INCORRECT through the global error handler', () => {
        // Arrange — the twin formatter (app.onError) must agree with the one above
        const error = new ServiceError(
            ServiceErrorCode.PASSWORD_INCORRECT,
            'Current password is incorrect'
        );
        const { ctx, calls } = makeResponseContext();

        // Act
        createErrorHandler()(error, ctx);

        // Assert
        expect(calls[0]?.status).toBe(400);
        expect(calls[0]?.code).toBe('PASSWORD_INCORRECT');
    });
});

describe('POST /protected/auth/change-password: the other sessions (HOS-4419)', () => {
    const BODY = { currentPassword: 'OldPass123!', newPassword: 'NewPass123!' };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(compare).mockResolvedValue(true as never);
    });

    it('closes all but the current one in the same transaction, and reports how many', async () => {
        const answer = await handler(makeContext(BODY));

        expect(revokeUserSessions).toHaveBeenCalledExactlyOnceWith({
            userId: 'user-1',
            exceptSessionId: 'session-1',
            tx: TX
        });
        expect(answer).toMatchObject({ success: true, otherSessionsClosed: 2 });
        expect(auditLog).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ actorId: 'user-1', revokedCount: 2 })
        );
    });

    it.each([
        ['directly, bypassing the proxy', '198.51.100.7', undefined],
        ['with no known origin', undefined, undefined],
        ['through the reverse proxy', '172.18.0.5', '203.0.113.9']
    ])('audits only an address it can trust: %s', async (_label, socketIp, ip) => {
        const ctx = makeContext(BODY);
        vi.mocked(ctx.req.header).mockImplementation(((name: string) =>
            name === 'cf-connecting-ip' ? '203.0.113.9' : undefined) as never);
        Object.assign(ctx, { env: { incoming: { socket: { remoteAddress: socketIp } } } });

        await handler(ctx);

        expect(vi.mocked(auditLog).mock.calls[0]?.[0]).toHaveProperty('ip', ip);
    });

    it('fails, and audits no change, when closing them fails', async () => {
        revokeUserSessions.mockRejectedValueOnce(new Error('closing failed'));

        await expect(handler(makeContext(BODY))).rejects.toThrow('closing failed');

        expect(savePassword).toHaveBeenCalled();
        expect(auditLog).not.toHaveBeenCalled();
    });

    it('closes nothing when the current password is wrong', async () => {
        vi.mocked(compare).mockResolvedValue(false as never);

        await expect(handler(makeContext(BODY))).rejects.toThrow(ServiceError);

        expect(revokeUserSessions).not.toHaveBeenCalled();
    });

    it('answers 401 without a current session, before reading anything', async () => {
        const error = await handler(makeContext(BODY, { user: { id: 'user-1' } })).catch(
            (caught: unknown) => caught
        );

        expect(error).toBeInstanceOf(HTTPException);
        expect((error as HTTPException).status).toBe(401);
        expect(getDb).not.toHaveBeenCalled();
        expect(savePassword).not.toHaveBeenCalled();
    });
});
