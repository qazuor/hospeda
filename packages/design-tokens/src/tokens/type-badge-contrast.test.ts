/**
 * @file type-badge-contrast.test.ts
 * @description HOS-2962 — badge colours.
 *
 * The owner restored the pre-branch colours of the type badge (tinted and
 * solid) and of «Destacado» (`--brand-accent` + `--primary-foreground`), so
 * those are PINNED here, parsed from `apps/web/src/styles/components.css`.
 * Two badges are checked for WCAG AA (4.5:1 text) in light and dark, with the
 * token names and ratios read from the same CSS so a change cannot leave this
 * green:
 *   - «Verificado» (`.featured-badge--info`): the raw `--info` pair fails in the
 *     light theme, which is why its fill is mixed toward the foreground;
 *   - «Nuevo» in the listing header (`.listing-header-badge--new`).
 *
 * The ratio pipeline mirrors `app-tokens-contrast.test.ts` (8-bit quantised).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clampChroma, converter } from 'culori';
import { describe, expect, it } from 'vitest';
import type { Theme } from '../themes/types.js';
import { webDark } from '../themes/web-dark.js';
import { webLight } from '../themes/web-light.js';
import type { OKLCH } from './colors.js';

const AA_TEXT = 4.5;

const CSS = readFileSync(
    resolve(__dirname, '../../../../apps/web/src/styles/components.css'),
    'utf8'
);

/** Declarations of EVERY rule whose selector is exactly `selector`, concatenated. */
const ruleBody = (selector: string): string => {
    let out = '';
    let from = 0;
    for (;;) {
        const start = CSS.indexOf(`\n${selector} {`, from);
        if (start < 0) break;
        const end = CSS.indexOf('}', start);
        out += CSS.slice(start, end);
        from = end;
    }
    if (!out) throw new Error(`components.css has no rule for ${selector}`);
    return out;
};

/** A `property: var(--token)` declaration, as the token name. */
const varOf = (body: string, property: string): string => {
    const match = new RegExp(`\\n\\s*${property}:\\s*var\\(--([\\w-]+)\\)`).exec(body);
    if (!match?.[1]) throw new Error(`no \`${property}: var(--token)\` in ${body}`);
    return match[1];
};

interface Mix {
    readonly brand: string;
    readonly share: number;
    readonly other: string;
}

/** A `property: color-mix(in oklab, var(--a) N%, var(--b))` declaration. */
const mixOf = (body: string, property: string): Mix => {
    const match = new RegExp(
        `\\n\\s*${property}:\\s*color-mix\\(in oklab,\\s*var\\(--([\\w-]+)\\)\\s*(\\d+)%,\\s*var\\(--([\\w-]+)\\)\\)`
    ).exec(body);
    if (!match?.[1] || !match[2] || !match[3]) throw new Error(`no color-mix \`${property}\``);
    return { brand: match[1], share: Number(match[2]) / 100, other: match[3] };
};

const FEATURED = ruleBody('.featured-badge');
const INFO = ruleBody('.featured-badge.featured-badge--info');
const TYPE = ruleBody('.type-badge');
const TYPE_SOLID = ruleBody('.type-badge.type-badge--solid');
const NEW_BADGE = ruleBody('.listing-header-badges .listing-header-badge--new');

const infoFill = mixOf(INFO, 'background-color');
const infoText = varOf(INFO, 'color');
const newFill = mixOf(NEW_BADGE, 'background-color');
const newText = varOf(NEW_BADGE, 'color');

const toRgb = converter('rgb');
const toOklab = converter('oklab');

const THEMES: ReadonlyArray<readonly [string, Theme]> = [
    ['light', webLight],
    ['dark', { ...webLight, ...webDark }]
];

const rgbOf = (theme: Theme, token: string): readonly [number, number, number] => {
    const value = theme[token] as OKLCH;
    const mapped = clampChroma(
        { mode: 'oklch', l: value.l, c: value.c, h: value.h },
        'oklch',
        'rgb'
    );
    const rgb = toRgb(mapped);
    const q = (channel: number | undefined) =>
        Math.round(Math.max(0, Math.min(1, channel ?? 0)) * 255) / 255;
    return [q(rgb?.r), q(rgb?.g), q(rgb?.b)];
};

/** `color-mix(in oklab, a share%, b)` as the browser computes it, then 8-bit quantised. */
const mixOklab = (
    theme: Theme,
    a: string,
    b: string,
    share: number
): readonly [number, number, number] => {
    const [ra, rb] = [rgbOf(theme, a), rgbOf(theme, b)];
    const [la, lb] = [
        toOklab({ mode: 'rgb', r: ra[0], g: ra[1], b: ra[2] }),
        toOklab({ mode: 'rgb', r: rb[0], g: rb[1], b: rb[2] })
    ];
    const mixed = toRgb({
        mode: 'oklab',
        l: la.l * share + lb.l * (1 - share),
        a: la.a * share + lb.a * (1 - share),
        b: la.b * share + lb.b * (1 - share)
    });
    const q = (c: number | undefined) => Math.round(Math.max(0, Math.min(1, c ?? 0)) * 255) / 255;
    return [q(mixed.r), q(mixed.g), q(mixed.b)];
};

const luminance = ([r, g, b]: readonly [number, number, number]): number => {
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

const ratioOf = (
    a: readonly [number, number, number],
    b: readonly [number, number, number]
): number => {
    const [la, lb] = [luminance(a), luminance(b)];
    const [hi, lo] = la > lb ? [la, lb] : [lb, la];
    return (hi + 0.05) / (lo + 0.05);
};

describe('HOS-2962 restored colours (pre-branch values, pinned)', () => {
    it('«Destacado» is --primary-foreground on --brand-accent', () => {
        expect(varOf(FEATURED, 'background-color')).toBe('brand-accent');
        expect(varOf(FEATURED, 'color')).toBe('primary-foreground');
    });

    it('the tinted type badge is --brand-primary-link on the 12% tint, 25% border', () => {
        expect(varOf(TYPE, 'background-color')).toBe('brand-primary-a12');
        expect(varOf(TYPE, 'color')).toBe('brand-primary-link');
        expect(varOf(TYPE, 'border-color')).toBe('brand-primary-a25');
    });

    it('the solid (accommodation) type badge is --primary-foreground on --brand-primary-dark', () => {
        expect(varOf(TYPE_SOLID, 'background-color')).toBe('brand-primary-dark');
        expect(varOf(TYPE_SOLID, 'color')).toBe('primary-foreground');
    });
});

describe.each(THEMES)('HOS-2962 badge contrast — %s theme', (_name, theme) => {
    it('«Verificado» text on its mixed fill clears 4.5:1', () => {
        const fill = mixOklab(theme, infoFill.brand, infoFill.other, infoFill.share);
        expect(ratioOf(rgbOf(theme, infoText), fill)).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('«Nuevo» (listing header) text on its mixed fill clears 4.5:1', () => {
        const fill = mixOklab(theme, newFill.brand, newFill.other, newFill.share);
        expect(ratioOf(rgbOf(theme, newText), fill)).toBeGreaterThanOrEqual(AA_TEXT);
    });
});

describe('HOS-2962 «Verificado» needs its fix', () => {
    it('the raw --info fill fails AA in at least one theme (so the mix must stay)', () => {
        const worst = Math.min(
            ...THEMES.map(([, theme]) => ratioOf(rgbOf(theme, infoText), rgbOf(theme, 'info')))
        );
        expect(worst).toBeLessThan(AA_TEXT);
    });
});
