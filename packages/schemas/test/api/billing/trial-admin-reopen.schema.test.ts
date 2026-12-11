import { describe, expect, it } from 'vitest';
import {
    ADMIN_REOPEN_TRIAL_MAX_DAYS,
    AdminReopenTrialRequestSchema,
    AdminReopenTrialResponseSchema
} from '../../../src/api/billing/trial-admin-reopen.schema.js';

const valid = {
    userId: 'abcdefab-cdef-4abc-8def-abcdefabcdef',
    vertical: 'accommodation',
    days: 60,
    reason: '  bonus for the launch presentation  '
};

describe('HOS-2966 admin reopen trial request schema', () => {
    it('accepts a valid request and trims the reason', () => {
        // Arrange + Act
        const parsed = AdminReopenTrialRequestSchema.parse(valid);
        // Assert
        expect(parsed.reason).toBe('bonus for the launch presentation');
        expect(parsed.days).toBe(60);
    });

    it.each([1, ADMIN_REOPEN_TRIAL_MAX_DAYS])('accepts the bound %i', (days) => {
        expect(AdminReopenTrialRequestSchema.safeParse({ ...valid, days }).success).toBe(true);
    });

    it.each([
        { patch: { days: 0 }, why: 'zero days' },
        { patch: { days: 366 }, why: 'past the sanity bound' },
        { patch: { days: 1.5 }, why: 'non-integer days' },
        { patch: { reason: '   ' }, why: 'blank reason' },
        { patch: { reason: 'x'.repeat(1001) }, why: 'reason over 1000 characters' },
        { patch: { userId: 'not-a-uuid' }, why: 'bad user id' },
        { patch: { vertical: 'unknown' }, why: 'unknown vertical' },
        { patch: { extra: true }, why: 'unknown key' }
    ])('rejects $why', ({ patch }) => {
        expect(AdminReopenTrialRequestSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
    });
});

describe('HOS-2966 admin reopen trial response schema', () => {
    const response = {
        previousEndsAt: '2026-11-10T12:00:00.000Z',
        endsAt: '2027-01-09T15:30:00.000Z',
        totalDays: 90
    };

    it('accepts an integer total', () => {
        expect(AdminReopenTrialResponseSchema.safeParse(response).success).toBe(true);
    });

    it('rejects a fractional total (the HOS-2965 shape)', () => {
        expect(
            AdminReopenTrialResponseSchema.safeParse({ ...response, totalDays: 90.14 }).success
        ).toBe(false);
    });
});
