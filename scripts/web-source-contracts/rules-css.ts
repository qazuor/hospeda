/**
 * @file rules-css.ts
 * @description The rules of `check:web-css` (HOS-2808 T-7.3): apps/web vanilla-CSS contracts.
 * Each rule keeps its original header (shortened where it only repeated the history).
 */

import { relativeTo } from '../package-scanners/core.js';
import type { WebContractRule } from './runner.js';

const WEB_SRC = 'apps/web/src';

/** Strips `/* … *\/` comments so commented-out CSS cannot satisfy a check. */
export function stripCssComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

// ---------------------------------------------------------------------------------------
// web-imports-web-tokens
// ---------------------------------------------------------------------------------------

/**
 * `apps/web` imports the web-only token artifact (HOS-369 W3-5), from
 * `apps/web/test/static-guards/web-imports-web-tokens.test.ts`. `@repo/design-tokens` emits
 * `tokens.css` (everything, including the two `[data-app="admin"]` blocks) and
 * `tokens.web.css` (the same minus those blocks, 6,544 B of 71,550). This app never sets
 * `data-app="admin"`, so those rules match nothing here and were measured shipping
 * render-blocking on every public page. Switching back is silent. The `apps/admin` side is
 * deliberately NOT asserted here (`packages/design-tokens/src/generators/generate-css.test.ts`).
 */
