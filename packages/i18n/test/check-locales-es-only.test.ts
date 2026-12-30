/**
 * @file check-locales-es-only.test.ts
 * @description The panel texts (`admin-*`) are asked only in `es`; every other namespace
 * keeps the es/en/pt parity (HOS-3674, AC-F3-5.2).
 */

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLocales, isEsOnlyNamespace, type LocaleTree, report } from '../scripts/check-locales';
import { adminTrans } from '../src/config.admin';

type Files = Record<string, Record<string, unknown>>;

/** The web namespaces the check requires by name. */
const REQUIRED = [
    'nav',
    'footer',
    'common',
    'search',
    'contact',
    'ui',
    'account',
    'venue',
    'listing',
    'cookies',
    'partners'
];
const required: Files = Object.fromEntries(REQUIRED.map((ns) => [ns, { title: 'x' }]));

/** Every namespace of the catalog that is not of the panel, `common` included. */
const SHARED = readdirSync(resolve(import.meta.dirname, '../src/locales/es'))
    .map((file) => file.replace(/\.json$/, ''))
    .filter((namespace) => !namespace.startsWith('admin-'));

/** Three locales with the required namespaces in parity, plus the files of the case. */
const tree = ({ es = {}, en = {}, pt = {} }: { es?: Files; en?: Files; pt?: Files }): LocaleTree =>
    new Map(
        Object.entries({ es, en, pt }).map(([locale, files]) => [
            locale as 'es' | 'en' | 'pt',
            new Map(Object.entries({ ...required, ...files }))
        ])
    );

describe('check-locales with a Spanish-only panel', () => {
    it('does not load any English or Portuguese admin translations', () => {
        expect(Object.keys(adminTrans.es).length).toBeGreaterThan(0);
        expect(adminTrans.en).toEqual({});
        expect(adminTrans.pt).toEqual({});
    });

    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => vi.restoreAllMocks());

    it('passes with a panel namespace, or a panel key, that is only in es', () => {
        const result = checkLocales({
            locales: tree({
                es: { 'admin-pages': { a: 'A', b: 'B' }, 'admin-new': { a: 'A' } }
            })
        });

        expect(result.missingNamespaces).toEqual([]);
        expect(result.missingKeys).toEqual([]);
        expect(report(result)).toBe(false);
    });

    it.each(['en', 'pt'] as const)('rejects an admin namespace in %s', (locale) => {
        const result = checkLocales({
            locales: tree({
                es: { 'admin-pages': { a: 'A' } },
                [locale]: { 'admin-pages': { a: 'A' } }
            })
        });

        expect(report(result)).toBe(true);
    });

    it('fails when a panel namespace is missing in es', () => {
        const result = checkLocales({ locales: tree({ en: { 'admin-pages': { a: 'A' } } }) });

        expect(result.missingNamespaces).toEqual([{ locale: 'es', namespace: 'admin-pages' }]);
        expect(report(result)).toBe(true);
    });

    it('still rejects a development marker in the es texts of the panel', () => {
        const result = checkLocales({
            locales: tree({ es: { 'admin-pages': { a: '[TODO] A' } } })
        });

        expect(result.markedValues).toHaveLength(1);
        expect(report(result)).toBe(true);
    });

    it.each(['en', 'pt'] as const)('fails when a web key is missing in %s', (locale) => {
        const home = { home: { a: 'A', b: 'B' } };
        const result = checkLocales({
            locales: tree({ es: home, en: home, pt: home, [locale]: { home: { a: 'A' } } })
        });

        expect(result.missingKeys).toEqual([{ locale, namespace: 'home', key: 'b' }]);
        expect(report(result)).toBe(true);
    });

    it.each(['en', 'pt'] as const)('fails when a web namespace is missing in %s', (locale) => {
        const home = { home: { a: 'A' } };
        const result = checkLocales({
            locales: tree({ es: home, en: home, pt: home, [locale]: {} })
        });

        expect(result.missingNamespaces).toEqual([{ locale, namespace: 'home' }]);
        expect(report(result)).toBe(true);
    });

    it('asks for the three locales in every namespace that is not of the panel', () => {
        expect(SHARED).toContain('common');
        const full = Object.fromEntries(SHARED.map((ns) => [ns, { title: 'x', b: 'B' }]));
        const short = Object.fromEntries(SHARED.map((ns) => [ns, { title: 'x' }]));

        const { missingKeys } = checkLocales({ locales: tree({ es: full, en: short, pt: short }) });

        expect(missingKeys.map(({ locale, namespace }) => `${locale}/${namespace}`).sort()).toEqual(
            SHARED.flatMap((ns) => [`en/${ns}`, `pt/${ns}`]).sort()
        );
    });

    it('decides by the prefix and nothing else', () => {
        expect(isEsOnlyNamespace('admin-pages')).toBe(true);
        for (const ns of ['home', 'administration', 'web-admin-pages', 'emails'])
            expect(isEsOnlyNamespace(ns)).toBe(false);
    });
});
