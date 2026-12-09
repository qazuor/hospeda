import { expect, it } from 'vitest';
import { getCalendar } from '../../../src/services/newsletter/schedule/schedule-calendar.js';
import { executeTick } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { saved, scheduleFixture, slotAt, tick } from './newsletter-schedule-run.fixtures.js';

/** Verify that calendar projections preserve the budget for slots the tick will dispatch. */
export function registerCalendarCases({ creatorId }: { readonly creatorId: string }) {
    it.each([
        { state: 'active', delayHours: 4, skipNextRun: false, status: 'missed' },
        { state: 'paused', delayHours: 1, skipNextRun: true, status: 'skipped_paused' }
    ] as const)('does not charge a due $status slot to the calendar budget', async (scenario) => {
        const { state, delayHours, skipNextRun, status } = scenario;
        const { schedule } = await scheduleFixture({
            creatorId,
            patch: { state, skipNextRun, maxEditions: 2, editionsSent: 1 }
        });
        const now = new Date(+slotAt + delayHours * 3_600_000);
        const before = await saved({ scheduleId: schedule.id });

        const projection = await getCalendar({ scheduleId: schedule.id, now, count: 4 });
        expect(await saved({ scheduleId: schedule.id })).toEqual(before);
        await executeTick(tick({ now }).input);

        expect(projection).toMatchObject([
            { slotAt, skipped: true, afterEnd: false },
            { localDate: '2026-12-02', skipped: skipNextRun, afterEnd: false },
            { localDate: '2026-12-03', skipped: false, afterEnd: !skipNextRun },
            { localDate: '2026-12-04', skipped: false, afterEnd: true }
        ]);
        expect(await saved({ scheduleId: schedule.id })).toMatchObject({
            schedule: { editionsSent: 1, skipNextRun },
            runs: [{ slotAt, status }]
        });
    });
}
