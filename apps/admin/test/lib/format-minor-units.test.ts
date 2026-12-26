/**
 * HOS-4397 (AC-F5-7.1, AC-F5-7.2): amounts in cents are shown and typed one way.
 */

import { describe, expect, it } from 'vitest';
import { formatMinorUnits, parseMajorToMinor } from '../../src/lib/format-helpers';

/** `Intl` separates the symbol with a non-breaking space. */
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('formatMinorUnits', () => {
    it.each([
        ['ARS', 123456, '$ 1.234,56'],
        ['USD', 123456, 'US$ 1.234,56'],
        ['BRL', 123456, 'BRL 1.234,56'],
        ['ARS', 500000, '$ 5.000,00'],
        ['ARS', 0, '$ 0,00'],
        [null, 123450, '1.234,50'],
        [null, 0, '0,00']
    ])('shows %s %i as "%s"', (currency, amountMinor, expected) => {
        expect(plain(formatMinorUnits({ amountMinor, currency }))).toBe(expected);
    });
});

describe('parseMajorToMinor', () => {
    it.each([
        ['1234,56', 123456],
        ['1.234,56', 123456],
        ['1.234', 123400],
        ['1.234.567,89', 123456789],
        ['1234', 123400],
        ['12,5', 1250],
        ['0,07', 7],
        ['0', 0],
        [' 20 ', 2000],
        // Values a multiplication by 100 rounds wrong or needs rounding for.
        ['1,15', 115],
        ['8,2', 820],
        ['4,35', 435],
        ['90071992547409,91', Number.MAX_SAFE_INTEGER]
    ])('reads "%s" as %i cents', (text, expected) => {
        expect(parseMajorToMinor({ text })).toBe(expected);
    });

    it.each([
        '1234.56',
        '1.23',
        '1.2345',
        '1234.567',
        '12.34,56',
        '1,234.56',
        '1,234',
        '1,',
        ',50',
        '-5',
        '+5',
        '$ 5',
        '1e3',
        '1 234',
        'abc',
        '',
        '   ',
        '90071992547409,92'
    ])('rejects "%s"', (text) => {
        expect(parseMajorToMinor({ text })).toBeNull();
    });

    it('reads back exactly what the field starts with', () => {
        for (const amountMinor of [0, 1, 7, 99, 100, 115, 12550, 1800000, 123456789]) {
            const text = formatMinorUnits({ amountMinor, currency: null });
            expect(parseMajorToMinor({ text })).toBe(amountMinor);
        }
    });
});
