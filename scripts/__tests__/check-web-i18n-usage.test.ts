/**
 * @fileoverview `check:web-i18n-usage` (HOS-2808 T-7.3): the real tree passes, every rule fails
 * on one overlaid defect, the locale-scanning rules fail when the locales directory is absent
 * or emptied, and the in-file cases of the deleted vitest originals still hold.
 */
import { describe, expect, it } from 'vitest';
import { run, WEB_I18N_USAGE_RULES } from '../check-web-i18n-usage.js';
import { flattenKeys, LOCALES_DIR, valueAt } from '../web-source-contracts/rules-i18n.js';
import {
    emptied,
    jsonSet,
    type OverlayEdit,
    overlay,
    readReal,
    SHARED_CACHE,
    setPath
} from './helpers/package-scanners-overlay.js';

/** The violations of one rule over an overlay. */
function violationsOf(id: string, edits: readonly OverlayEdit[]): readonly string[] {
    const rule = WEB_I18N_USAGE_RULES.find((candidate) => candidate.id === id);
    if (rule === undefined) throw new Error(`no rule ${id}`);
    return (
        run({ rules: [rule], overrides: overlay(edits), cache: SHARED_CACHE }).results[0]
            ?.violations ?? []
    );
}

const account = (locale: string): string => `${LOCALES_DIR}/${locale}/account.json`;

/** rule id → the edits that must make it fail. */
const MUTATIONS: Readonly<Record<string, readonly OverlayEdit[]>> = {
    'user-reviews-listing-gone-i18n': [
        jsonSet(account('pt'), 'reviews.listingGone', 'Anúncio removido')
    ],
    'location-pin-not-set-i18n': [
        jsonSet(`${LOCALES_DIR}/en/host.json`, 'properties.editor.location.pinNotSet', '  ')
    ],
    'eventos-nuevo-no-access-i18n': [
        jsonSet(account('es'), 'myContent.events.create.noAccess.cta', '')
    ],
    'authors-namespace': [
        jsonSet(`${LOCALES_DIR}/es/authors.json`, 'posts.empty', 'Sin publicaciones')
    ]
};

describe('check:web-i18n-usage over the real tree', () => {
    it('passes', () => {
        const { exitCode, results, output } = run({ cache: SHARED_CACHE });
        expect(results.filter((result) => result.violations.length > 0)).toEqual([]);
        expect(exitCode).toBe(0);
        expect(output).toContain(`OK: ${WEB_I18N_USAGE_RULES.length} rule(s) passed.`);
    });

    it('carries unique ids, each origin an apps/web test path', () => {
        const ids = WEB_I18N_USAGE_RULES.map((rule) => rule.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { origin } of WEB_I18N_USAGE_RULES) expect(origin).toMatch(/^apps\/web\/test\//);
    });
});

describe('one failing fixture per rule', () => {
    it('covers every rule', () => {
        expect(Object.keys(MUTATIONS).sort()).toEqual(
            WEB_I18N_USAGE_RULES.map((rule) => rule.id).sort()
        );
    });

    it.each(Object.entries(MUTATIONS))('%s fails on its defect', (id, edits) => {
        const violations = violationsOf(id, edits);
        expect(violations.length).toBeGreaterThan(0);
        expect(violations.join('\n')).not.toMatch(/^the rule threw/m);
    });
});

describe.each(
    WEB_I18N_USAGE_RULES.map((rule) => [rule.id] as const)
)('%s over the locales directory', (id) => {
    it('fails when it is absent', () => {
        expect(violationsOf(id, [{ path: LOCALES_DIR, remove: true }]).length).toBeGreaterThan(0);
    });

    it('fails when it is emptied', () => {
        expect(violationsOf(id, emptied(LOCALES_DIR)).length).toBeGreaterThan(0);
    });
});

describe('ported cases and branches', () => {
    it('a fourth locale is checked the day it lands', () => {
        const violations = violationsOf('user-reviews-listing-gone-i18n', [
            { path: account('fr'), add: readReal(account('en')) }
        ]);
        expect(violations).toContain('fr: no expected listingGone copy recorded');
        expect(violations).toContain(
            'account.reviews.listingGone is not distinct across the locales'
        );
    });

    it('eventos-nuevo-no-access: a missing block is reported, not thrown', () => {
        expect(
            violationsOf('eventos-nuevo-no-access-i18n', [
                {
                    path: account('pt'),
                    json: (doc) => setPath(doc, 'myContent.events.noAccess', undefined)
                }
            ])
        ).toContain('pt: account.myContent.events.noAccess is missing');
    });

    it('authors-namespace: a locale drifting from es fails, and so does a revived dead key', () => {
        expect(
            violationsOf('authors-namespace', [
                jsonSet(`${LOCALES_DIR}/pt/authors.json`, 'posts.extra', 'x')
            ])
        ).toContain('pt: authors key set differs from es');
        expect(
            violationsOf('authors-namespace', [
                jsonSet(`${LOCALES_DIR}/es/authors.json`, 'pagination', { page: 'p' })
            ])
        ).toContain('authors.pagination.page is shipped again');
    });

    it('flattens nested keys and reads dotted paths', () => {
        expect(flattenKeys({ a: { b: 'x', c: { d: 'y' } } }, 'ns')).toEqual(['ns.a.b', 'ns.a.c.d']);
        expect(valueAt({ a: { b: 'x' } }, 'a.b')).toBe('x');
        expect(valueAt({ a: 'x' }, 'a.b')).toBeUndefined();
    });
});
