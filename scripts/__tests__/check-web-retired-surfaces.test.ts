/**
 * @fileoverview `check:web-retired-surfaces` (HOS-2808 T-7.3): the real tree passes, every
 * rule fails on one overlaid defect, the directory scans fail when their directory is absent
 * or emptied, and the in-file cases of the deleted vitest originals still hold. Retired paths
 * are spelled by concatenation, as in the rule modules.
 */
import { describe, expect, it } from 'vitest';
import { run, WEB_RETIRED_SURFACE_RULES } from '../check-web-retired-surfaces.js';
import {
    LEGACY_MEDIA_USE,
    RETIRED_ACCOUNT_PRIMITIVES,
    retiredPrimitiveImport
} from '../web-source-contracts/rules-retired-files.js';
import { stripPublishComments } from '../web-source-contracts/rules-retired-urls.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';
import {
    emptied,
    type OverlayEdit,
    overlay,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const SRC = 'apps/web/src';
const PLANT = 'zz-planted-fixture';
const PUB = 'publicar';

/** The violations of one rule over an overlay. */
function violationsOf(id: string, edits: readonly OverlayEdit[]): readonly string[] {
    const rule = WEB_RETIRED_SURFACE_RULES.find((candidate) => candidate.id === id);
    if (rule === undefined) throw new Error(`no rule ${id}`);
    return (
        run({ rules: [rule], overrides: overlay(edits), cache: SHARED_CACHE }).results[0]
            ?.violations ?? []
    );
}

const add = (path: string, content: string): OverlayEdit => ({ path, add: content });

/** rule id → the edits that must make it fail. */
const MUTATIONS: Readonly<Record<string, readonly OverlayEdit[]>> = {
    'retired-account-primitives': [
        add(
            `${SRC}/components/${PLANT}.astro`,
            "---\nimport X from './account/AccountPagination.astro';\n---"
        )
    ],
    'no-legacy-listing-media-section': [
        add(`${SRC}/components/listing/editor/use-listing-media.ts`, 'export const x = 1;')
    ],
    'no-legacy-mobile-menu-triggers': [
        add(`${SRC}/components/${PLANT}.tsx`, `<button data-${'mobile-'}toggle />`)
    ],
    'no-links-to-superseded-publish-urls': [
        add(`${SRC}/lib/${PLANT}.ts`, `const url = buildUrl({ locale, path: '${PUB}/nueva' });`)
    ],
    'removed-old-billing-urls': [
        add(`${SRC}/lib/${PLANT}.ts`, `const href = '/es/mi-cuenta/${'addons'}/';`)
    ],
    'retired-pricing-urls': [
        add(
            `packages/notifications/src/${PLANT}.ts`,
            `const href = '/suscriptores/${'propietarios'}/';`
        )
    ]
};

describe('check:web-retired-surfaces over the real tree', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:web-retired-surfaces' }))(
        'passes',
        () => {
            const { exitCode, results, output } = run({ cache: SHARED_CACHE });
            expect(results.filter((result) => result.violations.length > 0)).toEqual([]);
            expect(exitCode).toBe(0);
            expect(output).toContain(`OK: ${WEB_RETIRED_SURFACE_RULES.length} rule(s) passed.`);
        }
    );

    it('carries unique ids, each origin an apps/web test path', () => {
        const ids = WEB_RETIRED_SURFACE_RULES.map((rule) => rule.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { origin } of WEB_RETIRED_SURFACE_RULES)
            expect(origin).toMatch(/^apps\/web\/test\//);
    });
});

describe('one failing fixture per rule', () => {
    it('covers every rule', () => {
        expect(Object.keys(MUTATIONS).sort()).toEqual(
            WEB_RETIRED_SURFACE_RULES.map((rule) => rule.id).sort()
        );
    });

    it.each(Object.entries(MUTATIONS))('%s fails on its defect', (id, edits) => {
        const violations = violationsOf(id, edits);
        expect(violations.length).toBeGreaterThan(0);
        expect(violations.join('\n')).not.toMatch(/^the rule threw/m);
    });
});

describe.each([
    ['retired-account-primitives', SRC],
    ['no-legacy-listing-media-section', SRC],
    ['no-legacy-mobile-menu-triggers', SRC],
    ['no-links-to-superseded-publish-urls', SRC],
    ['removed-old-billing-urls', SRC]
])('%s over %s', (id, dir) => {
    it('fails when the directory is absent', () => {
        expect(violationsOf(id, [{ path: dir, remove: true }]).length).toBeGreaterThan(0);
    });

    it('fails when the directory is emptied', () => {
        expect(violationsOf(id, emptied(dir)).length).toBeGreaterThan(0);
    });
});

