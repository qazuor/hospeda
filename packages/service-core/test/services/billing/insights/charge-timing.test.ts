import { expect, it } from 'vitest';
import {
    isOverdueCharge,
    isUpcomingCharge
} from '../../../../src/services/billing/insights/charge-timing.js';

const now = new Date('2026-05-15T12:00:00.000Z');
/** Midnight of June 1st in Argentina. */
const nextMonthStart = new Date('2026-06-01T03:00:00.000Z');
const shifted = (date: Date, ms: number) => new Date(date.getTime() + ms);

it.each([
    ['one millisecond ago', shifted(now, -1), false, true],
    ['exactly now', now, true, false],
    ['the last millisecond of the Argentine month', shifted(nextMonthStart, -1), true, false],
    ['the first instant of the next Argentine month', nextMonthStart, false, false],
    ['no date', null, false, false]
])('a charge due %s', (_label, nextChargeAt, upcoming, overdue) => {
    for (const status of ['ACTIVE', 'GRACE_PERIOD']) {
        const charge = { status, nextChargeAt };
        expect(isUpcomingCharge(charge, now, nextMonthStart)).toBe(upcoming);
        expect(isOverdueCharge(charge, now)).toBe(overdue);
    }
});

it.each([
    'PENDING_AUTHORIZATION',
    'PAUSED',
    'CANCELLED',
    'CHARGE_DECLINED'
])('%s is neither upcoming nor overdue', (status) => {
    expect(isUpcomingCharge({ status, nextChargeAt: now }, now, nextMonthStart)).toBe(false);
    expect(isOverdueCharge({ status, nextChargeAt: shifted(now, -1) }, now)).toBe(false);
});
