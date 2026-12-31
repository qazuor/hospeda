import { PermissionEnum } from '@repo/schemas';
import { afterEach, expect, it, vi } from 'vitest';
import { PendingWorkService } from '../../../src/services/pending-work/pending-work.service.js';
import type { PendingQueueProvider } from '../../../src/services/pending-work/queue-provider.js';
import type { Actor } from '../../../src/types/index.js';

const actor: Actor = {
    id: 'operator',
    roles: [],
    permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
};
const now = new Date('2026-12-26T12:00:00.000Z');

afterEach(() => vi.useRealTimers());

it('omits queues unless the actor holds every required permission, without reading them', async () => {
    const read = vi.fn<PendingQueueProvider['read']>();
    const service = new PendingWorkService({
        providers: [
            {
                key: 'eventModeration',
                requiredPermissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.ACCESS_API_ADMIN
                ],
                read
            }
        ]
    });
    await expect(service.listForActor({ actor, now })).resolves.toEqual({
        queues: [],
        generatedAt: now.toISOString()
    });
    expect(read).not.toHaveBeenCalled();
});

it('starts independent reads in parallel and preserves registry order across failure and timeout', async () => {
    vi.useFakeTimers();
    const slow = vi.fn<PendingQueueProvider['read']>(() => new Promise(() => {}));
    const failed = vi.fn<PendingQueueProvider['read']>().mockRejectedValue(new Error('offline'));
    const healthy = vi
        .fn<PendingQueueProvider['read']>()
        .mockResolvedValue({ count: 0, oldestAt: null });
    const warn = vi.fn();
    const service = new PendingWorkService({
        providers: [
            { key: 'destinationModeration', requiredPermissions: [], read: slow },
            { key: 'postModeration', requiredPermissions: [], read: failed },
            { key: 'eventModeration', requiredPermissions: [], read: healthy }
        ],
        logger: { warn }
    });
    const result = service.listForActor({ actor, now });
    expect(slow).toHaveBeenCalledWith({ now, actor });
    expect(failed).toHaveBeenCalledWith({ now, actor });
    expect(healthy).toHaveBeenCalledWith({ now, actor });
    await vi.advanceTimersByTimeAsync(1500);
    expect(vi.getTimerCount()).toBe(0);
    await expect(result).resolves.toEqual({
        generatedAt: now.toISOString(),
        queues: [
            { key: 'destinationModeration', status: 'unavailable', count: null, oldestAt: null },
            { key: 'postModeration', status: 'unavailable', count: null, oldestAt: null },
            { key: 'eventModeration', status: 'ok', count: 0, oldestAt: null }
        ]
    });
    expect(warn.mock.calls.map(([details]) => details)).toEqual([
        { key: 'postModeration', timedOut: false },
        { key: 'destinationModeration', timedOut: true }
    ]);
});
