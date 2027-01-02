import { describe, expect, it } from 'vitest';
import { formatResponseTime } from '../../src/lib/format-response-time';

describe('formatResponseTime', () => {
    it.each([
        [0, '0 min'],
        [25, '25 min'],
        [59.6, '1 hora'],
        [60, '1 hora'],
        [90, '1,5 horas'],
        [720, '12 horas'],
        [1439, '24 horas'],
        [1440, '1 día'],
        [3600, '2,5 días'],
        [30925, '21 días']
    ])('formats %s minutes in Spanish as «%s»', (minutes, expected) => {
        // Arrange / Act
        const result = formatResponseTime({ minutes, locale: 'es' });
        // Assert
        expect(result).toBe(expected);
    });

    it.each([
        ['en', 60, '1 hour'],
        ['en', 90, '1.5 hours'],
        ['en', 30925, '21 days'],
        ['pt', 60, '1 hora'],
        ['pt', 720, '12 horas'],
        ['pt', 30925, '21 dias']
    ] as const)('uses the %s unit words for %s minutes', (locale, minutes, expected) => {
        expect(formatResponseTime({ minutes, locale })).toBe(expected);
    });
});
