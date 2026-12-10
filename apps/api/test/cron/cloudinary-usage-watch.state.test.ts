/**
 * HOS-2952: threshold evaluation, email de-duplication and persisted-state reading of
 * the cloudinary-usage-watch cron (pure logic, no I/O).
 */
import { describe, expect, it } from 'vitest';
import {
    ALERT_EMAIL_REPEAT_MS,
    alertSeverityOf,
    decideAlertActions,
    evaluateAlertState,
    findLatestWatchState,
    nextEpisodeState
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

const EPISODE_NONE = {
    lastAlertEmailAt: null,
    lastAlertEmailSeverity: null,
    notifiedSeverity: null
} as const;

describe('alertSeverityOf', () => {
    it.each([
        [99.99, 'warning'],
        [100, 'critical'],
        [120, 'critical']
    ] as const)('%s%% is %s', (usedPercent, expected) => {
        expect(alertSeverityOf({ usedPercent })).toBe(expected);
    });
});

describe('decideAlertActions', () => {
    const anHourAgo = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();

    it('fires nothing under the threshold', () => {
        expect(
            decideAlertActions({
                alertState: 'ok',
                severity: 'warning',
                previous: { alertState: 'alert', ...EPISODE_NONE },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: false });
    });

    it('fires Sentry and email on the very first reading above the threshold', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'warning',
                previous: null,
                now: NOW
            })
        ).toEqual({ captureSentry: true, emailDue: true });
    });

    it('fires Sentry and email when crossing from ok', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'warning',
                previous: { alertState: 'ok', ...EPISODE_NONE },
                now: NOW
            })
        ).toEqual({ captureSentry: true, emailDue: true });
    });

    it('stays silent the next hour while still above the threshold at the same severity', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'warning',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt: anHourAgo,
                    lastAlertEmailSeverity: 'warning',
                    notifiedSeverity: 'warning'
                },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: false });
    });

    it('escalating to critical fires Sentry and email at once, inside the 24h window', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'critical',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt: anHourAgo,
                    lastAlertEmailSeverity: 'warning',
                    notifiedSeverity: 'warning'
                },
                now: NOW
            })
        ).toEqual({ captureSentry: true, emailDue: true });
    });

    it('stays silent the hour after the critical notice', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'critical',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt: anHourAgo,
                    lastAlertEmailSeverity: 'critical',
                    notifiedSeverity: 'critical'
                },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: false });
    });

    it('retries the critical email without a second Sentry event when it did not settle', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'critical',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt: anHourAgo,
                    lastAlertEmailSeverity: 'warning',
                    notifiedSeverity: 'critical'
                },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: true });
    });

    it('emails again once the 24h window has passed, without a new Sentry event', () => {
        const lastAlertEmailAt = new Date(NOW.getTime() - ALERT_EMAIL_REPEAT_MS).toISOString();

        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'warning',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt,
                    lastAlertEmailSeverity: 'warning',
                    notifiedSeverity: 'warning'
                },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: true });
    });

    it('retries the email next run when the crossing email never settled', () => {
        expect(
            decideAlertActions({
                alertState: 'alert',
                severity: 'warning',
                previous: { alertState: 'alert', ...EPISODE_NONE, notifiedSeverity: 'warning' },
                now: NOW
            })
        ).toEqual({ captureSentry: false, emailDue: true });
    });
});

describe('nextEpisodeState', () => {
    it('resets under the threshold so the next crossing alerts at once', () => {
        expect(
            nextEpisodeState({
                alertState: 'ok',
                severity: 'warning',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt: '2026-12-09T00:00:00.000Z',
                    lastAlertEmailSeverity: 'critical',
                    notifiedSeverity: 'critical'
                },
                sentryCaptured: false,
                emailSettled: false,
                now: NOW
            })
        ).toEqual(EPISODE_NONE);
    });

    it('records now and the severity after a settled email and a capture', () => {
        expect(
            nextEpisodeState({
                alertState: 'alert',
                severity: 'critical',
                previous: null,
                sentryCaptured: true,
                emailSettled: true,
                now: NOW
            })
        ).toEqual({
            lastAlertEmailAt: NOW.toISOString(),
            lastAlertEmailSeverity: 'critical',
            notifiedSeverity: 'critical'
        });
    });

    it('carries the previous email fields forward when nothing settled', () => {
        expect(
            nextEpisodeState({
                alertState: 'alert',
                severity: 'critical',
                previous: {
                    alertState: 'alert',
                    lastAlertEmailAt: '2026-12-10T01:00:00.000Z',
                    lastAlertEmailSeverity: 'warning',
                    notifiedSeverity: 'warning'
                },
                sentryCaptured: true,
                emailSettled: false,
                now: NOW
            })
        ).toEqual({
            lastAlertEmailAt: '2026-12-10T01:00:00.000Z',
            lastAlertEmailSeverity: 'warning',
            notifiedSeverity: 'critical'
        });
    });

    it('does not carry fields from a previous run that was under the threshold', () => {
        expect(
            nextEpisodeState({
                alertState: 'alert',
                severity: 'warning',
                previous: {
                    alertState: 'ok',
                    lastAlertEmailAt: '2026-12-10T01:00:00.000Z',
                    lastAlertEmailSeverity: 'warning',
                    notifiedSeverity: 'warning'
                },
                sentryCaptured: true,
                emailSettled: false,
                now: NOW
            })
        ).toEqual({ ...EPISODE_NONE, notifiedSeverity: 'warning' });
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

        // Records written before the severity fields existed parse with them as null.
        expect(state).toEqual({
            details: { ...good, lastAlertEmailSeverity: null, notifiedSeverity: null },
            checkedAt: '2026-12-10T11:00:00.000Z'
        });
    });

    it('returns null when no run carries a reading', () => {
        expect(
            findLatestWatchState({ runs: [{ dryRun: false, startedAt: NOW, details: undefined }] })
        ).toBeNull();
    });
});
