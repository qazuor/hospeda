import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    agreementPeriodEnd,
    installmentTerm,
    lastPayableDayBefore,
    nextInstallmentAt
} from '../../../../src/services/billing/agreement/manual-agreement-calendar.ts';

const PROCESS_ZONES = ['UTC', 'America/Argentina/Buenos_Aires'] as const;

/** Noon UTC is 09:00 in Argentina: same calendar day in both zones. */
const noon = (date: string): Date => new Date(`${date}T12:00:00.000Z`);

describe.each(PROCESS_ZONES)('manual agreement calendar under process TZ=%s', (zone) => {
    beforeEach(() => {
        vi.stubEnv('TZ', zone);
    });
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('AC-12.43: a monthly first payment on March 1, 6 or 14 opens April 1', () => {
        for (const day of ['01', '06', '14']) {
            expect(nextInstallmentAt({ entryAt: noon(`2027-03-${day}`), cycleMonths: 1 })).toEqual(
                new Date('2027-04-01T03:00:00.000Z')
            );
        }
    });

    it('AC-12.44: on March 15, 20 or 31 it opens May 1, never prorated', () => {
        for (const day of ['15', '20', '31']) {
            expect(nextInstallmentAt({ entryAt: noon(`2027-03-${day}`), cycleMonths: 1 })).toEqual(
                new Date('2027-05-01T03:00:00.000Z')
            );
        }
    });

    it('AC-12.45: an annual agreement follows the same 14/15 entry rule', () => {
        expect(nextInstallmentAt({ entryAt: noon('2027-03-14'), cycleMonths: 12 })).toEqual(
            new Date('2028-03-01T03:00:00.000Z')
        );
        expect(nextInstallmentAt({ entryAt: noon('2027-03-15'), cycleMonths: 12 })).toEqual(
            new Date('2028-04-01T03:00:00.000Z')
        );
    });

    it('AC-12.46: the entry day is the Argentina day, at the exact midnight boundary', () => {
        // 2027-03-15T02:59:59.999Z is 23:59:59.999 on March 14 in Argentina.
        expect(
            nextInstallmentAt({
                entryAt: new Date('2027-03-15T02:59:59.999Z'),
                cycleMonths: 1
            })
        ).toEqual(new Date('2027-04-01T03:00:00.000Z'));
        // One millisecond later it is March 15 00:00 in Argentina.
        expect(
            nextInstallmentAt({ entryAt: new Date('2027-03-15T03:00:00.000Z'), cycleMonths: 1 })
        ).toEqual(new Date('2027-05-01T03:00:00.000Z'));
    });

    it('AC-12.49: wraps the year on monthly and annual entry dates', () => {
        expect(nextInstallmentAt({ entryAt: noon('2027-12-14'), cycleMonths: 1 })).toEqual(
            new Date('2028-01-01T03:00:00.000Z')
        );
        expect(nextInstallmentAt({ entryAt: noon('2027-12-15'), cycleMonths: 1 })).toEqual(
            new Date('2028-02-01T03:00:00.000Z')
        );
        expect(nextInstallmentAt({ entryAt: noon('2027-12-31'), cycleMonths: 1 })).toEqual(
            new Date('2028-02-01T03:00:00.000Z')
        );
        expect(nextInstallmentAt({ entryAt: noon('2027-12-15'), cycleMonths: 12 })).toEqual(
            new Date('2029-01-01T03:00:00.000Z')
        );
    });

    it('AC-12.47: an installment opened on the 1st is payable until the 10th', () => {
        expect(installmentTerm({ openedAt: noon('2027-03-01') })).toEqual({
            suspendsAt: new Date('2027-03-11T03:00:00.000Z'),
            lastPayableDay: '2027-03-10'
        });
    });

    it('gives ten payable days whatever day the installment opens', () => {
        expect(installmentTerm({ openedAt: noon('2027-03-04') })).toEqual({
            suspendsAt: new Date('2027-03-14T03:00:00.000Z'),
            lastPayableDay: '2027-03-13'
        });
        expect(installmentTerm({ openedAt: noon('2027-03-12') })).toEqual({
            suspendsAt: new Date('2027-03-22T03:00:00.000Z'),
            lastPayableDay: '2027-03-21'
        });
    });

    it('AC-12.25: a term due between 21:00 and 24:00 in Argentina still ends the day before', () => {
        // It is already January 11 in UTC: a UTC read would promise the 10th, the day it is due.
        for (const dueAt of ['2027-01-11T00:00:00.000Z', '2027-01-11T02:59:59.999Z'])
            expect(lastPayableDayBefore({ dueAt: new Date(dueAt) })).toBe('2027-01-09');
        expect(lastPayableDayBefore({ dueAt: new Date('2027-01-11T03:00:00.000Z') })).toBe(
            '2027-01-10'
        );
    });

    it('AC-12.25: the term does not read grace_days (there is none for MANUAL)', () => {
        expect(installmentTerm({ openedAt: noon('2027-03-01') }).lastPayableDay).toBe('2027-03-10');
    });

    it('installmentTerm uses the Argentina day, not the UTC one', () => {
        // 22:00 on March 1 in Argentina is 01:00 UTC on March 2: a UTC-only read
        // would push the term one day later.
        expect(installmentTerm({ openedAt: new Date('2027-03-02T01:00:00.000Z') })).toEqual({
            suspendsAt: new Date('2027-03-11T03:00:00.000Z'),
            lastPayableDay: '2027-03-10'
        });
    });

    it('agreementPeriodEnd routes MANUAL through the calendar and CARD through billingPeriodEnd', () => {
        const periodStart = noon('2027-03-14');
        expect(
            agreementPeriodEnd({ paymentMethod: 'MANUAL', cycleMonths: 1, periodStart })
        ).toEqual({ periodEnd: new Date('2027-04-01T03:00:00.000Z') });
        expect(agreementPeriodEnd({ paymentMethod: 'CARD', cycleMonths: 1, periodStart })).toEqual({
            periodEnd: new Date('2027-04-14T12:00:00.000Z')
        });
    });
});
