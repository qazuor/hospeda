/**
 * Regression tests for HOS-950: the admin app called `formatArs` with the short locale code returned by `useTranslations()`
 * (e.g. `'es'`) instead of a full BCP 47 tag (`'es-AR'`). `Intl.NumberFormat`
 * treats `'es'` as generic/European Spanish, which groups thousands
 * differently (and inconsistently) from `'es-AR'` — the same table column
 * showed "35.000,00 ARS" next to "5000,00 ARS" for amounts that only
 * differed in digit count.
 *
 * These tests exercise the REAL call chain from the bug report:
 * `formatArs` (admin) -> `formatCurrency` (@repo/i18n) -> `Intl`.
 */

import { describe, expect, it } from 'vitest';
import {
    formatArs,
    formatDateWithSeconds,
    formatDateWithTime,
    formatLongDate
} from '../../src/lib/format-helpers';

describe('formatArs', () => {
    describe('when given a short locale code (HOS-950 regression)', () => {
        it('should format 5000 as "$ 5.000,00"', () => {
            const result = formatArs({ value: 5000, locale: 'es' });

            expect(result).toBe('$ 5.000,00');
        });
    });
});

describe('HOS-4620 los instantes usan reloj de 24 horas', () => {
    it.each([
        formatDateWithTime,
        formatDateWithSeconds,
        formatLongDate
    ])('%o never writes "p. m.", which doubles a sentence full stop', (format) => {
        // 20:30 wherever the test runs: the helpers print the local time.
        const text = format({ date: new Date(2027, 2, 5, 20, 30), locale: 'es-AR' });
        expect(text).toContain('20:30');
        expect(text).not.toMatch(/[ap]\.\s*m\./);
    });
});
