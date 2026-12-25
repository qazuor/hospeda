/**
 * @file listing-badge-i18n.test.ts
 * @description HOS-3095: every translation key the badge page uses exists, with
 * real text, in the three locales. The keys are read out of the source files
 * themselves, so a key added to the UI without its translations fails here.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(__dirname, '../../..');
const localesRoot = resolve(webRoot, '../../packages/i18n/src/locales');
const LOCALES = ['es', 'en', 'pt'] as const;

/** The files whose `t()` keys make up the badge surface. */
const SOURCES = [
    'src/components/shared/badge/ListingBadgePanel.client.tsx',
    'src/components/shared/badge/ListingBadgeContent.astro',
    'src/pages/[lang]/mi-cuenta/propiedades/[id]/badge.astro',
    'src/pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/badge.astro',
    'src/lib/editor/listing-hub-model.ts'
] as const;

/** Keys referenced by the badge sources, namespaced as `file:path`. */
const usedKeys = [
    ...new Set(
        SOURCES.flatMap((file) =>
            [
                ...readFileSync(resolve(webRoot, file), 'utf8').matchAll(
                    /'((?:listing\.owner\.badgePage|account\.hub\.tool\.badge)[\w.]*)'/g
                )
            ].map((match) => match[1] ?? '')
        )
    )
].sort();

/** Reads a dotted key (`listing.owner.x`) from the locale's JSON namespace file. */
function lookup(locale: string, key: string): unknown {
    const [namespace, ...path] = key.split('.');
    const json: unknown = JSON.parse(
        readFileSync(resolve(localesRoot, locale, `${namespace}.json`), 'utf8')
    );
    return path.reduce<unknown>(
        (node, segment) =>
            node !== null && typeof node === 'object'
                ? (node as Record<string, unknown>)[segment]
                : undefined,
        json
    );
}

describe('badge translations', () => {
    it('found the keys the badge surface uses', () => {
        expect(usedKeys).toContain('account.hub.tool.badge');
        expect(usedKeys).toContain('listing.owner.badgePage.copy');
        expect(usedKeys.length).toBeGreaterThan(20);
    });

    it.each(LOCALES)('%s has every key, as non-empty text', (locale) => {
        const missing = usedKeys.filter((key) => {
            const value = lookup(locale, key);
            return typeof value !== 'string' || value.trim() === '';
        });
        expect(missing).toEqual([]);
    });

    it.each(
        LOCALES
    )('%s names the download button in the Wix and other-builder steps (HOS-3190)', (locale) => {
        // Arrange
        const button = String(lookup(locale, 'listing.owner.badgePage.download'));
        // Assert
        expect(button.trim()).not.toBe('');
        for (const key of ['wixBody', 'htmlBody']) {
            expect(String(lookup(locale, `listing.owner.badgePage.howTo.${key}`))).toContain(
                `«${button}»`
            );
        }
    });

    it.each(LOCALES)('%s keeps the badge copy free of «pueblo»', (locale) => {
        const text = usedKeys.map((key) => String(lookup(locale, key))).join('\n');
        expect(text).not.toMatch(/pueblo/i);
    });
});
