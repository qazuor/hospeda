/**
 * HOS-2966 T9 (`TRIAL_EXPIRED` → `TRIAL_ACTIVE`) by administrative action 11,
 * against the in-memory machine: AC-1, AC-2, AC-3, AC-4, AC-6, AC-7 and AC-11
 * at the machine level.
 */
import { PermissionEnum, TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { computePreExpiryMilestones } from '../../src/trial/trial-deadlines';
import { expireTrial } from '../../src/trial/trial-expiry';
import { InvalidTrialMachineInputError } from '../../src/trial/trial-machine-types';
import { reopenTrialByAdmin } from '../../src/trial/trial-reopen';
import { createInMemoryTrialMachine } from './in-memory-trial-machine';

const DAY = 86_400_000;
const userId = 'abcdefab-cdef-4abc-8def-abcdefabcdef';
const actorId = '22222222-2222-4222-8222-222222222222';
const vertical = VerticalEnum.ACCOMMODATION;
/** Started on a whole-day boundary; the reopen lands at 14:37, so `endsAt - startedAt` is fractional. */
const startedAt = new Date('2026-10-01T00:00:00.000Z');
const expiredEndsAt = new Date('2026-10-31T00:00:00.000Z');
const REOPEN_AT = new Date('2026-11-10T14:37:00.000Z');
const input = {
    userId,
    vertical,
    days: 60,
    reason: '  launch presentation bonus  ',
    actorId,
    actorPermissions: [PermissionEnum.TRIAL_EXTEND],
    isSystemActor: false
};

function setup(options: { seed?: boolean; status?: TrialStatusEnum } = {}) {
    const machine = createInMemoryTrialMachine();
    let now = REOPEN_AT;
    const clock = { now: () => now };
    const setNow = (value: Date) => {
        now = value;
    };
    if (options.seed !== false) {
        machine.seedTrial({
            id: 'trial-1',
            userId,
            vertical,
            status: options.status ?? TrialStatusEnum.TRIAL_EXPIRED,
            startedAt,
            endsAt: expiredEndsAt,
            deadlinesVersion: 2
        });
    }
    const events: { readonly change: string }[] = [];
    const invalidations: unknown[] = [];
    const afterCommit = {
        async invalidateUser(value: { readonly userId: string }) {
            expect(machine.log.at(-1)).toBe('commit');
            invalidations.push(value);
        },
        async emitCoverageChanged(value: {
            readonly userId: string;
            readonly vertical: typeof vertical;
            readonly sourceType: 'TRIAL';
            readonly change: 'CHANGED' | 'REMOVED' | 'ADDED';
        }) {
            expect(machine.log.at(-1)).toBe('commit');
            events.push(value);
        }
    };
    const reopen = (patch: Partial<typeof input> = {}) =>
        reopenTrialByAdmin({
            unitOfWork: machine.unitOfWork,
            clock,
            afterCommit,
            input: { ...input, ...patch }
        });
    const expire = () =>
        expireTrial({
            unitOfWork: machine.unitOfWork,
            clock,
            afterCommit,
            input: { userId, vertical }
        });
    return { machine, events, invalidations, reopen, expire, setNow };
}

describe('HOS-2966 T9 reopen of an expired trial', () => {
    it('AC-1/3/4/7: reopens with ends_at = now + days, schedules PRE_EXPIRY and audits once', async () => {
        // Arrange
        const f = setup();
        const endsAt = new Date(REOPEN_AT.getTime() + 60 * DAY);
        // Act
        const result = await f.reopen();
        // Assert
        expect(result).toEqual({
            reopened: true,
            previousEndsAt: expiredEndsAt,
            endsAt,
            totalDays: 101,
            notices: { coverageNotice: 'EMITTED', cacheInvalidation: 'DONE' }
        });
        const row = f.machine.trialOf(userId, vertical);
        expect(row).toMatchObject({ status: TrialStatusEnum.TRIAL_ACTIVE, endsAt, startedAt });
        expect(f.machine.adminReopens).toEqual([
            {
                trialId: 'trial-1',
                userId,
                vertical,
                actorId,
                reason: 'launch presentation bonus',
                days: 60,
                previousEndsAt: expiredEndsAt,
                endsAt,
                occurredAt: REOPEN_AT
            }
        ]);
        expect(f.machine.adminExtensions).toHaveLength(0);
        expect(f.machine.campaigns).toEqual([
            {
                userId,
                vertical,
                campaign: 'PRE_EXPIRY',
                at: endsAt,
                deadlinesVersion: 2,
                milestones: computePreExpiryMilestones({ endsAt })
            }
        ]);
        expect(f.machine.log).toEqual([
            'reopen',
            'cancel:RECOVERY',
            'scheduleExpiry',
            'recordReopen',
            'commit'
        ]);
        expect(f.events).toEqual([{ userId, vertical, sourceType: 'TRIAL', change: 'CHANGED' }]);
        expect(f.invalidations).toEqual([{ userId }]);
    });

    it('AC-7: totalDays is an integer when ends_at - started_at is not a whole number of days', async () => {
        // Arrange
        const f = setup();
        // Act
        const result = await f.reopen({ days: 1 });
        // Assert
        if (!result.reopened) throw new Error('Expected a reopen');
        const rawDays = (result.endsAt.getTime() - startedAt.getTime()) / DAY;
        expect(Number.isInteger(rawDays)).toBe(false);
        expect(Number.isInteger(result.totalDays)).toBe(true);
        expect(result.totalDays).toBe(Math.round(rawDays));
    });

    it('AC-2: withdraws the RECOVERY campaign that T3 scheduled, with reason trial-reopened', async () => {
        // Arrange: an active trial expires through T3, which schedules RECOVERY.
        const f = setup({ status: TrialStatusEnum.TRIAL_ACTIVE });
        f.setNow(expiredEndsAt);
        expect(await f.expire()).toMatchObject({ expired: true });
        expect(f.machine.campaigns.map((c) => c.campaign)).toEqual(['RECOVERY']);
        f.setNow(REOPEN_AT);
        // Act
        await f.reopen();
        // Assert
        expect(f.machine.campaigns.map((c) => c.campaign)).toEqual(['PRE_EXPIRY']);
        expect(f.machine.cancellations).toEqual([
            { campaign: 'RECOVERY', reason: 'trial-reopened' }
        ]);
    });

    it('AC-11: the reopened trial expires again through T3 and can be reopened a second time', async () => {
        // Arrange
        const f = setup();
        await f.reopen({ days: 10 });
        const secondEnd = new Date(REOPEN_AT.getTime() + 10 * DAY);
        // Act: the clock passes the new end and T3 runs again.
        f.setNow(secondEnd);
        const expiry = await f.expire();
        // Assert
        expect(expiry).toMatchObject({ expired: true, endsAt: secondEnd });
        expect(f.machine.trialOf(userId, vertical)?.status).toBe(TrialStatusEnum.TRIAL_EXPIRED);
        expect(f.machine.campaigns.map((c) => c.campaign)).toEqual(['PRE_EXPIRY', 'RECOVERY']);
        expect(f.events.map((e) => e.change)).toEqual(['CHANGED', 'REMOVED']);
        const later = new Date(secondEnd.getTime() + 3 * DAY);
        f.setNow(later);
        expect(await f.reopen({ days: 5 })).toMatchObject({
            reopened: true,
            previousEndsAt: secondEnd,
            endsAt: new Date(later.getTime() + 5 * DAY)
        });
        expect(f.machine.adminReopens).toHaveLength(2);
    });

    it.each([
        TrialStatusEnum.TRIAL_ACTIVE,
        TrialStatusEnum.TRIAL_CONVERTED
    ])('AC-6: %s answers NOT_EXPIRED with its status and changes nothing', async (status) => {
        // Arrange
        const f = setup({ status });
        // Act
        const result = await f.reopen();
        // Assert
        expect(result).toEqual({ reopened: false, reason: 'NOT_EXPIRED', status });
        expect(f.machine.trialOf(userId, vertical)).toMatchObject({
            status,
            endsAt: expiredEndsAt
        });
        expect(f.machine.adminReopens).toHaveLength(0);
        expect(f.machine.campaigns).toHaveLength(0);
        expect(f.events).toHaveLength(0);
    });

    it('AC-6: a missing row answers NO_TRIAL without effects', async () => {
        const f = setup({ seed: false });
        expect(await f.reopen()).toEqual({ reopened: false, reason: 'NO_TRIAL' });
        expect(f.events).toHaveLength(0);
    });

    it.each([
        { patch: { days: 0 }, field: 'days' },
        { patch: { days: 366 }, field: 'days' },
        { patch: { days: 1.5 }, field: 'days' },
        { patch: { reason: '   ' }, field: 'reason' },
        { patch: { actorId: 'bad-id' }, field: 'actorId' },
        { patch: { userId: 'bad-id' }, field: 'userId' }
    ])('AC-6: rejects invalid $field ($patch) before the lock', async ({ patch, field }) => {
        const f = setup();
        await expect(f.reopen(patch)).rejects.toBeInstanceOf(InvalidTrialMachineInputError);
        await expect(f.reopen(patch)).rejects.toMatchObject({ field });
        expect(f.machine.log).toHaveLength(0);
    });

    it.each([
        { why: 'own account', patch: { actorId: userId } },
        { why: 'no permission', patch: { actorPermissions: [] } },
        {
            why: 'another permission',
            patch: { actorPermissions: [PermissionEnum.LISTING_MODERATE] }
        },
        { why: 'system actor', patch: { isSystemActor: true } }
    ])('AC-6: step 3 refuses $why before any read', async ({ patch }) => {
        const f = setup();
        expect(await f.reopen(patch)).toEqual({ reopened: false, reason: 'FORBIDDEN' });
        expect(f.machine.log).toHaveLength(0);
        expect(f.machine.trialOf(userId, vertical)?.status).toBe(TrialStatusEnum.TRIAL_EXPIRED);
    });

    it('rolls back status, end and campaigns when the audit write fails', async () => {
        // Arrange
        const f = setup();
        f.machine.failRecordAdminReopen();
        // Act + Assert
        await expect(f.reopen()).rejects.toThrow('Injected admin reopen failure');
        expect(f.machine.log).toContain('rollback');
        expect(f.machine.trialOf(userId, vertical)).toMatchObject({
            status: TrialStatusEnum.TRIAL_EXPIRED,
            endsAt: expiredEndsAt
        });
        expect(f.machine.campaigns).toHaveLength(0);
        expect(f.machine.cancellations).toHaveLength(0);
        expect(f.events).toHaveLength(0);
        expect(f.invalidations).toHaveLength(0);
    });
});
