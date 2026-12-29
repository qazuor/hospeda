/**
 * Editing an account follows the rule of banning, deleting and restoring it (HOS-4498,
 * rule of HOS-2766 D-10): an account that can block users is edited only by an actor
 * holding `user.block.privileged`. Without it, an ADMIN could give a SUPER_ADMIN account
 * a mailbox of its own, ask for a new password and sign in as SUPER_ADMIN. An account
 * granted a permission reserved to SUPER_ADMIN by hand is protected the same way, for
 * every action over an account.
 *
 * Actors are REAL: they sign in on the admin instance and their permissions are the seed
 * baseline read from `role_permission`, never forged with mock headers.
 *
 * Runs under `vitest.config.integration.ts` (`pnpm test:integration`).
 */
import { eq, rolePermission, userPermission, users } from '@repo/db';
import {
    PermissionEffectEnum,
    PermissionEnum,
    RoleEnum,
    SUPER_ADMIN_ONLY_PERMISSIONS
} from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';
import { validateApiEnv } from '../../../src/utils/env';
import { invalidateRolePermissionsCache } from '../../../src/utils/role-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';
import { getRouteManifest } from '../../helpers/route-manifest';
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
const OUTRANKS = 'SUBJECT_OUTRANKS_ACTOR';
/** The roles whose accounts an ADMIN edits every day. */
const ORDINARY_ROLES = [RoleEnum.HOST, RoleEnum.EDITOR, RoleEnum.CLIENT_MANAGER] as const;
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

/** One request per route that writes over the account in `{id}`; all follow the rule. */
const RULED_ROUTES = [
    { route: 'PATCH /:id', body: { displayName: 'Changed' }, ok: 200 },
    { route: 'PUT /:id', body: { displayName: 'Changed' }, ok: 200 },
    { route: 'DELETE /:id', body: undefined, ok: 200 },
    { route: 'POST /:id/restore', body: undefined, ok: 201 },
    { route: 'POST /:id/ban', body: { reason: 'Spam' }, ok: 200 },
    { route: 'POST /:id/unban', body: undefined, ok: 200 },
    { route: 'PUT /:id/internal-account', body: { internal: true }, ok: 200 },
    // Its own comparison is stricter (every permission) and gives the same answer.
    { route: 'POST /:id/close-on-request', body: { reason: 'Asked by mail' }, ok: 200 }
] as const;

const reserved: ReadonlySet<PermissionEnum> = new Set(SUPER_ADMIN_ONLY_PERMISSIONS);
const RESERVED_GATE =
    'Its gate is a permission reserved to SUPER_ADMIN, so an ADMIN never gets in: it is the ' +
    'route that hands out the power the rule protects.';
/** The writes that skip the rule, each with its reason. A new one needs a reason here. */
const EXEMPT_ROUTES: Readonly<Record<string, string>> = {
    'POST /:id/roles': RESERVED_GATE,
    'DELETE /:id/roles/:role': RESERVED_GATE,
    'POST /:id/permissions': RESERVED_GATE,
    'DELETE /:id/permissions/:permission': RESERVED_GATE,
    'PUT /:id/trusted-editor': RESERVED_GATE
};
const USERS_PATH = '/api/v1/admin/users';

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

/** Email verification may update the timestamp after account creation. */
const withoutUpdatedAt = (row: Awaited<ReturnType<typeof rowOf>>) => {
    if (!row) return row;
    const { updatedAt: _updatedAt, ...fields } = row;
    return fields;
};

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

/** Grants one person a permission reserved to SUPER_ADMIN, as the panel does. */
const grantActAs = ({ userId }: { readonly userId: string }) =>
    testDb.getDb().insert(userPermission).values({
        userId,
        permission: PermissionEnum.ACCOUNT_ACT_AS,
        effect: PermissionEffectEnum.GRANT
    });

