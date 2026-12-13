import {
    NewsletterContentTypeEnum,
    NewsletterScheduleFrequencyEnum,
    NewsletterScheduleSendModeEnum,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NewsletterScheduleService } from '../../../../src/services/newsletter/schedule/newsletter-schedule.service.js';
import { block } from './run.fixtures.js';

const { insert, update, select, transaction } = vi.hoisted(() => ({
    insert: vi.fn(),
    update: vi.fn(),
    select: vi.fn(),
    transaction: vi.fn()
}));
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    getDb: () => ({ select })
}));
vi.mock('../../../../src/utils/transaction.js', () => ({ withServiceTransaction: transaction }));

const id = '00000000-0000-4000-8000-000000000001';
const actor = {
    id,
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.NEWSLETTER_SCHEDULE_WRITE,
        PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE,
        PermissionEnum.NEWSLETTER_SCHEDULE_VIEW
    ]
};
const version = {
    enabledLocales: ['es' as const],
    blocks: [],
    contentType: NewsletterContentTypeEnum.OFFERS,
    bodies: [
        {
            locale: 'es' as const,
            subject: 'Subject',
            publicName: 'Public name',
            bodyJson: { type: 'doc' as const, content: [] }
        }
    ]
};
const recurrence = {
    frequency: NewsletterScheduleFrequencyEnum.WEEKLY,
    weekday: 1,
    timeOfDayMinutes: 540
} as const;
const schedule = {
    ...recurrence,
    id,
    name: 'Digest',
    state: 'paused',
    activatedAt: null,
    maxEditions: null,
    endsAt: null,
    currentVersionId: id
};
const now = new Date('2026-12-08T13:00:00Z');
const service = new NewsletterScheduleService({}, { now: () => now });

function selectRows(...rows: unknown[][]) {
    for (const batch of rows)
        select.mockReturnValueOnce({
            from: () => ({
                where: () =>
                    Object.assign(Promise.resolve(batch), {
                        for: () => Promise.resolve(batch),
                        limit: () => Promise.resolve(batch),
                        orderBy: () => Promise.resolve(batch)
                    })
            })
        });
}

beforeEach(() => {
    vi.resetAllMocks();
    transaction.mockImplementation(async (run) => run({ tx: { insert, update, select } }));
});

