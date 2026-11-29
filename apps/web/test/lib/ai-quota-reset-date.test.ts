import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatAiQuotaResetDate, resolveAiQuotaResetsAt } from '@/lib/ai-quota-reset-date';

describe('formatAiQuotaResetDate', () => {
    const RESETS_AT = '2026-12-01T03:00:00.000Z';

    afterEach(() => vi.unstubAllEnvs());

    it.each([
        ['es', '1 de diciembre'],
        ['en', 'December 1'],
        ['pt', '1 de dezembro']
    ] as const)('should render the 1st in %s', (locale, expected) => {
        // Arrange + Act
        const label = formatAiQuotaResetDate({ resetsAt: RESETS_AT, locale });

        // Assert
        expect(label).toBe(expected);
    });

    it('should format in Argentina time even when the instant is still the 30th in UTC-8', () => {
        // Arrange: 03:00Z is 19:00 of Nov 30 in Los Angeles (UTC-8).
        const instant = new Date(RESETS_AT);
        const browserDay = new Intl.DateTimeFormat('en', {
            day: 'numeric',
            timeZone: 'America/Los_Angeles'
        }).format(instant);

        // Act
        const label = formatAiQuotaResetDate({ resetsAt: instant, locale: 'es' });

        // Assert
        expect(browserDay).toBe('30');
        expect(label).toBe('1 de diciembre');
    });
});

describe('resolveAiQuotaResetsAt', () => {
    it.each([
        ['2026-11-20T15:00:00.000Z', '2026-12-01T03:00:00.000Z'],
        ['2026-11-30T23:30:00-03:00', '2026-12-01T03:00:00.000Z'],
        ['2026-12-01T00:30:00-03:00', '2027-01-01T03:00:00.000Z'],
        ['2026-12-31T22:00:00-03:00', '2027-01-01T03:00:00.000Z']
    ])('should return the next Argentina month boundary for %s', (now, expected) => {
        // Arrange + Act
        const { resetsAt } = resolveAiQuotaResetsAt({ now: new Date(now) });

        // Assert
        expect(resetsAt).toBe(expected);
    });
});
