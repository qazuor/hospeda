import { describe, expect, it } from 'vitest';
import en from '../src/locales/en/admin-pages.json';
import es from '../src/locales/es/admin-pages.json';
import pt from '../src/locales/pt/admin-pages.json';

function structure({ entries }: Readonly<{ entries: Record<string, unknown> }>): string[] {
    return Object.entries(entries)
        .flatMap(([key, value]) => {
            if (typeof value === 'string')
                return [`${key}:${(value.match(/\{\{\w+\}\}/g) ?? []).sort().join(',')}`];
            if (!value || typeof value !== 'object')
                throw new Error(`Invalid translation value: ${key}`);
            return structure({ entries: value as Record<string, unknown> }).map(
                (child) => `${key}.${child}`
            );
        })
        .sort();
}

describe('recurring newsletter schedules locale parity', () => {
    it.each([
        [en, 'no edition is available in their language'],
        [es, 'no hay una edición disponible en su idioma'],
        [pt, 'não há uma edição disponível no seu idioma']
    ] as const)('explains missing editions even when the locale is enabled', (locale, copy) => {
        const { excluded_one, excluded_other } = locale.marketing.newsletter.schedules;
        expect(excluded_one).toContain(copy);
        expect(excluded_other).toContain(copy);
    });

    it.each([
        ['en', en],
        ['pt', pt]
    ] as const)('%s has the same keys and interpolation variables as es', (_lang, locale) => {
        const reference = structure({ entries: es.marketing.newsletter.schedules });
        const actual = structure({ entries: locale.marketing.newsletter.schedules });
        expect(actual).toEqual(reference);
    });
});
