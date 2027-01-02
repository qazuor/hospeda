import { AccommodationCalendarSyncModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { PendingWorkService } from '../../../src/services/pending-work/pending-work.service.js';
import { calendarErrorsPendingQueue } from '../../../src/services/pending-work/providers/calendar-errors.js';
import { pendingQueueRegistry } from '../../../src/services/pending-work/queue-registry.js';

it('registers calendar errors with their permission and reports a read failure as unavailable', async () => {
    expect(pendingQueueRegistry).toContain(calendarErrorsPendingQueue);
    const actor = {
        id: 'operator',
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_ANY]
    };
    const service = new PendingWorkService({
        providers: [calendarErrorsPendingQueue],
        logger: { warn: vi.fn() }
    });
    const oldestAt = new Date('2026-12-01T12:00:00Z');
    const count = vi.spyOn(AccommodationCalendarSyncModel.prototype, 'countActiveErrors');
    try {
        count
            .mockResolvedValueOnce({ count: 2, oldestAt })
            .mockRejectedValueOnce(new Error('Database offline'));
        expect((await service.listForActor({ actor })).queues).toEqual([
            { key: 'calendarErrors', status: 'ok', count: 2, oldestAt: oldestAt.toISOString() }
        ]);
        expect((await service.listForActor({ actor })).queues).toEqual([
            { key: 'calendarErrors', status: 'unavailable', count: null, oldestAt: null }
        ]);
        expect(
            (await service.listForActor({ actor: { ...actor, permissions: [] } })).queues
        ).toEqual([]);
        expect(count).toHaveBeenCalledTimes(2);
    } finally {
        count.mockRestore();
    }
});
