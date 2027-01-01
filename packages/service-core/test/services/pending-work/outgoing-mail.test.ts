import { outgoingMailModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, expect, it, vi } from 'vitest';
import { PendingWorkService } from '../../../src/services/pending-work/pending-work.service.js';
import { outgoingMailFailedPendingQueue } from '../../../src/services/pending-work/providers/outgoing-mail.js';

const now = new Date('2026-12-01T12:00:00Z');
const oldestAt = new Date('2026-11-28T12:00:00Z');
const actor = {
    id: 'test',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.DIRECT_EMAIL_VIEW]
};
const service = new PendingWorkService({
    providers: [outgoingMailFailedPendingQueue],
    logger: { warn: vi.fn() }
});

afterEach(() => vi.restoreAllMocks());

it('reads the aggregate for the snapshot and returns the oldest date', async () => {
    const read = vi
        .spyOn(outgoingMailModel, 'countPendingFailures')
        .mockResolvedValue({ count: 2, oldestAt });
    expect((await service.listForActor({ now, actor })).queues).toEqual([
        { key: 'outgoingMailFailed', status: 'ok', count: 2, oldestAt: oldestAt.toISOString() }
    ]);
    expect(read).toHaveBeenCalledExactlyOnceWith(now);
});

it('marks a failed read unavailable and does not return zero', async () => {
    vi.spyOn(outgoingMailModel, 'countPendingFailures').mockRejectedValue(
        new Error('Database unavailable')
    );
    expect((await service.listForActor({ now, actor })).queues).toEqual([
        { key: 'outgoingMailFailed', status: 'unavailable', count: null, oldestAt: null }
    ]);
});

it('does not read the queue without mail view permission', async () => {
    const read = vi.spyOn(outgoingMailModel, 'countPendingFailures');
    expect(
        (await service.listForActor({ now, actor: { ...actor, permissions: [] } })).queues
    ).toEqual([]);
    expect(read).not.toHaveBeenCalled();
});
