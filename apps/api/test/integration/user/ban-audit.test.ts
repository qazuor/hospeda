/**
 * HOS-4166 (AC-F2-8.1, AC-F2-8.2) over a real database: banning and unbanning leave the names
 * of the three columns they write, a refused ban leaves none, and nobody finds the reason.
 */
import { and, auditLogEntries, eq, getDb } from '@repo/db';
import { AuditEventType } from '@repo/logger';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, createOwner } from '../listing-publication/publication-routes.helpers';

const BAN_FIELDS = ['banned', 'banReason', 'banExpires'];
const REASON = 'wrote insults to a guest';

let app: ReturnType<typeof initApp>;
let actorId: string;

const post = async ({
    userId,
    action,
    body
}: {
    readonly userId: string;
    readonly action: 'ban' | 'unban';
    readonly body?: Record<string, unknown>;
}) =>
    app.request(`/api/v1/admin/users/${userId}/${action}`, {
        method: 'POST',
        headers: actorHeaders({
            id: actorId,
            role: RoleEnum.SUPER_ADMIN,
            permissions: Object.values(PermissionEnum)
        }),
        ...(body ? { body: JSON.stringify(body) } : {})
    });

/** How the change over `userId` ended, as the register tells it. */
const resultOf = async (userId: string) => {
    const rows = await getDb()
        .select()
        .from(auditLogEntries)
        .where(
            and(
                eq(auditLogEntries.eventType, AuditEventType.ADMIN_MUTATION),
                eq(auditLogEntries.targetId, userId)
            )
        );
    return rows.filter((row) => row.intentId !== null);
};

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await getDb().delete(auditLogEntries);
    actorId = (await createOwner()).id;
});
afterAll(async () => testDb.teardown());

describe('ban and unban in the panel register (HOS-4166)', () => {
    it.each([
        { action: 'ban', body: { reason: REASON } },
        { action: 'unban', body: undefined }
    ] as const)('$action keeps the names of the three columns', async ({ action, body }) => {
        const { id: userId } = await createOwner();

        expect((await post({ userId, action, body })).status).toBe(200);

        const results = await resultOf(userId);
        expect(results).toHaveLength(1);
        expect(results[0]).toMatchObject({
            actorId,
            entity: 'users',
            action,
            statusCode: 200,
            changedFields: BAN_FIELDS
        });
    });

    it('a ban on oneself keeps the attempt with no field', async () => {
        const response = await post({ userId: actorId, action: 'ban', body: { reason: REASON } });

        expect(response.status).toBe(422);
        expect(await resultOf(actorId)).toMatchObject([{ statusCode: 422, changedFields: [] }]);
    });

    it('no row holds the reason, whatever its type', async () => {
        const { id: userId } = await createOwner();
        await post({ userId, action: 'ban', body: { reason: REASON } });

        const rows = await getDb().select().from(auditLogEntries);

        expect(rows.length).toBeGreaterThanOrEqual(2);
        expect(JSON.stringify(rows)).not.toContain(REASON);
    });
});