describe('NewsletterScheduleService', () => {
    it.each([
        'pause',
        'skipNext',
        'skipUntil',
        'end',
        'resume'
    ] as const)('rejects %s on an ended schedule without modifying it', async (operation) => {
        selectRows([{ ...schedule, state: 'ended' }]);

        const result = await service[operation](actor, { scheduleId: id, until: null });

        expect(result.error).toMatchObject({ code: 'ALREADY_EXISTS', reason: 'SCHEDULE_ENDED' });
        expect(update.mock.calls).toEqual([]);
    });

    it('rejects pausing a paused schedule and a non-future skip boundary', async () => {
        selectRows([schedule], [{ ...schedule, state: 'active' }]);

        const pause = await service.pause(actor, { scheduleId: id });
        const until = await service.skipUntil(actor, { scheduleId: id, until: now.toISOString() });

        expect(pause.error?.reason).toBe('SCHEDULE_NOT_ACTIVE');
        expect(until.error?.code).toBe('VALIDATION_ERROR');
        expect(update.mock.calls).toEqual([]);
    });

    it('renames a live template without writing any version rows', async () => {
        selectRows([schedule]);
        const patch = vi.fn(() => ({
            where: () => ({ returning: async () => [{ ...schedule, name: 'Renamed' }] })
        }));
        update.mockReturnValue({ set: patch });

        const result = await service.rename(actor, { scheduleId: id, name: ' Renamed ' });

        expect(result.data?.name).toBe('Renamed');
        expect(patch.mock.calls).toEqual([[{ name: 'Renamed', updatedAt: now }]]);
        expect(insert.mock.calls).toEqual([]);
    });
    it.each([
        'create',
        'append'
    ])('rejects an auto review window on %s before writing', async (operation) => {
        const withReviewWindow = { ...version, reviewWindowHours: 6 };
        const result =
            operation === 'create'
                ? await service.create(actor, {
                      name: 'Digest',
                      recurrence,
                      version: withReviewWindow
                  })
                : await service.createVersion(actor, {
                      scheduleId: id,
                      expectedVersionId: id,
                      version: {
                          ...withReviewWindow,
                          sendMode: NewsletterScheduleSendModeEnum.AUTO
                      }
                  });
        expect(result.error?.code).toBe('VALIDATION_ERROR');
        expect(transaction).not.toHaveBeenCalled();
    });
    it.each([20, 21])('only persists dispatchable versions with %s blocks', async (count) => {
        const blocks = Array.from({ length: count }, (_, i) => ({
            ...block,
            blockKey: `k-item${String(i).padStart(4, '0')}`
        }));
        const persist = vi
            .fn()
            .mockReturnValueOnce({ returning: async () => [schedule] })
            .mockReturnValueOnce({ returning: async () => [{ id, versionNumber: 1 }] })
            .mockReturnValueOnce({ returning: async () => version.bodies });
        insert.mockReturnValue({ values: persist });
        update.mockReturnValue({
            set: () => ({ where: () => ({ returning: async () => [schedule] }) })
        });
        const result = await service.create(actor, {
            name: 'Digest',
            recurrence,
            version: {
                ...version,
                blocks,
                bodies: version.bodies.map((body) => ({
                    ...body,
                    bodyJson: {
                        type: 'doc',
                        content: blocks.map(({ blockKey }) => ({
                            type: 'dynamicBlock',
                            attrs: { blockKey, config: '{}' }
                        }))
                    }
                }))
            }
        });
        if (count === 20) {
            expect(result.error).toBeUndefined();
            expect(persist).toHaveBeenCalledTimes(3);
        } else {
            expect(result.error?.code).toBe('VALIDATION_ERROR');
            expect(transaction).not.toHaveBeenCalled();
        }
    });

    it('denies unauthorized requests before validating malformed input', async () => {
        const denied = { ...actor, permissions: [] };
        const results = await Promise.all([
            service.get(denied, { scheduleId: 'invalid' }),
            service.activate(denied, { scheduleId: 'invalid' }),
            service.create(denied, { name: '', recurrence, version })
        ]);
        expect(results.map(({ error }) => error?.code)).toEqual([
            'FORBIDDEN',
            'FORBIDDEN',
            'FORBIDDEN'
        ]);
        expect(select).not.toHaveBeenCalled();
        expect(transaction).not.toHaveBeenCalled();
    });

    it.each([
        'create',
        'get',
        'list',
        'createVersion',
        'changeRecurrence',
        'activate',
        'resume',
        'duplicate'
    ] as const)('authorizes %s against the caller, not the payload actor', async (method) => {
        const caller = { ...actor, id: '00000000-0000-4000-8000-000000000002', permissions: [] };
        const params = { scheduleId: id, actor };
        const create = { actor, name: 'Digest', recurrence, version };
        const list = { actor, page: 1 };
        const invoke = {
            create: () => service.create(caller, create),
            get: () => service.get(caller, params),
            list: () => service.list(caller, list),
            createVersion: () =>
                service.createVersion(caller, {
                    ...params,
                    expectedVersionId: id,
                    version: { ...version, sendMode: NewsletterScheduleSendModeEnum.AUTO }
                }),
            changeRecurrence: () =>
                service.changeRecurrence(caller, { ...params, data: { recurrence } }),
            activate: () => service.activate(caller, params),
            resume: () => service.resume(caller, params),
            duplicate: () => service.duplicate(caller, params)
        };

        const result = await invoke[method]();

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(transaction).not.toHaveBeenCalled();
        expect(select).not.toHaveBeenCalled();
    });

    it('inserts the paused template, version 1 and body before moving the pointer', async () => {
        const persist = vi
            .fn()
            .mockReturnValueOnce({ returning: async () => [schedule] })
            .mockReturnValueOnce({ returning: async () => [{ id, versionNumber: 1 }] })
            .mockReturnValueOnce({ returning: async () => version.bodies });
        const patch = vi.fn(() => ({ where: () => ({ returning: async () => [schedule] }) }));
        insert.mockReturnValue({ values: persist });
        update.mockReturnValue({ set: patch });

        const payload = {
            name: 'Digest',
            recurrence,
            version,
            actor: { ...actor, id: '00000000-0000-4000-8000-000000000002' }
        };
        const result = await service.create(actor, payload);

        expect(result.data?.bodies).toEqual(version.bodies);
        expect(persist.mock.calls.map(([value]) => value)).toEqual([
            expect.objectContaining({ state: 'paused', createdBy: actor.id }),
            expect.objectContaining({
                sendMode: 'auto',
                createdBy: actor.id,
                versionNumber: 1,
                catchUpWindowHours: 12,
                reviewWindowHours: null
            }),
            [expect.objectContaining({ versionId: id, subject: 'Subject' })]
        ]);
        expect(patch).toHaveBeenCalledWith(expect.objectContaining({ currentVersionId: id }));
        expect(transaction).toHaveBeenCalledOnce();
    });

    it('validates contentType and rejects unavailable send modes without writing', async () => {
        const invalid = await service.create(actor, {
            name: 'Digest',
            recurrence,
            version: { ...version, contentType: undefined as never }
        });
        const window = await service.create(actor, {
            name: 'Digest',
            recurrence,
            version: { ...version, sendMode: NewsletterScheduleSendModeEnum.WINDOW }
        });
        expect(invalid.error?.code).toBe('VALIDATION_ERROR');
        expect(window.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'SEND_MODE_NOT_AVAILABLE'
        });
        expect(transaction).not.toHaveBeenCalled();
    });

    it('requires view permission and returns not found for an absent live row', async () => {
        selectRows([]);
        const denied = await service.list({ ...actor, permissions: [] }, {});
        const missing = await service.get(actor, { scheduleId: id });
        expect(denied.error?.code).toBe('FORBIDDEN');
        expect(missing.error?.code).toBe('NOT_FOUND');
        expect(select).toHaveBeenCalledOnce();
    });

    it('uses the injected instant for activation and recurrence changes', async () => {
        selectRows(
            [schedule],
            [{ sendMode: 'auto' }],
            [{ ...schedule, state: 'active' }],
            [{ catchUpWindowHours: 12 }]
        );
        const patch = vi.fn(() => ({ where: () => ({ returning: async () => [schedule] }) }));
        update.mockReturnValue({ set: patch });

        await service.activate(actor, { scheduleId: id });
        await service.changeRecurrence(actor, {
            scheduleId: id,
            data: { recurrence: { ...recurrence, weekday: 4, timeOfDayMinutes: 1080 } }
        });

        expect(patch).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                state: 'active',
                activatedAt: now,
                nextSlotAt: new Date('2026-12-14T12:00:00Z')
            })
        );
        expect(patch).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                nextSlotAt: new Date('2026-12-10T21:00:00Z'),
                nextActionAt: new Date('2026-12-10T21:00:00Z')
            })
        );
    });

    it.each([
        { state: 'active', activatedAt: now, reason: 'SCHEDULE_NOT_PAUSED' },
        { state: 'paused', activatedAt: null, reason: 'SCHEDULE_NOT_PAUSED' },
        { state: 'ended', activatedAt: now, reason: 'SCHEDULE_ENDED' }
    ])('refuses resume for $state schedules with activatedAt=$activatedAt', async ({
        state,
        activatedAt,
        reason
    }) => {
        selectRows([{ ...schedule, state, activatedAt }]);
        const result = await service.resume(actor, { scheduleId: id });
        expect(result.error?.reason).toBe(reason);
        expect(update).not.toHaveBeenCalled();
    });

    it('resumes at a future slot without resetting the original activation date', async () => {
        const activatedAt = new Date('2026-12-01T13:00:00Z');
        selectRows([{ ...schedule, activatedAt }], [{ sendMode: 'auto' }], []);
        const patch = vi.fn(() => ({ where: () => ({ returning: async () => [schedule] }) }));
        update.mockReturnValue({ set: patch });

        const result = await service.resume(actor, { scheduleId: id });

        expect(result.error).toBeUndefined();
        expect(patch).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                state: 'active',
                activatedAt,
                pausedAt: null,
                nextSlotAt: new Date('2026-12-14T12:00:00Z'),
                nextActionAt: new Date('2026-12-14T12:00:00Z')
            })
        );
    });

    it('duplicates the current version into a fresh paused schedule with provenance and no progress', async () => {
        const copyId = '00000000-0000-4000-8000-000000000002';
        selectRows(
            [
                {
                    ...schedule,
                    state: 'ended',
                    editionsSent: 7,
                    skipNextRun: true,
                    maxEditions: 7,
                    activatedAt: now,
                    endsAt: now,
                    endedReason: 'max_editions'
                }
            ],
            [
                {
                    ...version,
                    id,
                    versionNumber: 4,
                    sendMode: 'auto',
                    softCapPolicy: 'respect',
                    catchUpWindowHours: 12,
                    reviewWindowHours: null
                }
            ],
            version.bodies
        );
        const values = vi
            .fn()
            .mockReturnValueOnce({ returning: async () => [{ id: copyId }] })
            .mockReturnValueOnce({ returning: async () => [{ id: copyId, versionNumber: 1 }] })
            .mockReturnValueOnce({ returning: async () => version.bodies });
        insert.mockReturnValue({ values });
        const patch = vi.fn(() => ({ where: () => ({ returning: async () => [{ id: copyId }] }) }));
        update.mockReturnValue({ set: patch });

        const result = await service.duplicate(actor, { scheduleId: id });

        expect(result.error).toBeUndefined();
        expect(values.mock.calls[0]?.[0]).toEqual({
            ...recurrence,
            dayOfMonth: null,
            name: schedule.name,
            createdBy: actor.id,
            duplicatedFromId: id,
            maxEditions: 7,
            state: 'paused'
        });
        expect(values).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ scheduleId: copyId, versionNumber: 1 })
        );
        expect(values).toHaveBeenNthCalledWith(3, [
            expect.objectContaining({ versionId: copyId, subject: 'Subject' })
        ]);
        expect(patch).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ currentVersionId: copyId })
        );
    });

    it('appends a version with a changed subject and never updates the old version', async () => {
        selectRows([schedule], [{ id, versionNumber: 1, sendMode: 'auto' }]);
        const insertValues = vi
            .fn()
            .mockReturnValueOnce({ returning: async () => [{ id: 'next', versionNumber: 2 }] })
            .mockReturnValueOnce({ returning: async () => [] });
        insert.mockReturnValue({ values: insertValues });
        const patch = vi.fn(() => ({ where: () => ({ returning: async () => [schedule] }) }));
        update.mockReturnValue({ set: patch });

        await service.createVersion(actor, {
            scheduleId: id,
            expectedVersionId: id,
            version: {
                ...version,
                sendMode: NewsletterScheduleSendModeEnum.AUTO,
                bodies: version.bodies.map((body) => ({ ...body, subject: 'New' }))
            }
        });

        expect(insertValues).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ versionNumber: 2, reviewWindowHours: null })
        );
        expect(insertValues).toHaveBeenNthCalledWith(2, [
            expect.objectContaining({ versionId: 'next', subject: 'New' })
        ]);
        expect(patch).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ currentVersionId: 'next' })
        );
    });
});
