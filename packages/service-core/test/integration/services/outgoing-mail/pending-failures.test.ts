import { emailOutbox, outgoingMailModel } from '@repo/db';
import { inArray } from 'drizzle-orm';
import { afterEach, expect, it } from 'vitest';
import { getServiceTestDb } from '../helpers.js';

const ids: string[] = [];
afterEach(async () => {
    if (ids.length)
        await getServiceTestDb()
            .delete(emailOutbox)
            .where(inArray(emailOutbox.id, ids.splice(0)));
});

it('counts and lists the same recent unresolved failures, excluding suppressions and resends', async () => {
    const db = getServiceTestDb();
    // An isolated historical window avoids counting rows from other suites.
    const now = new Date('2001-12-01T12:00:00Z');
    const first = new Date('2001-11-25T12:00:00Z');
    const row = (createdAt: Date) => {
        const id = crypto.randomUUID();
        ids.push(id);
        return {
            id,
            recipientEmail: `${id}@example.test`,
            template: 'mail',
            payload: {},
            dedupKey: id,
            createdAt,
            status: 'failed' as const
        };
    };
    const oldest = row(first);
    const recent = row(now);
    const resent = row(new Date('2001-11-24T12:00:00Z'));
    await db
        .insert(emailOutbox)
        .values([
            oldest,
            recent,
            resent,
            { ...row(now), status: 'sent', resentFromId: resent.id },
            { ...row(now), lastError: 'suppressed:opt_out' },
            row(new Date('2001-11-24T11:59:59Z')),
            row(new Date('2001-12-01T12:00:01Z'))
        ]);
    expect(await outgoingMailModel.countPendingFailures(now)).toEqual({
        count: 2,
        oldestAt: first
    });
    const page = await outgoingMailModel.list({
        page: 1,
        pageSize: 25,
        pendingAsOf: now.toISOString()
    });
    expect(page.total).toBe(2);
    expect(page.items.map(({ id }) => id)).toEqual([`outbox:${recent.id}`, `outbox:${oldest.id}`]);
});
