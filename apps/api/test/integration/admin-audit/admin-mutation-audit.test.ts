/**
 * HOS-3787, HOS-3792, HOS-3785 over real rows: the two rows of an admin change survive the
 * rollback of the change itself, an intent has one result, and the register can be filtered.
 */
import { auditLogEntries, auditLogEntryModel, eq, getDb, sql } from '@repo/db';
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
        const read = async (query: string) =>
            app.request(`/api/v1/admin/audit-logs?${query}`, {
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

        const found = await read(`entity=events&action=update&targetId=${CLIENT_ID}`);
        expect(found.status).toBe(200);
        const { data } = await found.json();
        expect(data.items).toHaveLength(2);
        for (const item of data.items) {
            expect(item).toMatchObject({ entity: 'events', changedFields: ['name'] });
        }
        expect((await (await read('entity=nothing')).json()).data.items).toEqual([]);
        expect((await read('entityId=events')).status).toBe(400);
    });
});
