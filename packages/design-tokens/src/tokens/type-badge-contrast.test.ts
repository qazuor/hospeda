/**
 * @file type-badge-contrast.test.ts
 * @description HOS-2962 — the shared `.type-badge` (tinted pill) paints
 * `--brand-primary-link` text over `--brand-primary` at 12% alpha composited on
 * the card surface. That composited pair must clear WCAG AA (4.5:1 text) in
 * light and dark. The highlight badge (`.featured-badge`: `--primary-foreground`
 * on `--brand-accent-text` mixed toward `--core-foreground`) is checked on the same terms.
 *
 * The ratio pipeline mirrors `app-tokens-contrast.test.ts` (8-bit quantised).
 */
import { clampChroma, converter } from 'culori';
import { describe, expect, it } from 'vitest';
import type { Theme } from '../themes/types.js';
import { webDark } from '../themes/web-dark.js';
import { webLight } from '../themes/web-light.js';
import type { OKLCH } from './colors.js';

const AA_TEXT = 4.5;
/** Share of the brand token kept in the `color-mix()` of `.type-badge` text. */
const TYPE_TEXT_BRAND_SHARE = 0.75;
/** Share of `--brand-accent-text` kept in the `.featured-badge` fill. */
const HIGHLIGHT_FILL_BRAND_SHARE = 0.8;
const TINT_ALPHA = 0.12;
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
    ])('type badge text (brand-primary-link) over the 12%% tint on %s clears 4.5:1', (surface) => {
        const background = over(rgbOf(theme, 'brand-primary'), rgbOf(theme, surface), TINT_ALPHA);
        expect(
            ratioOf(
                mixOklab(theme, 'brand-primary-link', 'core-foreground', TYPE_TEXT_BRAND_SHARE),
                background
            )
        ).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('highlight badge text (primary-foreground) on its mixed accent fill clears 4.5:1', () => {
        expect(
            ratioOf(
                rgbOf(theme, 'primary-foreground'),
                mixOklab(theme, 'brand-accent-text', 'core-foreground', HIGHLIGHT_FILL_BRAND_SHARE)
            )
        ).toBeGreaterThanOrEqual(AA_TEXT);
    });
});
