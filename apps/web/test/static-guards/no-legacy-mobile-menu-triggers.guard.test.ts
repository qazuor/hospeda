/**
 * @file no-legacy-mobile-menu-triggers.guard.test.ts
 * @description HOS-2756 AC-8/AC-9: below the header breakpoints there is ONE
 * «Menú» trigger (`data-main-menu-trigger`). The avatar sheet trigger and both
 * hamburgers are gone, and nothing under `src` may bring them back.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOURCE_FILE = /\.(astro|tsx?|jsx?|css|mjs)$/;

/** The retired triggers, as attribute names and as the `data={{ ... }}` keys that render them. */
const LEGACY_TRIGGERS = [
    'data-mobile-toggle',
    'data-account-mobile-toggle',
    'data-account-sheet-trigger',
    "'mobile-toggle'",
    '"mobile-toggle"',
    "'account-mobile-toggle'",
    '"account-mobile-toggle"',
    'mobile-menu:toggle'
] as const;

function listSourceFiles({ dir }: { readonly dir: string }): readonly string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return listSourceFiles({ dir: path });
        return SOURCE_FILE.test(entry.name) ? [path] : [];
    });
}

describe('no legacy mobile menu triggers under apps/web/src (AC-8, AC-9)', () => {
    const files = listSourceFiles({ dir: SRC });

    it('scans a real corpus (non-vacuity)', () => {
        expect(files.length).toBeGreaterThan(500);
    });

    it.each(LEGACY_TRIGGERS)('has no %s', (needle) => {
        const offenders = files
            .filter((file) => readFileSync(file, 'utf8').includes(needle))
            .map((file) => relative(SRC, file));

        expect(offenders).toEqual([]);
    });

    it('the one trigger that replaced them exists', () => {
        const menu = readFileSync(
            join(SRC, 'components/shared/navigation/MainMenu.client.tsx'),
            'utf8'
        );
        expect(menu).toContain('data-main-menu-trigger');
    });
});
