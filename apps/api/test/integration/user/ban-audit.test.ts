/**
 * HOS-4166 (AC-F2-8.1, AC-F2-8.2) over a real database: banning and unbanning leave the names
 * of the columns that really changed, a repeated or refused decision leaves none, and nobody
 * finds the reason.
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
    const EXPIRES = '2099-01-01T00:00:00.000Z';
    const BAN = { reason: REASON, expiresAt: EXPIRES };

    it('exposes the effective ban fields on the admin detail without the private reason', async () => {
        const { id: userId } = await createOwner();
        expect((await post({ userId, action: 'ban', body: BAN })).status).toBe(200);
        const response = await app.request(`/api/v1/admin/users/${userId}`, {
            headers: actorHeaders({
                id: actorId,
                role: RoleEnum.SUPER_ADMIN,
                permissions: Object.values(PermissionEnum)
            })
        });
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(data).toMatchObject({ banned: true, banExpires: EXPIRES });
        expect(data).not.toHaveProperty('banReason');
    });

    /** Runs the decisions in order; the fields the register keeps for each one. */
    const fieldsOf = async (
        steps: readonly {
            readonly action: 'ban' | 'unban';
            readonly body?: typeof BAN | { reason: string };
        }[]
    ) => {
        const { id: userId } = await createOwner();
        const fields: unknown[] = [];
        for (const step of steps) {
            await getDb().delete(auditLogEntries);
            const response = await post({ userId, ...step });
            expect(response.status).toBe(200);
            expect((await response.json()).data).not.toHaveProperty('changedFields');
            const [result, ...rest] = await resultOf(userId);
            expect(rest).toEqual([]);
            expect(result).toMatchObject({
                actorId,
                entity: 'users',
                action: step.action,
                statusCode: 200
            });
            fields.push(result?.changedFields);
        }
        return fields;
    };

    it('a ban and its unban keep the names of the columns that changed', async () => {
        expect(await fieldsOf([{ action: 'ban', body: BAN }, { action: 'unban' }])).toEqual([
            BAN_FIELDS,
            BAN_FIELDS
        ]);
        expect(
            await fieldsOf([{ action: 'ban', body: { reason: REASON } }, { action: 'unban' }])
        ).toEqual([
            ['banned', 'banReason'],
            ['banned', 'banReason']
        ]);
    });

    it('repeating the same decision keeps the attempt with no field', async () => {
        expect(
            await fieldsOf([
                { action: 'unban' },
                { action: 'ban', body: BAN },
                { action: 'ban', body: BAN },
                { action: 'unban' },
                { action: 'unban' }
            ])
        ).toEqual([[], BAN_FIELDS, [], BAN_FIELDS, []]);
    });

    it('concurrent identical bans and unbans record the change exactly once', async () => {
        const { id: userId } = await createOwner();
        for (let iteration = 0; iteration < 20; iteration += 1) {
            for (const action of ['ban', 'unban'] as const) {
                await getDb().delete(auditLogEntries);
                const responses = await Promise.all(
                    [0, 1].map(() =>
                        post({ userId, action, ...(action === 'ban' ? { body: BAN } : {}) })
                    )
                );
                expect(responses.map((response) => response.status)).toEqual([200, 200]);
                const rows = await resultOf(userId);
                expect(rows).toHaveLength(2);
                expect(rows.map((row) => row.changedFields)).toEqual(
                    expect.arrayContaining([BAN_FIELDS, []])
                );
            }
        }
    }, 120000);

    it('repeating a ban with another datum keeps that datum only', async () => {
        const other = { reason: 'another reason', expiresAt: EXPIRES };
        expect(
            await fieldsOf([
                { action: 'ban', body: BAN },
                { action: 'ban', body: other },
                { action: 'ban', body: { ...other, expiresAt: '2099-02-01T00:00:00.000Z' } },
                { action: 'ban', body: { reason: other.reason } }
            ])
        ).toEqual([BAN_FIELDS, ['banReason'], ['banExpires'], ['banExpires']]);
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
