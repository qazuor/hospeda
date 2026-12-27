/**
 * Granting a role to a user that does not exist answers 404, not 500 (HOS-4498), against a
 * real PostgreSQL: the foreign key of `user_role` is what says the user is missing.
 */
import { eq, getDb, userRoleAudit } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const app = initApp();

const grant = ({ actorId, userId }: { readonly actorId: string; readonly userId: string }) =>
    app.request(`/api/v1/admin/users/${userId}/roles`, {
        method: 'POST',
        headers: actorHeaders({
            id: actorId,
            role: RoleEnum.SUPER_ADMIN,
            permissions: Object.values(PermissionEnum)
        }),
        body: JSON.stringify({ role: RoleEnum.EDITOR })
    });

describe('POST /admin/users/:id/roles', () => {
    beforeAll(async () => {
        validateApiEnv();
        await testDb.setup();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it('answers 404 for a user that does not exist and records nothing', async () => {
        const { id: actorId } = await createOwner();

        const response = await grant({ actorId, userId: crypto.randomUUID() });

        expect(response.status).toBe(404);
        const { error } = (await response.json()) as { error: { code: string } };
        expect(error.code).toBe('NOT_FOUND');
        expect(
            await getDb().select().from(userRoleAudit).where(eq(userRoleAudit.by, actorId))
        ).toEqual([]);
    });

    it('still grants the role to one that exists', async () => {
        const { id: actorId } = await createOwner();
        const { id: userId } = await createOwner();

        expect((await grant({ actorId, userId })).ok).toBe(true);
    });
});
