/**
 * The panel is never left without a SUPER_ADMIN (HOS-4437, AC-F5-10.6), against a
 * real PostgreSQL and through the four routes that can take one away: delete, ban,
 * revoke the role and close on request.
 *
 * The race is made deterministic: a third transaction holds both `users` rows, the
 * two requests are sent, and the rows are released only once both requests are
 * waiting on a lock. Without the shared row lock both would then succeed.
 */
import { getDb, sql } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const app = initApp();
const REASON = 'HOS-4437 last super admin';

type Operation = 'delete' | 'ban' | 'revoke' | 'close';

/** The HTTP request of each operation, by a SUPER_ADMIN over `userId`. */
const perform = async (input: {
    readonly operation: Operation;
    readonly actorId: string;
    readonly userId: string;
}): Promise<{ readonly status: number; readonly reason: string | undefined }> => {
    const base = `/api/v1/admin/users/${input.userId}`;
    const requests: Record<Operation, { path: string; method: string; body?: string }> = {
        delete: { path: base, method: 'DELETE' },
        ban: { path: `${base}/ban`, method: 'POST', body: JSON.stringify({ reason: REASON }) },
        revoke: {
            path: `${base}/roles/SUPER_ADMIN?reason=${encodeURIComponent(REASON)}`,
            method: 'DELETE'
        },
        close: {
            path: `${base}/close-on-request`,
            method: 'POST',
            body: JSON.stringify({ reason: REASON })
        }
    };
    const { path, ...init } = requests[input.operation];
    const response = await app.request(path, {
        ...init,
        headers: actorHeaders({
            id: input.actorId,
            role: RoleEnum.SUPER_ADMIN,
            permissions: Object.values(PermissionEnum)
        })
    });
    const body = (await response.json()) as { error?: { reason?: string } };
    return { status: response.status, reason: body.error?.reason };
};

const REFUSED: Record<Operation, { readonly status: number; readonly reason: string }> = {
    delete: { status: 422, reason: 'CANNOT_DELETE_LAST_SUPER_ADMIN' },
    ban: { status: 422, reason: 'CANNOT_BAN_LAST_SUPER_ADMIN' },
    revoke: { status: 400, reason: 'LAST_SUPER_ADMIN_REVOKE' },
    close: { status: 422, reason: 'CANNOT_DELETE_LAST_SUPER_ADMIN' }
};

const createSuperAdmin = async (): Promise<string> => {
    const { id } = await createOwner();
    await getDb().execute(sql`
        INSERT INTO user_role (user_id, role)
        VALUES (${id}::uuid, 'USER'), (${id}::uuid, 'SUPER_ADMIN') ON CONFLICT DO NOTHING`);
    return id;
};

const activeSuperAdmins = async (): Promise<string[]> => {
    const result = await getDb().execute(sql`
        SELECT u.id FROM users u JOIN user_role r ON r.user_id = u.id
        WHERE r.role = 'SUPER_ADMIN' AND u.deleted_at IS NULL
          AND (u.banned IS NOT TRUE OR u.ban_expires <= now())`);
    return result.rows.map((row) => String(row.id));
};

