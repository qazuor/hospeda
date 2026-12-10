/**
 * @file type-badge-contrast.test.ts
 * @description HOS-2962 — the shared `.type-badge` (tinted pill) paints
 * mixed brand-link text over the brand tint composited on the card and header
 * surfaces. Token names and ratios are parsed from `apps/web/src/styles/components.css`,
 * so a CSS change cannot leave this green. That composited pair must clear WCAG AA (4.5:1 text) in
 * light and dark. The highlight badge (`.featured-badge`: `--primary-foreground`
 * on `--brand-accent-text` mixed toward `--core-foreground`) is checked on the same terms.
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

/** Declarations of the first rule whose selector is exactly `selector`. */
const ruleBody = (selector: string): string => {
    const start = CSS.indexOf(`\n${selector} {`);
    if (start < 0) throw new Error(`components.css has no rule for ${selector}`);
    return CSS.slice(start, CSS.indexOf('}', start));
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

const TYPE = ruleBody('.type-badge');
const HIGHLIGHT = ruleBody('.featured-badge');
const INFO = ruleBody('.featured-badge.featured-badge--info');

/** `--brand-primary-a12` means 12% alpha of `--brand-primary`. */
const tint = (() => {
    const token = varOf(TYPE, 'background-color');
    const alpha = /^(.+)-a(\d+)$/.exec(token);
    if (!alpha?.[1] || !alpha[2]) throw new Error(`${token} is not an alpha token`);
    return { base: alpha[1], alpha: Number(alpha[2]) / 100 };
})();
const typeText = mixOf(TYPE, 'color');
const highlightFill = mixOf(HIGHLIGHT, 'background-color');
const highlightText = varOf(HIGHLIGHT, 'color');
const infoFill = mixOf(INFO, 'background-color');
const infoText = varOf(INFO, 'color');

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

const over = (
    top: readonly [number, number, number],
    base: readonly [number, number, number],
    alpha: number
): readonly [number, number, number] => [
    top[0] * alpha + base[0] * (1 - alpha),
    top[1] * alpha + base[1] * (1 - alpha),
    top[2] * alpha + base[2] * (1 - alpha)
];

describe.each(THEMES)('HOS-2962 badge contrast — %s theme', (_name, theme) => {
    it.each([
        'core-card',
        'surface-header'
    ])('type badge text over the tint on %s clears 4.5:1 (values read from components.css)', (surface) => {
        const background = over(rgbOf(theme, tint.base), rgbOf(theme, surface), tint.alpha);
        const text = mixOklab(theme, typeText.brand, typeText.other, typeText.share);
        expect(ratioOf(text, background)).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('highlight badge text on its mixed fill clears 4.5:1', () => {
        const fill = mixOklab(theme, highlightFill.brand, highlightFill.other, highlightFill.share);
        expect(ratioOf(rgbOf(theme, highlightText), fill)).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('info (Verificado) highlight text on its fill clears 4.5:1', () => {
        const fill = mixOklab(theme, infoFill.brand, infoFill.other, infoFill.share);
        expect(ratioOf(rgbOf(theme, infoText), fill)).toBeGreaterThanOrEqual(AA_TEXT);
    });
});