const webTokensRule: WebContractRule = {
    id: 'web-imports-web-tokens',
    origin: 'apps/web/test/static-guards/web-imports-web-tokens.test.ts',
    check: ({ tree }) => {
        const file = `${WEB_SRC}/styles/global.css`;
        const source = tree.read(file);
        const out: string[] = [];
        // Guards the guard: a global.css importing no tokens at all would pass the rest.
        if (!/@import\s+["']@repo\/design-tokens\//.test(source)) {
            out.push(`${file}: imports no design tokens at all`);
        }
        if (!source.includes('@import "@repo/design-tokens/tokens.web.css"')) {
            out.push(`${file}: must import the web-only tokens.web.css`);
        }
        if (/@import\s+["']@repo\/design-tokens\/tokens\.css["']/.test(source)) {
            out.push(
                `${file}: imports the full tokens.css, whose two [data-app="admin"] blocks can never match here`
            );
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// stat-grid-even-columns
// ---------------------------------------------------------------------------------------

/**
 * Body of the first `@container <query> { … }` block, rules included, or `null` when absent.
 *
 * @throws {Error} When the block's braces do not balance
 */
export function containerBlock(css: string, query: string): string | null {
    const start = css.indexOf(`@container ${query}`);
    if (start === -1) return null;
    const open = css.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
        if (css[i] === '{') depth++;
        if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
    }
    throw new Error('unbalanced block');
}

/**
 * HOS-2674, from `apps/web/test/static-guards/stat-grid-even-columns.test.ts`: four owner
 * dashboard cards must sit as an even 2x2 at every container width, never as one cramped
 * row, and an odd last card must span the row instead of leaving a hole.
 */
const statGridRule: WebContractRule = {
    id: 'stat-grid-even-columns',
    origin: 'apps/web/test/static-guards/stat-grid-even-columns.test.ts',
    check: ({ tree }) => {
        const file = `${WEB_SRC}/components/account/ui/StatCard.module.css`;
        const css = tree.read(file);
        const out: string[] = [];
        const block = containerBlock(css, '(width >= 30rem)');
        if (block === null) out.push(`${file}: missing @container (width >= 30rem)`);
        else if (!block.includes('grid-template-columns: repeat(2, minmax(0, 1fr))')) {
            out.push(`${file}: two equal columns from 30rem are missing`);
        }
        if (/auto-fit/.test(css)) out.push(`${file}: must not use auto-fit columns`);
        if (/72rem/.test(css)) out.push(`${file}: must not use a 72rem breakpoint`);
        if (/@container \(width >= 48rem\)/.test(css))
            out.push(`${file}: must not switch at 48rem`);
        if (/width <\s*\d/.test(css))
            out.push(`${file}: the odd-card span must have no upper bound`);
        if (
            !/@container \(width >= 30rem\) \{\s*\.grid > :last-child:nth-child\(odd\) \{\s*grid-column: 1 \/ -1;/.test(
                css
            )
        ) {
            out.push(`${file}: an odd last card must span the two-column row`);
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// textlink-css-order
// ---------------------------------------------------------------------------------------

/** The body of the first `<selector> {` block of a stylesheet, or `''`. */
export function ruleBody(css: string, selector: string): string {
    const start = css.indexOf(`${selector} {`);
    if (start === -1) return '';
    return css.slice(start, css.indexOf('}', start));
}

/**
 * Regression guard for the HOS-2611 visual drift, from
 * `apps/web/test/components/account/ui/TextLink.css-order.guard.test.ts`. StatCard (`.link`)
 * and Switch (`.lockedLink`) give TextLink their own `font` through `className`. When
 * TextLink's base rule set `font: inherit` at the same specificity, the winner depended on
 * which CSS chunk the bundler emitted last: every StatCard changed font and ~280 kit visual
 * baselines shifted. The base `font` must stay at zero specificity.
 */
const textLinkRule: WebContractRule = {
    id: 'textlink-css-order',
    origin: 'apps/web/test/components/account/ui/TextLink.css-order.guard.test.ts',
    check: ({ tree }) => {
        const ui = `${WEB_SRC}/components/account/ui`;
        const textLink = tree.read(`${ui}/TextLink.module.css`);
        const out: string[] = [];
        if (/\bfont\s*:/.test(ruleBody(textLink, '.root'))) {
            out.push('TextLink.module.css: `font` must stay out of the `.root` rule');
        }
        if (!/font:\s*inherit/.test(ruleBody(textLink, ':where(.root)'))) {
            out.push('TextLink.module.css: the inherited font must be declared in :where(.root)');
        }
        for (const [file, selector] of [
            ['StatCard.module.css', '.link'],
            ['Switch.module.css', '.lockedLink']
        ] as const) {
            if (!/\bfont\s*:/.test(ruleBody(tree.read(`${ui}/${file}`), selector))) {
                out.push(`${file}: ${selector} must still override the font`);
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// dialog-centering-margin
// ---------------------------------------------------------------------------------------

/**
 * HOS-376, from `apps/web/test/static-guards/dialog-centering-margin.test.ts`: every CSS Module
 * that styles a native `<dialog>` must restore `margin: auto`. A native `<dialog>` centres via
 * the UA's `inset: 0` + `margin: auto`; this app's global reset zeroes margins, so a `.dialog`
 * rule that does not restore `auto` pins the modal to the top-left corner. THREE modules
 * carried the fix with a comment naming the failure, and the two dialogs HOS-376 added still
 * shipped without it.
 *
 * What it proves, narrowly: a module containing a `.dialog` rule ALSO contains a
 * `margin`/`margin-*` declaration resolving to `auto`, outside comments. Presence, not
 * centring: it does not resolve the cascade (a later `margin: 0` still wins and this stays
 * green). Comments are stripped before the search; over-stripping can only fail it.
 *
 * Not seen: a `<dialog>` styled from an Astro scoped `<style>` or `global.css`, a dialog
 * centred by other means (it would fail despite being correct — accepted), dialogs outside
 * `apps/web/src`.
 */
export const MIN_DIALOG_MODULES = 4;
export const DIALOG_SELECTOR = /^\s*\.dialog\b[^{]*\{/m;
export const MARGIN_AUTO = /\bmargin(?:-[a-z-]+)?\s*:[^;}]*\bauto\b/;

const dialogCenteringRule: WebContractRule = {
    id: 'dialog-centering-margin',
    origin: 'apps/web/test/static-guards/dialog-centering-margin.test.ts',
    check: ({ tree }) => {
        const modules = tree
            .walk({ dir: WEB_SRC })
            .filter((file) => file.endsWith('.module.css'))
            .filter((file) => DIALOG_SELECTOR.test(tree.read(file)));
        const out: string[] = [];
        if (modules.length < MIN_DIALOG_MODULES) {
            out.push(
                `found ${modules.length} module(s) styling a .dialog, expected >= ${MIN_DIALOG_MODULES}`
            );
        }
        for (const file of modules) {
            if (!MARGIN_AUTO.test(stripCssComments(tree.read(file)))) {
                out.push(
                    `${relativeTo({ base: WEB_SRC, path: file })}: styles a .dialog but never declares a margin resolving to auto`
                );
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// dialog-panel-padding
// ---------------------------------------------------------------------------------------

/**
 * HOS-1235, from `apps/web/test/static-guards/dialog-panel-padding.test.ts`: the shared `Dialog`
 * panel keeps its fallback padding, and every structural slot stays listed in the rule that
 * opts out of it. Two halves that only work together: (1) `.panel` declares a non-zero
 * `padding`, so bare children never render flush against the edge; (2) a `:has()` rule zeroes
 * it when a structural slot is present (the slots pad themselves and their separators span
 * the panel). With every consumer on the slots, nothing exercises the fallback, so it must be
 * defended here.
 *
 * What the predicates prove: `.panel`'s rule has a non-zero `padding`; a `:has()` rule sets
 * `padding: 0`; the `styles.*` bindings of the component are EXACTLY the frozen set below (a
 * frozen inventory, since a slot cannot be told from a child by parsing JSX). The
 * `transparent` variant re-zeroes padding and must stay BELOW the `:has()` rule (same
 * specificity, source order decides).
 *
 * What it does not do: resolve the cascade, or verify the rendered gap.
 */
export const SLOT_CLASSES = ['header', 'body', 'bodyBare', 'footer'] as const;
export const NON_SLOT_CLASSES = [
    'overlay',
    'panel',
    'title',
    'closeButton',
    'closeButtonFloating',
    'sheetHandle'
];
const PANEL_RULE = /^\.panel\s*\{([^}]*)\}/m;
export const NONZERO_PADDING = /\bpadding\s*:\s*(?!0\s*[;}])[^;}]+/;
export const HAS_OPTOUT_RULE = /((?:\.panel:has\([^)]*\)[\s,]*)+)\{([^}]*)\}/m;

const dialogPanelRule: WebContractRule = {
    id: 'dialog-panel-padding',
    origin: 'apps/web/test/static-guards/dialog-panel-padding.test.ts',
    check: ({ tree }) => {
        const ui = `${WEB_SRC}/components/shared/ui`;
        const css = stripCssComments(tree.read(`${ui}/Dialog.module.css`));
        const tsx = tree.read(`${ui}/Dialog.client.tsx`);
        const out: string[] = [];
        const panel = PANEL_RULE.exec(css);
        if (panel === null) out.push('Dialog.module.css: no top-level `.panel { … }` rule');
        else if (!NONZERO_PADDING.test(panel[1] ?? '')) {
            out.push('Dialog.module.css: .panel no longer declares a non-zero padding fallback');
        }
        const optOut = HAS_OPTOUT_RULE.exec(css);
        if (optOut === null) out.push('Dialog.module.css: no `.panel:has(…) { … }` opt-out rule');
        else if (!/\bpadding\s*:\s*0\s*[;}]/.test(optOut[2] ?? '')) {
            out.push('Dialog.module.css: the .panel:has(…) rule no longer sets padding: 0');
        }
        const listed = [...(optOut?.[1] ?? '').matchAll(/:has\(([^)]*)\)/g)]
            .map((m) => m[1])
            .join(',');
        for (const slot of SLOT_CLASSES) {
            if (!new RegExp(`\\.${slot}(?![\\w-])`).test(listed)) {
                out.push(`Dialog.module.css: slot .${slot} is not listed in the :has() opt-out`);
            }
        }
        const hasIndex = css.search(HAS_OPTOUT_RULE);
        const transparent = /\.panel\[data-variant="transparent"\]\s*\{([^}]*)\}/.exec(css);
        if (transparent === null) out.push('Dialog.module.css: the transparent panel rule is gone');
        else {
            if (!/\bpadding\s*:\s*0\s*[;}]/.test(transparent[1] ?? '')) {
                out.push('Dialog.module.css: the transparent variant no longer zeroes padding');
            }
            if (!(transparent.index > hasIndex)) {
                out.push('Dialog.module.css: the transparent rule must come AFTER the :has() rule');
            }
        }
        const mobile = css.split('@media (max-width: 767px)')[1] ?? '';
        const sheet = /\.panel\[data-variant="sheet"\]\s*\{([^}]*)\}/.exec(mobile)?.[1] ?? '';
        const slotted = /\.panel\[data-variant="sheet"\]:has\(([^)]*)\)\s*\{([^}]*)\}/.exec(mobile);
        if (
            !sheet.includes(
                'padding-bottom: calc(var(--space-5, 20px) + env(safe-area-inset-bottom, 0px));'
            )
        ) {
            out.push('Dialog.module.css: bare mobile sheets must add the safe-area inset');
        }
        if (!(slotted?.[2] ?? '').includes('padding-bottom: env(safe-area-inset-bottom, 0px);')) {
            out.push('Dialog.module.css: slotted mobile sheets must use only the safe-area inset');
        }
        const sheetSlots = (slotted?.[1] ?? '')
            .split(',')
            .map((selector) => selector.trim())
            .sort();
        const expectedSlots = SLOT_CLASSES.map((slot) => `.${slot}`).sort();
        if (sheetSlots.join(',') !== expectedSlots.join(',')) {
            out.push(
                `Dialog.module.css: the slotted sheet :has() lists [${sheetSlots.join(', ')}]`
            );
        }
        const referenced = [
            ...new Set([...tsx.matchAll(/\bstyles\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))
        ].sort();
        const expected = [...SLOT_CLASSES, ...NON_SLOT_CLASSES].sort();
        if (referenced.join(',') !== expected.join(',')) {
            out.push(
                `Dialog.client.tsx: styles.* set changed to [${referenced.join(', ')}]; classify it as a slot or a non-slot`
            );
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// lazy-vendor-css
// ---------------------------------------------------------------------------------------

/**
 * HOS-369 W3-5, from `apps/web/test/static-guards/lazy-vendor-css.test.ts`: vendor stylesheets
 * for click-only UI must be imported with Vite's `?url` suffix, never as a style dependency.
 * **Astro hoists the CSS of every module in a page's module graph into that page's `<head>`,
 * static or dynamic import alike** (GLightbox: 11,089 B; react-day-picker: 8,845 B, both on
 * the home). Moving the import into its own module does NOT fix it (Vite merges it back).
 * `?url` breaks the chain; `lib/ensure-stylesheet.ts` injects the `<link>` when the feature
 * loads.
 *
 * Narrow on purpose: it pins two vendor stylesheets. The general rule is not statically
 * decidable. Adding a third click-only vendor stylesheet means adding it here.
 *
 * Comments are stripped (blocks, and whole lines starting `//` or `*`) because every file
 * that fixes this bug quotes the forbidden import in prose; trailing `//` mid-line is kept.
 */
export const LAZY_VENDOR_CSS = [
    'glightbox/dist/css/glightbox.min.css',
    'react-day-picker/style.css'
] as const;

/** Blocks and whole comment lines removed. */
export function stripLazyCssComments(source: string): string {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .filter((line) => {
            const t = line.trimStart();
            return !t.startsWith('//') && !t.startsWith('*');
        })
        .join('\n');
}

/** The bare (hoisted) import of a specifier. */
export function bareImportOf(specifier: string): RegExp {
    const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(@import\\s+|\\bfrom\\s*|\\bimport\\s*\\(?\\s*)["']${escaped}["']`);
}

const lazyVendorCssRule: WebContractRule = {
    id: 'lazy-vendor-css',
    origin: 'apps/web/test/static-guards/lazy-vendor-css.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: WEB_SRC, skipDir: (name) => name === 'dist' })
            .filter((file) => /\.(astro|css|ts|tsx)$/.test(file))
            .map((file) => {
                const source = tree.read(file);
                return {
                    rel: relativeTo({ base: WEB_SRC, path: file }),
                    source,
                    code: stripLazyCssComments(source)
                };
            });
        const out: string[] = [];
        if (files.length <= 100) out.push(`scanned ${files.length} file(s), expected > 100`);
        for (const specifier of LAZY_VENDOR_CSS) {
            if (!files.some((f) => f.source.includes(specifier))) {
                out.push(`nothing imports ${specifier} any more — drop it from LAZY_VENDOR_CSS`);
            }
            const bare = bareImportOf(specifier);
            for (const f of files) {
                if (bare.test(f.code))
                    out.push(`${f.rel}: imports ${specifier} as a style dependency; use ?url`);
            }
            if (!files.some((f) => f.code.includes(`${specifier}?url`))) {
                out.push(`no module imports ${specifier}?url`);
            }
        }
        for (const f of files) {
            if (
                LAZY_VENDOR_CSS.some((s) => f.code.includes(`${s}?url`)) &&
                !f.code.includes('ensureStylesheet')
            ) {
                out.push(`${f.rel}: a ?url import with no ensureStylesheet call`);
            }
        }
        return out;
    }
};

/** Every CSS rule. */
export const CSS_RULES: readonly WebContractRule[] = [
    webTokensRule,
    statGridRule,
    textLinkRule,
    dialogCenteringRule,
    dialogPanelRule,
    lazyVendorCssRule
];