describe('retired-pricing-urls: the repo-wide scan', () => {
    it('fails when packages/ is absent (a scan root that must exist)', () => {
        expect(
            violationsOf('retired-pricing-urls', [{ path: 'packages', remove: true }]).length
        ).toBeGreaterThan(0);
    });

    it('fails when the one known-present path is gone (the search is live)', () => {
        expect(
            violationsOf('retired-pricing-urls', [{ path: 'apps', remove: true }]).join('\n')
        ).toMatch(/the rule threw|planes\/anfitriones\/precios/);
    });

    it('lets a comment line and an allowlisted redirect page name the path', () => {
        expect(
            violationsOf('retired-pricing-urls', [
                add(
                    `packages/notifications/src/${PLANT}.ts`,
                    ` * moved off /suscriptores/${'propietarios'}/`
                ),
                add(
                    `${SRC}/pages/[lang]/suscriptores/${PLANT}.astro`,
                    `<a href="/suscriptores/${'propietarios'}/">`
                )
            ])
        ).toEqual([]);
    });
});

describe('ported in-file cases', () => {
    it('retired-account-primitives: a file that comes back fails', () => {
        const [file] = Object.keys(RETIRED_ACCOUNT_PRIMITIVES);
        expect(
            violationsOf('retired-account-primitives', [add(`${SRC}/${file}`, '---\n---')])
        ).toContain(`${file}: must stay deleted`);
        expect(
            retiredPrimitiveImport().test("@import x from '../account/AccountSectionCard.astro';")
        ).toBe(true);
        expect(
            retiredPrimitiveImport().test('composes: x from "./AccountEmptyState.module.css";')
        ).toBe(true);
    });

    it('no-legacy-listing-media-section: renders and imports are both caught', () => {
        expect(LEGACY_MEDIA_USE.test(`<${'Media'}Section listingId={id} />`)).toBe(true);
        expect(LEGACY_MEDIA_USE.test("import { x } from './use-listing-media-upload';")).toBe(true);
    });

    it('no-legacy-listing-media-section: a fotos route without a vertical fails', () => {
        const route = `${SRC}/pages/[lang]/mi-cuenta/propiedades/[id]/editar/fotos.astro`;
        expect(
            violationsOf('no-legacy-listing-media-section', [
                { path: route, from: 'vertical=', to: 'kind=', all: true }
            ]).join('\n')
        ).toContain('PhotoSection must get a vertical');
    });

    it('no-legacy-mobile-menu-triggers: the replacement trigger must exist', () => {
        expect(
            violationsOf('no-legacy-mobile-menu-triggers', [
                {
                    path: `${SRC}/components/shared/navigation/MainMenu.client.tsx`,
                    from: 'data-main-menu-trigger',
                    to: 'data-x',
                    all: true
                }
            ]).join('\n')
        ).toContain('the one trigger');
    });

    it('superseded publish: detects a violation, not a comment mentioning one', () => {
        const violating = `const url = buildUrl({ locale, path: '${PUB}/nueva' });`;
        expect(stripPublishComments(violating)).toContain(`${PUB}/nueva`);
        const commented = `// moved off ${PUB}/nueva by HOS-1156\nconst x = 1;`;
        expect(stripPublishComments(commented)).not.toContain(`${PUB}/nueva`);
        expect(stripPublishComments(`<!-- ${PUB}/nueva --><a />`)).not.toContain(`${PUB}/nueva`);
    });

    it('superseded publish: an exemption for a deleted file fails', () => {
        expect(
            violationsOf('no-links-to-superseded-publish-urls', [
                { path: `${SRC}/lib/legacy-redirects.ts`, remove: true }
            ])
        ).toContain('lib/legacy-redirects.ts is exempted but does not exist');
    });

    it('removed-old-billing-urls: a removed page coming back fails, a comment line does not', () => {
        const dir = `${SRC}/pages/[lang]/planes/${'aliados'}`;
        expect(
            violationsOf('removed-old-billing-urls', [add(`${dir}/index.astro`, '---\n---')])
        ).toContain(`src/pages/[lang]/planes/${'aliados'}: must not exist`);
        expect(
            violationsOf('removed-old-billing-urls', [
                add(`${SRC}/lib/${PLANT}.ts`, ` * once linked /mi-cuenta/${'canjear'}/`)
            ])
        ).toEqual([]);
    });
});
