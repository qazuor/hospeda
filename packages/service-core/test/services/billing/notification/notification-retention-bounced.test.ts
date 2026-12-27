import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { expect, it, vi } from 'vitest';
import { NotificationRetentionService } from '../../../../src/services/billing/notification/notification-retention.service';

const { updateWhere, deleteWhere } = vi.hoisted(() => ({
    updateWhere: vi.fn(),
    deleteWhere: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => ({
        update: () => ({ set: () => ({ where: updateWhere }) }),
        delete: () => ({ where: deleteWhere })
    })
}));

it('excludes hard bounces in both the expiry and purge SQL predicates', async () => {
    const service = new NotificationRetentionService();
    updateWhere.mockResolvedValue({ rowCount: 1 });
    deleteWhere.mockResolvedValue({ rowCount: 1 });
    await service.markExpired();
    await service.purgeExpired();

    const dialect = new PgDialect();
    for (const clause of [updateWhere.mock.calls[0]?.[0], deleteWhere.mock.calls[0]?.[0]]) {
        const query = dialect.sqlToQuery(clause as SQL);
        expect(query.sql).toMatch(/"status"\s*<>\s*\$\d+/);
        expect(query.params).toContain('bounced');
    }
});