const reasonOf = async (res: Response) =>
    ((await res.json()) as { error?: { reason?: string } }).error?.reason;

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
                [RoleEnum.ADMIN, RoleEnum.USER, ...ORDINARY_ROLES].flatMap((role) =>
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
            expect(withoutUpdatedAt(await rowOf(target))).toEqual(withoutUpdatedAt(before));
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

        it.each(ORDINARY_ROLES)('lets an ADMIN edit an ordinary %s', async (role) => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });
            const target = await account({ role });

            const res = await edit({
                jar: admin.jar,
                userId: target.userId,
                method,
                body: { displayName: 'Edited' }
            });

            expect(res.status).toBe(200);
            expect((await rowOf(target))?.displayName).toBe('Edited');
        });

        it('refuses an ADMIN editing a CLIENT_MANAGER granted ACCOUNT_ACT_AS', async () => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });
            const target = await account({ role: RoleEnum.CLIENT_MANAGER });
            await grantActAs(target);
            const before = await rowOf(target);

            const res = await edit({
                jar: admin.jar,
                userId: target.userId,
                method,
                body: { email: newEmail() }
            });

            expect(res.status).toBe(403);
            expect(await reasonOf(res)).toBe(OUTRANKS);
            expect(withoutUpdatedAt(await rowOf(target))).toEqual(withoutUpdatedAt(before));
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

    describe('every admin route that writes over an account', () => {
        /** The mounted routes under `/admin/users/:id` that are not reads, by `METHOD /path`. */
        const writes = () =>
            getRouteManifest({ app })
                .rows.filter(
                    ({ method, path }) => method !== 'GET' && path.startsWith(`${USERS_PATH}/:`)
                )
                .map((row) => ({
                    ...row,
                    route: `${row.method} ${row.path.slice(USERS_PATH.length)}`
                }));

        it('is proved below to follow the rule, or is exempt with a reason', () => {
            const decided = [
                ...RULED_ROUTES.map(({ route }) => route),
                ...Object.keys(EXEMPT_ROUTES)
            ];

            expect(
                writes()
                    .map(({ route }) => route)
                    .sort(),
                'A route that writes over an account must pass assertCanActOnPrivilegedTarget: ' +
                    'add it to RULED_ROUTES, or to EXEMPT_ROUTES with its reason.'
            ).toEqual(decided.sort());
        });

        it.each(
            Object.keys(EXEMPT_ROUTES)
        )('%s is exempt behind a reserved permission', (route) => {
            const gate = writes().find((row) => row.route === route)?.requiredPermissions ?? [];

            expect(gate.some((held) => reserved.has(held))).toBe(true);
        });
    });

    describe.each(RULED_ROUTES)('an ADMIN asking for $route', ({ route, body, ok }) => {
        const [method, path] = route.split(' ') as ['PATCH' | 'PUT' | 'POST' | 'DELETE', string];
        const ask = ({ jar, userId }: { readonly jar: Jar; readonly userId: string }) =>
            harness.adminApi({
                jar,
                path: `${USERS_PATH}${path.replace(':id', userId)}`,
                method,
                body
            });

        /** Runs the action over a CLIENT_MANAGER, granted ACCOUNT_ACT_AS or not. */
        const actOnClientManager = async ({ granted }: { readonly granted: boolean }) => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });
            const target = await account({ role: RoleEnum.CLIENT_MANAGER });
            if (granted) await grantActAs(target);
            if (path.endsWith('/restore')) {
                await testDb
                    .getDb()
                    .update(users)
                    .set({ deletedAt: new Date() })
                    .where(eq(users.id, target.userId));
            }
            const before = await rowOf(target);
            const res = await ask({ jar: admin.jar, userId: target.userId });
            return { res, before, after: await rowOf(target) };
        };

        it('is refused over a CLIENT_MANAGER granted ACCOUNT_ACT_AS, and writes nothing', async () => {
            const { res, before, after } = await actOnClientManager({ granted: true });

            expect(res.status).toBe(403);
            expect(await reasonOf(res)).toBe(OUTRANKS);
            expect(withoutUpdatedAt(after)).toEqual(withoutUpdatedAt(before));
        });

        it('is allowed over an ordinary CLIENT_MANAGER', async () => {
            const { res } = await actOnClientManager({ granted: false });

            expect(res.status).toBe(ok);
        });

        it('answers 404 for an account that does not exist', async () => {
            const admin = await account({ role: RoleEnum.ADMIN, signIn: true });

            const res = await ask({ jar: admin.jar, userId: crypto.randomUUID() });

            expect(res.status).toBe(404);
        });
    });

    it('lets a SUPER_ADMIN mark an ADMIN as an internal account', async () => {
        const superAdmin = await account({ role: RoleEnum.SUPER_ADMIN, signIn: true });
        const target = await account({ role: RoleEnum.ADMIN });

        const res = await harness.adminApi({
            jar: superAdmin.jar,
            path: `${USERS_PATH}/${target.userId}/internal-account`,
            method: 'PUT',
            body: { internal: true }
        });

        expect(res.status).toBe(200);
        expect((await rowOf(target))?.isInternalAccount).toBe(true);
    });
});
