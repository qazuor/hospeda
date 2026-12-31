import { describe, expect, it } from 'vitest';
import { UNIT_NOUNS } from '../../schemas/src/enums/accommodation-unit.enum.js';
import accommodationUnitsEn from '../src/locales/en/accommodation-units.json';
import accommodationUnitsEs from '../src/locales/es/accommodation-units.json';
import accommodationUnitsPt from '../src/locales/pt/accommodation-units.json';

const LOCALES = ['es', 'en', 'pt'] as const;
const TABLES = {
    es: accommodationUnitsEs,
    en: accommodationUnitsEn,
    pt: accommodationUnitsPt
} as const;

type TranslationObject = Record<string, unknown>;

function collectKeys(obj: unknown, prefix = ''): string[] {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
        return [prefix];
    }
    return Object.entries(obj as TranslationObject).flatMap(([key, value]) =>
        collectKeys(value, prefix ? `${prefix}.${key}` : key)
    );
}

function collectStrings(obj: unknown, acc: string[] = []): string[] {
    if (typeof obj === 'string') {
        acc.push(obj);
    } else if (Array.isArray(obj)) {
        for (const item of obj) collectStrings(item, acc);
    } else if (typeof obj === 'object' && obj !== null) {
        for (const value of Object.values(obj as TranslationObject)) collectStrings(value, acc);
    }
    return acc;
}

describe('accommodation-units copy', () => {
    it('has the same keys in es, en and pt', () => {
        const es = collectKeys(TABLES.es).sort();
        expect(collectKeys(TABLES.en).sort()).toEqual(es);
        expect(collectKeys(TABLES.pt).sort()).toEqual(es);
    });

    it('provides singular, plural and gender for every unit noun in every locale', () => {
        for (const locale of LOCALES) {
            const unitNoun = TABLES[locale].unit_noun as TranslationObject;
            for (const noun of UNIT_NOUNS) {
                const entry = unitNoun[noun] as
                    | { singular?: unknown; plural?: unknown; gender?: unknown }
                    | undefined;
                expect(entry, `${locale}: missing ${noun}`).toBeDefined();
                expect(typeof entry?.singular, `${locale}.${noun}.singular`).toBe('string');
                expect((entry?.singular as string).trim().length).toBeGreaterThan(0);
                expect((entry?.plural as string).trim().length).toBeGreaterThan(0);
                expect(['feminine', 'masculine']).toContain(entry?.gender);
            }
        }
    });

    it('never calls units "tipo" (nor "type" in en), in singular or plural', () => {
        const forbidden: Record<(typeof LOCALES)[number], readonly string[]> = {
            es: ['tipos?'],
            en: ['tipos?', 'types?'],
            pt: ['tipos?']
        };
        for (const locale of LOCALES) {
            // Only the beds of a unit do have a type: "Tipo de cama".
            const { beds, ...form } = TABLES[locale].editor.form;
            expect(beds, `${locale}: the exception names nothing`).toBeDefined();
            const { editor } = TABLES[locale];
            const table = { ...TABLES[locale], editor: { ...editor, form } };
            for (const value of collectStrings(table)) {
                for (const word of forbidden[locale] ?? []) {
                    const found = new RegExp(`\\b${word}\\b`, 'i').test(value);
                    expect(found, `${locale}: "${value}" contains "${word}"`).toBe(false);
                }
            }
        }
    });
});
