/**
 * HOS-2184 — the sandbox chain WITHOUT the global flag mock.
 *
 * `test/setup.ts` replaces `src/lib/sandbox-account` with "never a sandbox"
 * so the rest of the suite can build real actors over the empty `@repo/db`
 * mock. That stub would hide a future fail-open (for instance an actor build
 * that stops reading the flag). This file UNMOCKS it and wires the real
 * pieces in production order: session user → real `actorMiddleware`
 * (`buildActorForUser` → real `resolveSandboxAccountFlag` →
 * real `readSandboxAccountFlag` → `getDb().select().from(users)...`) → real
 * `sandboxAccountGuard` → route. Only the database answer is staged: the
 * `users` row the reader gets. (The column itself is exercised against a real
 * Postgres in `packages/db/test/integration/listing-publication-sandbox-owner.integration.test.ts`.)
 */

import { getDb } from '@repo/db';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings, AuthUser } from '../../src/types';

vi.unmock('../../src/lib/sandbox-account');
vi.mock('../../src/utils/logger');
vi.mock('../../src/utils/role-permissions-cache');
vi.mock('../../src/utils/user-permissions-cache');
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    getUserRoles: vi.fn(async () => [RoleEnum.HOST])
}));

import * as sandboxAccount from '../../src/lib/sandbox-account';
import { actorMiddleware } from '../../src/middlewares/actor';
import { sandboxAccountGuard } from '../../src/middlewares/sandbox-account-guard';
import { getPermissionsForRoles } from '../../src/utils/role-permissions-cache';
import { getUserPermissionsWithEffect } from '../../src/utils/user-permissions-cache';

const USER_ID = '5b5b5b5b-5b5b-4b5b-8b5b-5b5b5b5b5b5b';

const authUser: AuthUser = {
    id: USER_ID,
    name: 'Demo',
    email: 'demo@example.com',
    emailVerified: true,
    image: null,
    createdAt: new Date('2026-12-01'),
    updatedAt: new Date('2026-12-01'),
    banned: false,
    banReason: null,
    banExpires: null
};

/** Stages what `SELECT is_sandbox_account FROM users WHERE id = ...` returns. */
function givenUserRows(rows: readonly Record<string, unknown>[] | Error): void {
    const limit =
        rows instanceof Error ? vi.fn().mockRejectedValue(rows) : vi.fn().mockResolvedValue(rows);
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    vi.mocked(getDb).mockReturnValue({ select } as unknown as ReturnType<typeof getDb>);
}

const buildApp = () => {
    const app = new Hono<AppBindings>();
    app.onError((error, c) =>
        error instanceof HTTPException
            ? c.json({ status: error.status }, error.status)
            : c.json({ status: 500 }, 500)
    );
    app.use(async (c, next) => {
        c.set('user', authUser); // what authMiddleware sets from a valid session
        await next();
    });
    app.use(actorMiddleware());
    app.use(sandboxAccountGuard());
    app.post('/api/v1/protected/anything', (c) => c.json({ reached: true }));
    return app;
};

const postAnything = () =>
    buildApp().request('/api/v1/protected/anything', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
    });

describe('sandbox chain over the REAL flag reader (HOS-2184)', () => {
    beforeEach(() => {
        vi.mocked(getPermissionsForRoles).mockResolvedValue([PermissionEnum.ACCESS_API_PUBLIC]);
        vi.mocked(getUserPermissionsWithEffect).mockResolvedValue({ grants: [], denies: [] });
    });

    afterEach(() => {
        vi.mocked(getDb).mockReset();
    });

    it('uses the real module, not the global stub', () => {
        // Assert: the setup stub is an arrow returning false; the real reader takes a db read.
        expect(sandboxAccount.readSandboxAccountFlag.toString()).toContain('getDb');
    });

    it('refuses a write with 403 SANDBOX_ACCOUNT_READ_ONLY when the user row says sandbox', async () => {
        // Arrange
        givenUserRows([{ isSandboxAccount: true }]);

        // Act
        const res = await postAnything();
        const body = (await res.json()) as { error?: { code?: string } };

        // Assert
        expect(res.status).toBe(403);
        expect(body.error?.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
    });

    it('lets the write through when the user row says regular (positive control)', async () => {
        // Arrange
        givenUserRows([{ isSandboxAccount: false }]);

        // Act
        const res = await postAnything();

        // Assert
        expect(res.status).toBe(200);
    });

    it.each([
        ['no user row', [] as Record<string, unknown>[]],
        ['a database error', new Error('connection reset')]
    ] as const)('fails closed with 503 on %s, never reaching the route', async (_label, rows) => {
        // Arrange
        givenUserRows(rows);

        // Act
        const res = await postAnything();

        // Assert
        expect(res.status).toBe(503);
    });
});
