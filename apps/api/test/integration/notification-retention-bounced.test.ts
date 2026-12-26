import { notificationLog, notificationLogModel } from '@repo/db';
import { NotificationRetentionService } from '@repo/service-core';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { testDb } from '../e2e/setup/test-database';

beforeAll(async () => {
    await testDb.setup();
});
afterAll(async () => {
    await testDb.teardown();
});

it('keeps both old and previously expired bounces while purging expired sends', async () => {
    const recipient = {
        freshBounce: 'bounce-new@example.test',
        expiredBounce: 'bounce-old@example.test',
        sent: 'sent-old@example.test'
    };
    const day = 86_400_000;
    const fields = {
        channel: 'email',
        type: 'retention-test',
        subject: 'Retention fixture',
        createdAt: new Date(Date.now() - 200 * day)
    };
    const expiredAt = new Date(Date.now() - 100 * day);
    const db = testDb.getDb();
    await db.insert(notificationLog).values([
        { ...fields, recipient: recipient.freshBounce, status: 'bounced' },
        { ...fields, recipient: recipient.expiredBounce, status: 'bounced', expiredAt },
        { ...fields, recipient: recipient.sent, status: 'sent', expiredAt }
    ]);

    await new NotificationRetentionService().runRetentionPolicy();
    const rows: (typeof notificationLog.$inferSelect)[] = await db
        .select()
        .from(notificationLog)
        .where(inArray(notificationLog.recipient, Object.values(recipient)));
    expect(rows.map((row) => row.recipient).sort()).toEqual([
        recipient.freshBounce,
        recipient.expiredBounce
    ]);
    expect(rows.find((row) => row.recipient === recipient.freshBounce)?.expiredAt).toBeNull();
    for (const address of [recipient.freshBounce, recipient.expiredBounce]) {
        expect(await notificationLogModel.hasHardBounce({ recipient: address })).toBe(true);
    }
});
