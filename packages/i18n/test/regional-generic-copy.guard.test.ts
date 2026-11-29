/**
 * @file regional-generic-copy.guard.test.ts
 * @description HOS-2647: generic meta descriptions must speak for the whole Entre Ríos Litoral.
 * The accommodation-type and event-category descriptions are the SEO copy of pages that list the
 * entire region, so none of them may name a single city again. A city stays legitimate where it is
 * a fact (team origin, contact address, form placeholders, footer link), and those are not here.
 */

import fs from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = ['es', 'en', 'pt'] as const;
const SINGLE_CITY = /Concepci[oó]n del Uruguay/i;

// Default import on purpose: `test/setup.ts` mocks the named `readFileSync` export.
const read = (locale: string, ns: string): Record<string, unknown> =>
    JSON.parse(fs.readFileSync(resolve(__dirname, `../src/locales/${locale}/${ns}.json`), 'utf8'));

/** Every `description` string under a dotted container path. */
const descriptions = (tree: Record<string, unknown>, path: string): Record<string, string> => {
    const container = path
        .split('.')
        .reduce<unknown>(
            (node, key) => (node as Record<string, unknown> | undefined)?.[key],
            tree
        ) as Record<string, { description?: string }> | undefined;
    expect(container, path).toBeDefined();
    return Object.fromEntries(
        Object.entries(container ?? {})
            .filter(([, v]) => typeof v?.description === 'string')
            .map(([k, v]) => [`${path}.${k}`, v.description as string])
    );
};

describe.each(LOCALES)('generic regional copy (%s)', (locale) => {
    it('accommodation-type descriptions do not name Concepción del Uruguay', () => {
        const accommodations = read(locale, 'accommodations');
        const found = {
            ...descriptions(accommodations, 'typePage.typeDetails'),
            ...descriptions(accommodations, 'byType.types')
        };
        expect(Object.keys(found).length).toBeGreaterThanOrEqual(8);
        for (const [key, text] of Object.entries(found)) {
            expect(text, `${locale}:${key}`).not.toMatch(SINGLE_CITY);
        }
    });

    it('event-category descriptions do not name Concepción del Uruguay', () => {
        const found = descriptions(read(locale, 'event'), 'categoryPage.categories');
        expect(Object.keys(found).length).toBeGreaterThanOrEqual(6);
        for (const [key, text] of Object.entries(found)) {
            expect(text, `${locale}:${key}`).not.toMatch(SINGLE_CITY);
        }
    });

    it.each([
        ['contact', 'page.description'],
        ['common', 'promotions.page.description'],
        ['features', 'hero.lede'],
        ['experience', 'landing.benefits.item1.desc']
    ])('%s %s is not single-city', (ns, path) => {
        const value = path
            .split('.')
            .reduce<unknown>(
                (node, key) => (node as Record<string, unknown> | undefined)?.[key],
                read(locale, ns)
            );
        expect(typeof value, `${locale}:${ns}.${path}`).toBe('string');
        expect(value as string, `${locale}:${ns}.${path}`).not.toMatch(SINGLE_CITY);
    });
});

describe.each(LOCALES)('home namespace has no single-city dead copy (%s)', (locale) => {
    it('does not carry the retired home.page.description / home.heroCarousel.subheadline keys', () => {
        const home = read(locale, 'home') as {
            page?: Record<string, unknown>;
            heroCarousel?: Record<string, unknown>;
        };
        expect(home.page).toBeDefined();
        expect(home.page).not.toHaveProperty('description');
        expect(home.heroCarousel).toBeDefined();
        expect(home.heroCarousel).not.toHaveProperty('subheadline');
    });

    it('no remaining home string names Concepción del Uruguay in page or heroCarousel', () => {
        const home = read(locale, 'home');
        for (const container of ['page', 'heroCarousel']) {
            expect(JSON.stringify(home[container]), `${locale}:home.${container}`).not.toMatch(
                SINGLE_CITY
            );
        }
    });
});