/** Waits until `count` backends of this database are blocked on a lock. */
const waitForBlocked = async (count: number): Promise<number> => {
    let blocked = 0;
    for (let attempt = 0; attempt < 200 && blocked < count; attempt += 1) {
        const result = await getDb().execute(sql`
            SELECT count(*)::int AS blocked FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        blocked = Number(result.rows[0]?.blocked);
        if (blocked < count) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return blocked;
};

beforeAll(async () => {
    validateApiEnv();
    await testDb.setup();
});

afterAll(async () => {
    await testDb.teardown();
});

beforeEach(async () => {
    // Only the accounts each test creates count; the template database may carry others.
    await getDb().execute(sql`DELETE FROM user_role WHERE role = 'SUPER_ADMIN'`);
});

describe('one operation at a time', () => {
    it.each([
        'delete',
        'ban',
        'revoke',
        'close'
    ] as const)('%s: refuses the last active SUPER_ADMIN and passes while another one remains', async (operation) => {
        const last = await createSuperAdmin();
        const { id: actorId } = await createOwner();

        expect(await perform({ operation, actorId, userId: last })).toEqual(REFUSED[operation]);
        expect(await activeSuperAdmins()).toEqual([last]);

        const other = await createSuperAdmin();
        expect((await perform({ operation, actorId, userId: last })).status).toBe(200);
        expect(await activeSuperAdmins()).toEqual([other]);
    });

    it.each([
        'delete',
        'ban',
        'revoke',
        'close'
    ] as const)('%s: refuses the last one too when its id comes in upper case', async (operation) => {
        const last = await createSuperAdmin();
        const { id: actorId } = await createOwner();

        expect(await perform({ operation, actorId, userId: last.toUpperCase() })).toEqual(
            REFUSED[operation]
        );
        expect(await activeSuperAdmins()).toEqual([last]);
    });

    it.each([
        ['delete', 'CANNOT_DELETE_SELF'],
        ['ban', 'CANNOT_BAN_SELF']
    ] as const)('%s: nobody does it to themselves by writing their id in upper case', async (operation, reason) => {
        const { id } = await createOwner();

        expect(await perform({ operation, actorId: id, userId: id.toUpperCase() })).toEqual({
            status: 422,
            reason
        });
    });

    it('a banned or deleted SUPER_ADMIN does not count as one that remains', async () => {
        const last = await createSuperAdmin();
        const banned = await createSuperAdmin();
        const deleted = await createSuperAdmin();
        await getDb().execute(sql`UPDATE users SET banned = true WHERE id = ${banned}::uuid`);
        await getDb().execute(sql`UPDATE users SET deleted_at = now() WHERE id = ${deleted}::uuid`);

        expect(await perform({ operation: 'delete', actorId: banned, userId: last })).toEqual(
            REFUSED.delete
        );
    });

    it('a SUPER_ADMIN whose ban expired counts, and an ordinary account is never held back', async () => {
        const last = await createSuperAdmin();
        const expired = await createSuperAdmin();
        await getDb().execute(sql`
            UPDATE users SET banned = true, ban_expires = now() - interval '1 day'
            WHERE id = ${expired}::uuid`);
        const { id: ordinary } = await createOwner();

        expect(
            (await perform({ operation: 'delete', actorId: expired, userId: last })).status
        ).toBe(200);
        expect(
            (await perform({ operation: 'delete', actorId: expired, userId: ordinary })).status
        ).toBe(200);
    });
});

describe('restoring a deleted account', () => {
    const restore = async (input: { userId: string; permissions: readonly PermissionEnum[] }) => {
        const { id: actorId } = await createOwner();
        const response = await app.request(`/api/v1/admin/users/${input.userId}/restore`, {
            method: 'POST',
            headers: actorHeaders({
                id: actorId,
                role: RoleEnum.ADMIN,
                permissions: input.permissions
            })
        });
        const body = (await response.json()) as { error?: { code?: string; reason?: string } };
        return { status: response.status, code: body.error?.code, reason: body.error?.reason };
    };
    const every = Object.values(PermissionEnum);
    const withoutPrivileged = every.filter((p) => p !== PermissionEnum.USER_BLOCK_PRIVILEGED);

    it('a SUPER_ADMIN comes back only through someone holding USER_BLOCK_PRIVILEGED', async () => {
        const userId = await createSuperAdmin();
        await getDb().execute(sql`UPDATE users SET deleted_at = now() WHERE id = ${userId}::uuid`);

        expect(await restore({ userId, permissions: withoutPrivileged })).toEqual({
            status: 403,
            code: 'FORBIDDEN',
            reason: 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED'
        });
        expect(await activeSuperAdmins()).toEqual([]);

        expect((await restore({ userId, permissions: every })).status).toBe(201);
        expect(await activeSuperAdmins()).toEqual([userId]);
    });

    it('an ordinary account comes back without it', async () => {
        const { id: userId } = await createOwner();
        await getDb().execute(sql`UPDATE users SET deleted_at = now() WHERE id = ${userId}::uuid`);

        expect((await restore({ userId, permissions: withoutPrivileged })).status).toBe(201);
    });
});

describe('two at the same time', () => {
    it.each([
        ['delete', 'delete'],
        ['ban', 'ban'],
        ['revoke', 'revoke'],
        ['close', 'close'],
        ['delete', 'revoke'],
        ['ban', 'close']
    ] as const)('%s and %s over each other: exactly one passes', async (first, second) => {
        const a = await createSuperAdmin();
        const b = await createSuperAdmin();

        let pending: Promise<Array<Awaited<ReturnType<typeof perform>>>> | undefined;
        await getDb().transaction(async (tx) => {
            await tx.execute(
                sql`SELECT id FROM users WHERE id IN (${a}::uuid, ${b}::uuid) ORDER BY id FOR UPDATE`
            );
            pending = Promise.all([
                perform({ operation: first, actorId: a, userId: b }),
                perform({ operation: second, actorId: b, userId: a })
            ]);
            expect(await waitForBlocked(2)).toBeGreaterThanOrEqual(2);
        });
        const [resultA, resultB] = (await pending) ?? [];

        expect([resultA?.status, resultB?.status].filter((status) => status === 200)).toHaveLength(
            1
        );
        const refused = resultA?.status === 200 ? resultB : resultA;
        expect(refused).toEqual(REFUSED[resultA?.status === 200 ? second : first]);
        expect(await activeSuperAdmins()).toHaveLength(1);
    });
});
