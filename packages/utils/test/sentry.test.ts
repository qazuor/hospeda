import { describe, expect, it } from 'vitest';
import {
    anonymizeEmail,
    buildSentryReportUri,
    CSP_REPORT_SAMPLE_RATE,
    isCspReportSampled
} from '../src/sentry';

describe('isCspReportSampled', () => {
    it('samples when the random draw is below the rate', () => {
        expect(isCspReportSampled({ rate: 0.1, random: () => 0.05 })).toBe(true);
    });

    it('does not sample when the random draw equals or exceeds the rate', () => {
        expect(isCspReportSampled({ rate: 0.1, random: () => 0.1 })).toBe(false);
        expect(isCspReportSampled({ rate: 0.1, random: () => 0.99 })).toBe(false);
    });

    it('never samples at rate 0 and always samples at rate 1', () => {
        expect(isCspReportSampled({ rate: 0, random: () => 0 })).toBe(false);
        expect(isCspReportSampled({ rate: 1, random: () => 0.999 })).toBe(true);
    });

    it('defaults to CSP_REPORT_SAMPLE_RATE (10%)', () => {
        // Arrange
        expect(CSP_REPORT_SAMPLE_RATE).toBe(0.1);

        // Act + Assert
        expect(isCspReportSampled({ random: () => 0.09 })).toBe(true);
        expect(isCspReportSampled({ random: () => 0.11 })).toBe(false);
    });

    it('works with no arguments (uses Math.random)', () => {
        expect(typeof isCspReportSampled()).toBe('boolean');
    });
});

describe('buildSentryReportUri', () => {
    it('returns a valid report URI for a valid DSN', () => {
        const result = buildSentryReportUri({
            dsn: 'https://abc123@o123456.ingest.sentry.io/4567890'
        });

        expect(result).toBe(
            'https://o123456.ingest.sentry.io/api/4567890/security/?sentry_key=abc123'
        );
    });

    it('returns null for an invalid DSN string', () => {
        const result = buildSentryReportUri({ dsn: 'not-a-valid-url' });

        expect(result).toBeNull();
    });

    it('returns null when the DSN is missing the project ID', () => {
        const result = buildSentryReportUri({ dsn: 'https://abc123@o123456.ingest.sentry.io/' });

        expect(result).toBeNull();
    });

    it('returns null when the DSN is missing the key (username)', () => {
        const result = buildSentryReportUri({
            dsn: 'https://o123456.ingest.sentry.io/4567890'
        });

        expect(result).toBeNull();
    });

    it('returns null for an empty DSN string', () => {
        const result = buildSentryReportUri({ dsn: '' });

        expect(result).toBeNull();
    });

    it('handles DSNs with sub-paths in the project ID', () => {
        const result = buildSentryReportUri({
            dsn: 'https://mykey@sentry.example.com/42'
        });

        expect(result).toBe('https://sentry.example.com/api/42/security/?sentry_key=mykey');
    });

    it('handles DSNs with custom Sentry hosts', () => {
        const result = buildSentryReportUri({
            dsn: 'https://secretkey@sentry.mycompany.com/99'
        });

        expect(result).toBe('https://sentry.mycompany.com/api/99/security/?sentry_key=secretkey');
    });
});

describe('anonymizeEmail', () => {
    it('keeps only the domain for a normal email address', () => {
        expect(anonymizeEmail('user@example.com')).toBe('***@example.com');
    });

    it('uses the LAST @-delimited segment as the domain for malformed addresses', () => {
        expect(anonymizeEmail('a@b@c.com')).toBe('***@c.com');
    });

    it('returns "***" for a string with no @ at all', () => {
        expect(anonymizeEmail('not-an-email')).toBe('***');
    });

    it('returns "***" when the email ends with @ and has no domain', () => {
        expect(anonymizeEmail('user@')).toBe('***');
    });

    it('returns "***" for an empty string', () => {
        expect(anonymizeEmail('')).toBe('***');
    });
});
