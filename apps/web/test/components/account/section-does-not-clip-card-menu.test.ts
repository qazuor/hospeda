/**
 * @file section-does-not-clip-card-menu.test.ts
 * @description Static guard: the kit `Section` that wraps the owner listing
 * cards must not clip its overflow, or the card «more actions» menu is cut at
 * the section's bottom edge. The gradient bar rounds its own corners instead.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../../src/components/account');
const read = (path: string): string =>
    readFileSync(resolve(SRC, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Declarations of the first rule whose selector is exactly `selector`. */
function declsOf(css: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return css.match(new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

const CLIPPING = /overflow(?:-[xy])?\s*:\s*(?:hidden|auto|scroll)/;

describe('Section hosting the owner listing cards', () => {
    const css = read('ui/Section.module.css');

    it('does not clip overflow on the root', () => {
        expect(declsOf(css, '.root')).not.toMatch(CLIPPING);
    });

    it('rounds the gradient bar itself, since the root no longer clips it', () => {
        const bar = declsOf(css, '.root::before');
        expect(bar).toMatch(/border-start-start-radius/);
        expect(bar).toMatch(/border-start-end-radius/);
    });

    it('is not rendered flush by the owner listings, which would re-introduce the clip', () => {
        const source = readFileSync(resolve(SRC, 'OwnerListingsByState.astro'), 'utf8');
        expect(source).not.toMatch(/<Section[^>]*\bflush\b/);
    });
});
