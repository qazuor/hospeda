import { allianceLeads, getDb, inArray } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { setupPendingQueueApi } from './queue-test-helpers';

const view = PermissionEnum.ALLIANCE_LEAD_VIEW_ALL;
const manage = PermissionEnum.ALLIANCE_LEAD_MANAGE;
const api = setupPendingQueueApi([view, manage]);
const key = 'allianceLeads';

it('counts both unresolved states but not deleted or resolved leads', async () => {
    const db = getDb();
    const path = 'alliance/leads?unresolved=true';
    const baseline = await api.total(path);
    const oldest = new Date('1900-01-02T00:00:00Z');
    const rows = await db
        .insert(allianceLeads)
        .values(
            [
                { status: 'pending', createdAt: oldest },
                { status: 'reviewing', createdAt: new Date('1900-01-03T00:00:00Z') },
                {
                    status: 'pending',
                    createdAt: new Date('1900-01-01T00:00:00Z'),
                    deletedAt: new Date()
                },
                { status: 'rejected', createdAt: new Date('1900-01-01T00:00:00Z') }
            ].map((row) => ({
                ...row,
                kind: 'partner',
                contactName: 'Pending work fixture',
                email: `${crypto.randomUUID()}@example.test`,
                message: 'Pending work fixture'
            }))
        )
        .returning();
    const own = inArray(
        allianceLeads.id,
        rows.map(({ id }) => id)
    );
    try {
        expect(await api.read()).toContainEqual({
            key,
            status: 'ok',
            count: baseline + 2,
            oldestAt: oldest.toISOString()
        });
        expect(await api.total(path)).toBe(baseline + 2);
        expect(await db.select().from(allianceLeads).where(own)).toEqual(
            expect.arrayContaining(rows)
        );
    } finally {
        await db.delete(allianceLeads).where(own);
    }
});

it.each([view, manage])('omits the queue with only %s', async (permission) => {
    expect((await api.read([permission])).map((queue) => queue.key)).not.toContain(key);
});
