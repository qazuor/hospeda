/**
 * @fileoverview `check:web-css` (HOS-2808 T-7.3): the real tree passes, every rule fails on one
 * overlaid defect, the directory scans fail when their directory is absent or emptied, and
 * the in-file cases of the deleted vitest originals still hold.
 */
import { describe, expect, it } from 'vitest';
import { run, WEB_CSS_RULES } from '../check-web-css.js';
import {
    bareImportOf,
    containerBlock,
    DIALOG_SELECTOR,
    MARGIN_AUTO,
    NONZERO_PADDING,
    ruleBody,
    stripCssComments,
    stripLazyCssComments
} from '../web-source-contracts/rules-css.js';
import {
    emptied,
    type OverlayEdit,
    overlay,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const SRC = 'apps/web/src';
const UI = `${SRC}/components/shared/ui`;
const ACCOUNT_UI = `${SRC}/components/account/ui`;
const PLANT = 'zz-planted-fixture';

/** The violations of one rule over an overlay. */
function violationsOf(id: string, edits: readonly OverlayEdit[]): readonly string[] {
    const rule = WEB_CSS_RULES.find((candidate) => candidate.id === id);
    if (rule === undefined) throw new Error(`no rule ${id}`);
    return (
        run({ rules: [rule], overrides: overlay(edits), cache: SHARED_CACHE }).results[0]
            ?.violations ?? []
    );
}

const sub = (path: string, from: string, to: string, all = false): OverlayEdit => ({
    path,
    from,
    to,
    all
});

/** rule id → the edits that must make it fail. */
const MUTATIONS: Readonly<Record<string, readonly OverlayEdit[]>> = {
    'web-imports-web-tokens': [
        sub(`${SRC}/styles/global.css`, 'design-tokens/tokens.web.css', 'design-tokens/tokens.css')
    ],
    'stat-grid-even-columns': [
        sub(
            `${ACCOUNT_UI}/StatCard.module.css`,
            'repeat(2, minmax(0, 1fr))',
            'repeat(auto-fit, 1fr)'
        )
    ],
    'textlink-css-order': [
        sub(`${ACCOUNT_UI}/TextLink.module.css`, '.root {', '.root {\n    font: inherit;')
    ],
    'dialog-centering-margin': [
        { path: `${SRC}/components/${PLANT}.module.css`, add: '.dialog {\n    margin: 0;\n}\n' }
    ],
    'dialog-panel-padding': [
        { path: `${UI}/Dialog.client.tsx`, from: 'styles.panel', to: 'styles.panelX' }
    ],
    'lazy-vendor-css': [
        { path: `${SRC}/lib/${PLANT}.ts`, add: "import 'react-day-picker/style.css';" }
    ]
};

describe('check:web-css over the real tree', () => {
    it('passes', () => {
        const { exitCode, results, output } = run({ cache: SHARED_CACHE });
        expect(results.filter((result) => result.violations.length > 0)).toEqual([]);
        expect(exitCode).toBe(0);
        expect(output).toContain(`OK: ${WEB_CSS_RULES.length} rule(s) passed.`);
    });

    it('carries unique ids, each origin an apps/web test path', () => {
        const ids = WEB_CSS_RULES.map((rule) => rule.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { origin } of WEB_CSS_RULES) expect(origin).toMatch(/^apps\/web\/test\//);
    });
});

describe('one failing fixture per rule', () => {
    it('covers every rule', () => {
        expect(Object.keys(MUTATIONS).sort()).toEqual(WEB_CSS_RULES.map((rule) => rule.id).sort());
    });

    it.each(Object.entries(MUTATIONS))('%s fails on its defect', (id, edits) => {
        const violations = violationsOf(id, edits);
        expect(violations.length).toBeGreaterThan(0);
        expect(violations.join('\n')).not.toMatch(/^the rule threw/m);
    });
});

describe.each([
    ['dialog-centering-margin', SRC],
    ['lazy-vendor-css', SRC]
])('%s over %s', (id, dir) => {
    it('fails when the directory is absent', () => {
        expect(violationsOf(id, [{ path: dir, remove: true }]).length).toBeGreaterThan(0);
    });

    it('fails when the directory is emptied', () => {
        expect(violationsOf(id, emptied(dir)).length).toBeGreaterThan(0);
    });
});

describe('ported cases and branches', () => {
    it('web-imports-web-tokens: a global.css with no token import fails the guard of the guard', () => {
        expect(
            violationsOf('web-imports-web-tokens', [
                sub(
                    `${SRC}/styles/global.css`,
                    '@import "@repo/design-tokens/',
                    '@import "@repo/other/',
                    true
                )
            ]).join('\n')
        ).toContain('imports no design tokens at all');
    });

    it('stat-grid-even-columns: reads a container block and rejects an upper bound', () => {
        expect(containerBlock('@container (a) { .x { y: 1; } } .z {}', '(a)')).toBe(
            ' .x { y: 1; } '
        );
        expect(containerBlock('.x {}', '(a)')).toBeNull();
        expect(
            violationsOf('stat-grid-even-columns', [
                sub(
                    `${ACCOUNT_UI}/StatCard.module.css`,
                    '(width >= 30rem)',
                    '(width < 40rem)',
                    true
                )
            ]).length
        ).toBeGreaterThan(0);
    });

    it('textlink-css-order: ruleBody reads the first block of a selector', () => {
        expect(ruleBody('.root { font: inherit; }', '.root')).toContain('font: inherit');
        expect(ruleBody('.x {}', '.root')).toBe('');
    });

    it('dialog-centering-margin: a commented-out margin does not satisfy it', () => {
        expect(DIALOG_SELECTOR.test('.dialog[open] {')).toBe(true);
        expect(MARGIN_AUTO.test('margin-inline: 0 auto;')).toBe(true);
        expect(MARGIN_AUTO.test(stripCssComments('/* margin: auto; */ margin: 0;'))).toBe(false);
    });

    it('dialog-panel-padding: a zero padding, a dropped slot and a lost variant each fail', () => {
        const css = `${UI}/Dialog.module.css`;
        expect(
            violationsOf('dialog-panel-padding', [
                sub(css, '    padding: var(--space-5, 20px);\n}', '    gap: 0;\n}')
            ]).join('\n')
        ).toContain('no longer declares a non-zero padding fallback');
        // Kept from the original, and recorded as a blind spot in the phase-7 doc: the
        // NONZERO_PADDING lookahead backtracks over the space, so `padding: 0` passes it.
        expect(NONZERO_PADDING.test('padding: 0;')).toBe(true);
        expect(
            violationsOf('dialog-panel-padding', [sub(css, '.panel:has(.bodyBare),\n', '')]).join(
                '\n'
            )
        ).toContain('slot .bodyBare is not listed');
        expect(
            violationsOf('dialog-panel-padding', [
                sub(css, 'data-variant="transparent"', 'data-variant="glass"', true)
            ]).join('\n')
        ).toContain('the transparent panel rule is gone');
    });

    it('lazy-vendor-css: bare imports are caught, prose and ?url are not', () => {
        const bare = bareImportOf('glightbox/dist/css/glightbox.min.css');
        expect(bare.test("import 'glightbox/dist/css/glightbox.min.css';")).toBe(true);
        expect(bare.test('@import "glightbox/dist/css/glightbox.min.css";')).toBe(true);
        expect(bare.test("import href from 'glightbox/dist/css/glightbox.min.css?url';")).toBe(
            false
        );
        expect(
            bare.test(
                stripLazyCssComments(" * never import 'glightbox/dist/css/glightbox.min.css'")
            )
        ).toBe(false);
        expect(
            violationsOf('lazy-vendor-css', [
                {
                    path: `${SRC}/lib/${PLANT}.ts`,
                    add: "import href from 'react-day-picker/style.css?url';"
                }
            ]).join('\n')
        ).toContain('a ?url import with no ensureStylesheet call');
    });
});
