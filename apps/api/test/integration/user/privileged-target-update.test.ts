/**
 * Editing an account follows the rule of banning, deleting and restoring it (HOS-4498,
 * rule of HOS-2766 D-10): an account that can block users is edited only by an actor
 * holding `user.block.privileged`. Without it, an ADMIN could give a SUPER_ADMIN account
 * a mailbox of its own, ask for a new password and sign in as SUPER_ADMIN.
 *
 * Actors are REAL: they sign in on the admin instance and their permissions are the seed
 * baseline read from `role_permission`, never forged with mock headers.
 *
 * Runs under `vitest.config.integration.ts` (`pnpm test:integration`).
 */
import { eq, rolePermission, users } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';
import { validateApiEnv } from '../../../src/utils/env';
import { invalidateRolePermissionsCache } from '../../../src/utils/role-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    Jar,
    originOf,
    rebuildAuthInstances
} from '../auth/dual-instance.helpers';
import { seededPermissionsFor } from '../helpers/seeded-role-permissions';

const REASON = 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED';
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

let app: AppOpenAPI;
let harness: DualInstanceHarness;

/** An account wearing `role`, signed in on the admin panel when `signIn` is set. */
const account = async ({
    role,
    signIn = false
}: {
    readonly role?: RoleEnum;
    readonly signIn?: boolean;
}) => {
    const created = await harness.createVerifiedUser({ label: 'hos4498' });
    if (role) await grantRole({ userId: created.userId, role });
    const jar = new Jar();
    if (signIn) {
        const res = await harness.signIn({ jar, surface: 'admin', email: created.email });
        expect(res.status).toBe(200);
    }
    return { ...created, jar };
};

const rowOf = async ({ userId }: { readonly userId: string }) =>
    (await testDb.getDb().select().from(users).where(eq(users.id, userId)))[0];

const edit = ({
    jar,
    userId,
    method,
    body
}: {
    readonly jar: Jar;
    readonly userId: string;
    readonly method: 'PATCH' | 'PUT';
    readonly body: Record<string, unknown>;
}) => harness.adminApi({ jar, path: `/api/v1/admin/users/${userId}`, method, body });

/** The same edition from the web app, with a web session. */
const editFromWeb = ({
    jar,
    userId,
    method,
    body
}: {
    readonly jar: Jar;
    readonly userId: string;
    readonly method: 'PATCH' | 'PUT';
    readonly body: Record<string, unknown>;
}) =>
    app.request(`/api/v1/protected/users/${userId}`, {
        method,
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            origin: originOf({ surface: 'web' }),
            cookie: jar.header()
        },
        body: JSON.stringify(body)
    });

const newEmail = () => `taken-${crypto.randomUUID()}@example.com`;

describe('editing a privileged account (HOS-4498)', () => {
    beforeAll(async () => {
        process.env.HOSPEDA_DISABLE_AUTH = 'false';
        validateApiEnv();
        app = initApp();
        harness = createDualInstanceHarness({ app });
        await testDb.setup();
        rebuildAuthInstances({ useSecureCookies: false });
        const db = testDb.getDb();
        await db.delete(rolePermission);
        await db
            .insert(rolePermission)
            .values(
                [RoleEnum.ADMIN, RoleEnum.USER].flatMap((role) =>
                    seededPermissionsFor({ role }).map((permission) => ({ role, permission }))
                )
            );
        invalidateRolePermissionsCache();
    });

    afterAll(async () => {
        await testDb.getDb().delete(rolePermission);
        invalidateRolePermissionsCache();
        await testDb.teardown();
        process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
    });

    describe.each(['PATCH', 'PUT'] as const)('%s /admin/users/:id', (method) => {
        it.each([
            { what: 'the email', body: () => ({ email: newEmail() }) },
            { what: 'any other field', body: () => ({ displayName: 'Changed by ADMIN' }) }
        ])('refuses an ADMIN changing $what of a SUPER_ADMIN and writes nothing', async ({
            body
        }) => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });
            const target = await account({ role: RoleEnum.SUPER_ADMIN });
            const before = await rowOf(target);

            const res = await edit({ jar: admin.jar, userId: target.userId, method, body: body() });

            expect(res.status).toBe(403);
            const { error } = (await res.json()) as { error: Record<string, unknown> };
            expect(error).toMatchObject({
                code: 'FORBIDDEN',
                reason: REASON,
                details: { reason: REASON }
            });
            expect(before?.email).toBe(target.email);
            expect(await rowOf(target)).toEqual(before);
        });

        it('refuses an ADMIN editing another ADMIN', async () => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });
            const target = await account({ role: RoleEnum.ADMIN });

            const res = await edit({
                jar: admin.jar,
                userId: target.userId,
                method,
                body: { email: newEmail() }
            });

            expect(res.status).toBe(403);
            expect((await rowOf(target))?.email).toBe(target.email);
        });

        it('lets an ADMIN edit a tourist and its own account', async () => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });
            const tourist = await account({});
            const email = newEmail();

            const other = await edit({
                jar: admin.jar,
                userId: tourist.userId,
                method,
                body: { email, displayName: 'Tourist' }
            });
            const own = await edit({
                jar: admin.jar,
                userId: admin.userId,
                method,
                body: { displayName: 'Myself' }
            });

            expect(other.status).toBe(200);
            expect(own.status).toBe(200);
            expect(await rowOf(tourist)).toMatchObject({ email, displayName: 'Tourist' });
            expect((await rowOf(admin))?.displayName).toBe('Myself');
        });

        it('applies the same rule on the protected tier, which calls the same service', async () => {
            const admin = await account({ role: RoleEnum.ADMIN });
            await harness.signIn({ jar: admin.jar, surface: 'web', email: admin.email });
            const privileged = await account({ role: RoleEnum.SUPER_ADMIN });
            const tourist = await account({});
            const body = { displayName: 'Edited' };
            const common = { jar: admin.jar, method, body };

            const refused = await editFromWeb({ ...common, userId: privileged.userId });
            const allowed = await editFromWeb({ ...common, userId: tourist.userId });

            expect(refused.status).toBe(403);
            expect(((await refused.json()) as { error: { reason?: string } }).error.reason).toBe(
                REASON
            );
            expect((await rowOf(privileged))?.displayName).not.toBe('Edited');
            expect(allowed.status).toBe(200);
            expect((await rowOf(tourist))?.displayName).toBe('Edited');
        });

        it('lets a SUPER_ADMIN edit an ADMIN', async () => {
            const superAdmin = await account({ role: RoleEnum.SUPER_ADMIN, signIn: true });
            const target = await account({ role: RoleEnum.ADMIN });
            const email = newEmail();

            const res = await edit({
                jar: superAdmin.jar,
                userId: target.userId,
                method,
                body: { email }
            });

            expect(res.status).toBe(200);
            expect((await rowOf(target))?.email).toBe(email);
        });
    });
});
