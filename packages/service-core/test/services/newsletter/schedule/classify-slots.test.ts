import type { SelectNewsletterSchedule } from '@repo/db';
import { createAdjustableClock } from '@repo/test-clock';
import { describe, expect, it } from 'vitest';
import { classifySlots } from '../../../../src/services/newsletter/schedule/classify-slots.js';

const slot = new Date('2026-12-01T11:00:00Z');
const schedule: SelectNewsletterSchedule = {
    id: 'schedule',
    name: 'Daily',
    state: 'active',
    frequency: 'daily',
    timeOfDayMinutes: 480,
    weekday: null,
    dayOfMonth: null,
    currentVersionId: 'version',
    nextSlotAt: slot,
    nextActionAt: slot,
    skipNextRun: false,
    skipUntil: null,
    endsAt: null,
    maxEditions: null,
    editionsSent: 0,
    activatedAt: slot,
    pausedAt: null,
    endedAt: null,
    endedReason: null,
    duplicatedFromId: null,
    createdBy: 'author',
    createdAt: slot,
    updatedAt: slot,
    deletedAt: null
};

describe('classifySlots', () => {
    it.each([
        { hours: 0, status: 'work', isLate: false },
        { hours: 2.5, status: 'work', isLate: true },
        { hours: 3, status: 'work', isLate: true },
        { hours: 3.5, status: 'missed', isLate: true }
    ])('classifies a slot at +$hours hours as $status', ({ hours, status, isLate }) => {
        const clock = createAdjustableClock({ start: slot });
        clock.advance({ ms: hours * 3_600_000 });

        const slots = classifySlots({
            schedule,
            version: { catchUpWindowHours: 3 },
            now: clock.now(),
            lastRunSlotAt: null
        });

        expect(slots).toEqual([
            {
                slotAt: slot,
                status,
                isLate,
                ...(status === 'missed' ? { reason: 'outside_catch_up' } : {})
            }
        ]);
    });

    it('marks all but the latest overdue slot as missed', () => {
        const clock = createAdjustableClock({ start: slot });
        clock.advance({ ms: 50.5 * 3_600_000 });

        const slots = classifySlots({
            schedule,
            version: { catchUpWindowHours: 3 },
            now: clock.now(),
            lastRunSlotAt: null
        });

        expect(slots.map(({ status }) => status)).toEqual(['missed', 'missed', 'work']);
        expect(slots.every(({ isLate }) => isLate)).toBe(true);
    });

    it('records the whole paused gap without consuming a skip or running late', () => {
        const now = new Date(+slot + 50 * 3_600_000);

        const slots = classifySlots({
            schedule: { ...schedule, state: 'paused', pausedAt: slot, skipNextRun: true },
            version: { catchUpWindowHours: 3 },
            now,
            lastRunSlotAt: null
        });

        expect(slots.map(({ status, isLate }) => [status, isLate])).toEqual(
            Array.from({ length: 3 }, () => ['skipped_paused', false])
        );
    });

    it.each([
        { hours: 2, status: 'work' },
        { hours: 4, status: 'missed' }
    ])('classifies a pre-pause slot as $status at +$hours hours', ({ hours, status }) => {
        const slots = classifySlots({
            schedule: { ...schedule, state: 'paused', pausedAt: new Date(+slot + 60_000) },
            version: { catchUpWindowHours: 3 },
            now: new Date(+slot + hours * 3_600_000),
            lastRunSlotAt: null
        });

        expect(slots).toMatchObject([{ slotAt: slot, status, isLate: true }]);
    });

    it('uses skip-next on the first unclaimed slot, even if several are due', () => {
        const now = new Date(+slot + 48 * 3_600_000);

        const slots = classifySlots({
            schedule: { ...schedule, skipNextRun: true },
            version: { catchUpWindowHours: 3 },
            now,
            lastRunSlotAt: null
        });

        expect(slots.map(({ status }) => status)).toEqual(['skipped_manual', 'missed', 'work']);
    });

    it.each([
        { state: 'paused', skipNextRun: true, untilOffset: 1, reason: 'paused' },
        { state: 'active', skipNextRun: true, untilOffset: 1, reason: 'skip_next_run' },
        { state: 'active', skipNextRun: false, untilOffset: 1, reason: 'skip_until' },
        { state: 'active', skipNextRun: false, untilOffset: 0, reason: 'outside_catch_up' }
    ] as const)('applies precedence: $reason', ({ state, skipNextRun, untilOffset, reason }) => {
        const clock = createAdjustableClock({ start: slot });
        clock.advance({ ms: 4 * 3_600_000 });

        const slots = classifySlots({
            schedule: {
                ...schedule,
                state,
                pausedAt: state === 'paused' ? slot : null,
                skipNextRun,
                skipUntil: new Date(slot.getTime() + untilOffset)
            },
            version: { catchUpWindowHours: 3 },
            now: clock.now(),
            lastRunSlotAt: null
        });

        expect(slots).toEqual([expect.objectContaining({ reason })]);
    });
});
