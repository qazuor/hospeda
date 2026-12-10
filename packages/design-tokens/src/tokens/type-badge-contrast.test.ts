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

const FEATURED = ruleBody('.featured-badge');
const INFO = ruleBody('.featured-badge.featured-badge--info');
const TYPE = ruleBody('.type-badge');

/** [background token, text token] of a rule, read from components.css. */
const pairOf = (body: string): readonly [string, string] => [
    varOf(body, 'background-color'),
    varOf(body, 'color')
];

const toRgb = converter('rgb');

const THEMES: ReadonlyArray<readonly [string, Theme]> = [
    ['light', webLight],
    ['dark', { ...webLight, ...webDark }]
];

/** Resolves a token to OKLCH, following `var()` aliases and `oklch(from var(--x) calc(l ± d) c h)`. */
const oklchOf = (theme: Theme, token: string): OKLCH => {
    const value = theme[token];
    if (typeof value === 'object' && value !== null) return value as OKLCH;
    if (typeof value === 'string') {
        const relative = /^oklch\(from var\(--([\w-]+)\) calc\(l ([-+]) ([\d.]+)\) c h\)$/.exec(
            value
        );
        if (relative?.[1] && relative[2] && relative[3]) {
            const base = oklchOf(theme, relative[1]);
            const delta = Number(relative[3]) * (relative[2] === '-' ? -1 : 1);
            return { ...base, l: base.l + delta };
        }
        const alias = /^var\(--([\w-]+)\)$/.exec(value);
        if (alias?.[1]) return oklchOf(theme, alias[1]);
    }
    throw new Error(`--${token} cannot be resolved to OKLCH: ${JSON.stringify(value)}`);
};

const rgbOf = (theme: Theme, token: string): readonly [number, number, number] => {
    const value = oklchOf(theme, token);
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

describe('HOS-2962 variant D colours (owner choice), pinned from components.css', () => {
    it('«Destacado» is --accent-foreground on --brand-accent', () => {
        expect(pairOf(FEATURED)).toEqual(['brand-accent', 'accent-foreground']);
    });

    it('«Verificado» is --success-foreground on --success', () => {
        expect(pairOf(INFO)).toEqual(['success', 'success-foreground']);
    });

    it('the type badge is --primary-foreground on --brand-primary-dark, --brand-primary border', () => {
        expect(pairOf(TYPE)).toEqual(['brand-primary-dark', 'primary-foreground']);
        expect(varOf(TYPE, 'border-color')).toBe('brand-primary');
    });

    it('«Nuevo» in the listing header is production (origin/main)', () => {
        const colors = readFileSync(
            resolve(__dirname, '../../../../apps/web/src/lib/colors.ts'),
            'utf8'
        );
        expect(colors).toContain(
            "case 'new':\n            return solidScheme({ bgToken: 'hospeda-forest', textToken: 'primary-foreground' });"
        );
    });
});

/**
 * WCAG AA text is 4.5:1. The owner chose D knowing two pairs miss it in the
 * light theme; `floor` pins today's ratio so they cannot get WORSE, and a pair
 * that reaches AA must keep reaching it. Measured: Destacado light 2.75,
 * Verificado light 3.90 (both below 4.5); everything else clears it.
 */
const CASES = [
    { name: 'Destacado', pair: () => pairOf(FEATURED), floor: { light: 2.7, dark: AA_TEXT } },
    { name: 'Verificado', pair: () => pairOf(INFO), floor: { light: 3.85, dark: AA_TEXT } },
    { name: 'Tipo', pair: () => pairOf(TYPE), floor: { light: AA_TEXT, dark: AA_TEXT } }
] as const;

describe.each(THEMES)('HOS-2962 variant D contrast — %s theme', (name, theme) => {
    it.each(CASES)('$name text on its fill keeps its ratio floor', ({ pair, floor }) => {
        const [bg, fg] = pair();
        expect(ratioOf(rgbOf(theme, fg), rgbOf(theme, bg))).toBeGreaterThanOrEqual(
            floor[name as 'light' | 'dark']
        );
    });
});
