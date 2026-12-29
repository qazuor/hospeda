/**
 * HOS-3787, HOS-3792, HOS-3785 over real rows: the two rows of an admin change survive the
 * rollback of the change itself, an intent has one result, and the register can be filtered.
 * HOS-3791: the list shows one row per change and names who did it.
 */
import { auditLogEntries, auditLogEntryModel, eq, getDb, sql, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    asText,
    buildAuditedApp,
    CLIENT_ID,
    OPERATOR_ID,
    SECRET_BODY
} from '../../helpers/admin-mutation-audit-app';
import { actorHeaders } from '../listing-publication/publication-routes.helpers';

const rowsOf = () =>
    getDb().select().from(auditLogEntries).where(eq(auditLogEntries.targetId, CLIENT_ID));

const readAudit = async ({
    app,
    path
}: {
    readonly app: ReturnType<typeof initApp>;
    readonly path: string;
}) =>
    app.request(`/api/v1/admin/audit-logs${path}`, {
        headers: {
            ...actorHeaders({
                id: OPERATOR_ID,
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.ACCESS_API_ADMIN,
                    PermissionEnum.AUDIT_LOG_VIEW
                ]
            }),
            'user-agent': 'vitest'
        }
    });

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => testDb.clean());
afterAll(async () => testDb.teardown());

describe('admin mutation audit, real rows', () => {
    it('keeps both rows when the change rolls back with a 500, and no value', async () => {
        const { send } = buildAuditedApp({
            route: {
                handler: async () =>
                    getDb().transaction(async (tx) => {
                        await tx.execute(sql`delete from audit_log_entries`);
                        throw new Error('rolled back');
                    })
            }
        });

        expect((await send({ body: SECRET_BODY })).status).toBe(500);

        const rows = await rowsOf();
        const intent = rows.find((row) => row.intentId === null);
        const result = rows.find((row) => row.intentId !== null);
        expect(rows).toHaveLength(2);
        expect(intent).toMatchObject({ statusCode: null, actorId: OPERATOR_ID });
        expect(result).toMatchObject({
            intentId: intent?.id,
            statusCode: 500,
            actorId: OPERATOR_ID,
            entity: 'clients',
            action: 'update',
            changedFields: ['email', 'password']
        });
        for (const value of Object.values(SECRET_BODY)) expect(asText(rows)).not.toContain(value);
    });

    it('accepts one result per intent', async () => {
        const row = {
            logType: 'audit',
            eventType: 'admin.mutation',
            severity: 'info',
            message: 'x',
            loggedAt: new Date()
        };
        const intent = await auditLogEntryModel.createQuiet(row);
        await auditLogEntryModel.createQuiet({ ...row, intentId: intent.id });
        await expect(
            auditLogEntryModel.createQuiet({ ...row, intentId: intent.id })
        ).rejects.toThrow();
        await expect(auditLogEntryModel.createQuiet(row)).resolves.toBeTruthy();
    });

    it('answers the audit log filtered by entity, action and id, and refuses an unknown filter', async () => {
        await buildAuditedApp().send({ body: { name: 'Ana' } });
        await buildAuditedApp({ mountAt: '/api/v1/admin/events' }).send({ body: { name: 'B' } });
        const app = initApp();
        const read = async (query: string) => readAudit({ app, path: `?${query}` });

        const found = await read(`entity=events&action=update&targetId=${CLIENT_ID}`);
        expect(found.status).toBe(200);
        const { data } = await found.json();
        expect(data.items).toHaveLength(1);
        expect(data.items[0]).toMatchObject({ entity: 'events', changedFields: ['name'] });
        expect((await (await read('entity=nothing')).json()).data.items).toEqual([]);
        expect((await read('entityId=events')).status).toBe(400);
    });

    it('lists one row per change, in the page and in the total, and names a live account only', async () => {
        const [live, deleted] = await getDb()
            .insert(users)
            .values([
                { email: 'live@local.test', slug: 'audit-live', displayName: 'Live Person' },
                {
                    email: 'deleted@local.test',
                    slug: 'audit-deleted',
                    displayName: 'Deleted Person',
                    deletedAt: new Date()
                }
            ])
            .returning();
        const change = {
            logType: 'audit',
            eventType: 'admin.mutation',
            severity: 'info',
            entity: 'venues',
            action: 'update',
            message: 'PATCH /x',
            loggedAt: new Date('2026-12-01T10:00:00.000Z')
        };
        const finished = await auditLogEntryModel.createQuiet({ ...change, actorId: live?.id });
        const result = await auditLogEntryModel.createQuiet({
            ...change,
            actorId: live?.id,
            intentId: finished.id,
            statusCode: 200,
            loggedAt: new Date('2026-12-01T10:00:01.000Z')
        });
        const unfinished = await auditLogEntryModel.createQuiet({
            ...change,
            actorId: deleted?.id
        });
        const app = initApp();

        const first = await (await readAudit({ app, path: '?pageSize=1&page=1' })).json();
        const second = await (await readAudit({ app, path: '?pageSize=1&page=2' })).json();

        expect(first.data.pagination).toMatchObject({ total: 2, totalPages: 2 });
        expect(first.data.items).toHaveLength(1);
        expect(first.data.items[0]).toMatchObject({
            id: result.id,
            confirmed: true,
            actorName: 'Live Person',
            actorEmail: 'live@local.test'
        });
        expect(second.data.items).toHaveLength(1);
        expect(second.data.items[0]).toMatchObject({
            id: unfinished.id,
            confirmed: false,
            actorName: null,
            actorEmail: null
        });
    });

    it('pages every change once when they share the date', async () => {
        const row = {
            logType: 'audit',
            eventType: 'admin.mutation',
            severity: 'info',
            message: 'x',
            loggedAt: new Date('2026-12-01T10:00:00.000Z')
        };
        await getDb()
            .insert(auditLogEntries)
            .values(Array.from({ length: 300 }, () => row));
        const app = initApp();
        for (const sort of ['loggedAt:desc', 'severity:desc']) {
            const ids: string[] = [];
            for (let page = 1; page <= 15; page += 1) {
                const path = `?pageSize=20&page=${page}&sort=${sort}`;
                const { data } = await (await readAudit({ app, path })).json();
                ids.push(...data.items.map((item: { id: string }) => item.id));
            }
            expect(ids).toHaveLength(300);
            expect(new Set(ids).size).toBe(300);
            expect(ids).toEqual([...ids].sort());
        }
    });

    it('offers the entities and actions of the last 90 days of the audit family', async () => {
        const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
        const event = {
            logType: 'audit',
            eventType: 'admin.mutation',
            severity: 'info',
            entity: 'venues',
            action: 'update',
            message: 'x',
            loggedAt: daysAgo(1)
        };
        await auditLogEntryModel.createQuiet(event);
        await auditLogEntryModel.createQuiet({ ...event, entity: 'events', loggedAt: daysAgo(89) });
        await auditLogEntryModel.createQuiet({ ...event, entity: 'old', loggedAt: daysAgo(91) });
        await auditLogEntryModel.createQuiet({ ...event, entity: 'other', logType: 'security' });
        await auditLogEntryModel.createQuiet({ ...event, entity: null, action: null });

        const response = await readAudit({ app: initApp(), path: '/facets' });

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            entities: ['events', 'venues'],
            actions: ['update']
        });
    });
});
