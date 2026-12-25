/**
 * HOS-354 §6.5: the account write register. Names only, its own family, 12 months.
 */
import type { AuditLogEntryModel } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import {
    ACCOUNT_WRITE_EVENT_TYPE,
    AccountWriteAuditService
} from '../../../src/services/accountAccess/account-write-audit.service';
import type { ServiceLogger } from '../../../src/utils/service-logger';

const NOW = new Date('2026-12-24T04:50:00.000Z');
const CUTOFF = new Date('2025-12-24T04:50:00.000Z');

function build() {
    const model = {
        createQuiet: vi.fn(async () => ({ id: 'row-1' })),
        setStatusCodeQuiet: vi.fn(async () => true),
        purgeOlderThan: vi.fn(async () => 0),
        countOlderThan: vi.fn(async () => 7)
    };
    const logger = { info: vi.fn() } as unknown as ServiceLogger;
    const service = new AccountWriteAuditService({
        logger,
        model: model as unknown as AuditLogEntryModel
    });
    return { model, service };
}

const WRITE = {
    actorId: 'operator',
    subjectId: 'customer',
    accessSessionId: 'session',
    method: 'PATCH',
    path: '/api/v1/protected/venues/1',
    route: '/api/v1/protected/venues/:id',
    targetId: '1',
    fields: ['name', 'description']
};

describe('AccountWriteAuditService', () => {
    it('stores both people, the route and the field names, with no result yet', async () => {
        const { model, service } = build();

        const { id } = await service.record(WRITE);

        expect(id).toBe('row-1');
        expect(model.createQuiet).toHaveBeenCalledWith(
            expect.objectContaining({
                logType: 'account',
                eventType: 'account.write',
                actorId: 'operator',
                subjectId: 'customer',
                accessSessionId: 'session',
                statusCode: null,
                message: 'PATCH /api/v1/protected/venues/:id',
                data: { route: WRITE.route, fields: ['name', 'description'] }
            })
        );
    });

    it('caps how many names it keeps and how long each one is', async () => {
        const { model, service } = build();

        await service.record({
            ...WRITE,
            fields: Array.from({ length: 300 }, () => 'x'.repeat(500))
        });

        const [row] = model.createQuiet.mock.calls[0] as unknown as [
            { data: { fields: string[] } }
        ];
        expect(row.data.fields).toHaveLength(100);
        expect(row.data.fields[0]).toHaveLength(64);
    });

    it('lets the insert error reach the caller', async () => {
        const { model, service } = build();
        model.createQuiet.mockRejectedValueOnce(new Error('db down'));

        await expect(service.record(WRITE)).rejects.toThrow('db down');
    });

    it('purges its own rows in batches until one comes back short', async () => {
        const { model, service } = build();
        model.purgeOlderThan.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

        const result = await service.purgeExpired({ now: NOW, batchSize: 2 });

        expect(result).toEqual({
            cutoff: CUTOFF,
            deleted: 3,
            wouldDelete: 0,
            stoppedEarly: false
        });
        expect(model.purgeOlderThan).toHaveBeenCalledWith({
            before: CUTOFF,
            eventType: ACCOUNT_WRITE_EVENT_TYPE,
            limit: 2
        });
    });

    it('a dry run only counts, and an aborted run deletes nothing', async () => {
        const { model, service } = build();

        const dry = await service.purgeExpired({ now: NOW, dryRun: true });
        const aborted = await service.purgeExpired({ now: NOW, signal: AbortSignal.abort() });

        expect(dry.wouldDelete).toBe(7);
        expect(aborted).toMatchObject({ deleted: 0, stoppedEarly: true });
        expect(model.purgeOlderThan).not.toHaveBeenCalled();
    });
});
