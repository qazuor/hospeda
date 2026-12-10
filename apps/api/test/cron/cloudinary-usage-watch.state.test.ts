/**
 * HOS-2952: threshold evaluation, email de-duplication and persisted-state reading of
 * the cloudinary-usage-watch cron (pure logic, no I/O).
 */
import { describe, expect, it } from 'vitest';
import {
    ALERT_EMAIL_REPEAT_MS,
    decideAlertActions,
    evaluateAlertState,
    findLatestWatchState,
    nextLastAlertEmailAt
} from '../../src/cron/jobs/cloudinary-usage-watch.state';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const READING = {
    creditsUsed: 20,
    creditsLimit: 25,
    usedPercent: 80,
    plan: 'Free',
    providerUpdatedAt: null,
    cloudName: 'hospeda'
};

describe('evaluateAlertState', () => {
    it.each([
        [79.99, 80, 'ok'],
        [80, 80, 'alert'],
        [16.96, 10, 'alert'],
        [100, 80, 'alert']
    ] as const)('%s%% against %s%% is %s', (usedPercent, thresholdPercent, expected) => {
        expect(evaluateAlertState({ usedPercent, thresholdPercent })).toBe(expected);
    });
});

describe('decideAlertActions', () => {
    it('fires nothing under the threshold', () => {
        expect(
            decideAlertActions({
                alertState: 'ok',
                previous: { alertState: 'alert', lastAlertEmailAt: null },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: false });
    });

    it('fires Sentry and email on the very first reading above the threshold', () => {
        expect(decideAlertActions({ alertState: 'alert', previous: null, now: NOW })).toEqual({
            captureSentry: true,
            emailDue: true
        });
    });

    it('fires Sentry and email when crossing from ok', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                previous: { alertState: 'ok', lastAlertEmailAt: null },
                now: NOW
            })
        ).toEqual({ captureSentry: true, emailDue: true });
    });

    it('stays silent the next hour while still above the threshold', () => {
        const lastAlertEmailAt = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();

        expect(
            decideAlertActions({
                alertState: 'alert',
                previous: { alertState: 'alert', lastAlertEmailAt },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: false });
    });

    it('emails again once the 24h window has passed, without a new Sentry event', () => {
        const lastAlertEmailAt = new Date(NOW.getTime() - ALERT_EMAIL_REPEAT_MS).toISOString();

        expect(
            decideAlertActions({
                alertState: 'alert',
                previous: { alertState: 'alert', lastAlertEmailAt },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: true });
    });

    it('retries the email next run when the crossing email was never delivered', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                previous: { alertState: 'alert', lastAlertEmailAt: null },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: true });
    });
});

describe('nextLastAlertEmailAt', () => {
    it('resets under the threshold so the next crossing alerts at once', () => {
        expect(
            nextLastAlertEmailAt({
                alertState: 'ok',
                previousLastAlertEmailAt: '2026-12-09T00:00:00.000Z',
                emailDelivered: false,
                now: NOW
            })
        ).toBeNull();
    });

    it('records now after a delivery', () => {
        expect(
            nextLastAlertEmailAt({
                alertState: 'alert',
                previousLastAlertEmailAt: null,
                emailDelivered: true,
                now: NOW
            })
        ).toBe(NOW.toISOString());
    });

    it('carries the previous value forward when nothing was delivered', () => {
        expect(
            nextLastAlertEmailAt({
                alertState: 'alert',
                previousLastAlertEmailAt: '2026-12-10T01:00:00.000Z',
                emailDelivered: false,
                now: NOW
            })
        ).toBe('2026-12-10T01:00:00.000Z');
    });
});

describe('findLatestWatchState', () => {
    const good = {
        reading: READING,
        thresholdPercent: 80,
        alertState: 'alert' as const,
        lastAlertEmailAt: null
    };

    it('skips failed runs, dry runs and unparseable details', () => {
        const state = findLatestWatchState({
            runs: [
                { dryRun: false, startedAt: '2026-12-10T12:00:00Z', details: { error: 'boom' } },
                { dryRun: true, startedAt: '2026-12-10T11:30:00Z', details: good },
                { dryRun: false, startedAt: new Date('2026-12-10T11:00:00Z'), details: good }
            ]
        });

        expect(state).toEqual({ details: good, checkedAt: '2026-12-10T11:00:00.000Z' });
    });

    it('returns null when no run carries a reading', () => {
        expect(
            findLatestWatchState({ runs: [{ dryRun: false, startedAt: NOW, details: undefined }] })
        ).toBeNull();
    });
});
