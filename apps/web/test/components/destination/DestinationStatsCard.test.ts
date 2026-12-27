/**
 * @file DestinationStatsCard.test.ts
 * @description Source-based assertions for DestinationStatsCard.astro.
 * Astro components cannot be DOM-rendered in Vitest; we assert on source content.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../../src/components/destination/DestinationStatsCard.astro'),
    'utf8'
);

describe('DestinationStatsCard.astro', () => {
    describe('imports', () => {
        it('should import icon components from @repo/icons', () => {
            expect(src).toContain("from '@repo/icons'");
            expect(src).toContain('BedroomsIcon');
            expect(src).toContain('CalendarIcon');
            expect(src).toContain('LocationIcon');
            expect(src).toContain('StarIcon');
            expect(src).toContain('ChatIcon');
        });

        it('should import createTranslations from @/lib/i18n', () => {
            expect(src).toContain("from '@/lib/i18n'");
            expect(src).toContain('createTranslations');
        });

        it('should import SupportedLocale type', () => {
            expect(src).toContain('SupportedLocale');
        });
    });

    describe('props', () => {
        it('should declare stats with all required readonly fields', () => {
            expect(src).toContain('readonly accommodationsCount: number');
            expect(src).toContain('readonly reviewsCount: number');
            expect(src).toContain('readonly averageRating: number');
            expect(src).toContain('readonly attractionsCount: number');
            expect(src).toContain('readonly eventsCount: number');
        });

        it('should declare locale as readonly SupportedLocale', () => {
            expect(src).toContain('readonly locale: SupportedLocale');
        });
    });

    describe('rendering', () => {
        it('should always render the core count rows (accommodations, events, attractions)', () => {
            // The card stays visible even when counts are zero so the sidebar
            // is never silently empty. Rating + reviews stay conditional.
            expect(src).toContain("'destinations.detail.stats.accommodations'");
            expect(src).toContain("'destinations.detail.stats.events'");
            expect(src).toContain("'destinations.detail.stats.attractions'");
        });

        it('should omit rating row when averageRating is 0', () => {
            expect(src).toContain('stats.averageRating > 0');
        });

        it('should omit reviews row when reviewsCount is 0', () => {
            expect(src).toContain('stats.reviewsCount > 0');
        });

        it('should format averageRating with one decimal', () => {
            expect(src).toContain('formatRating({ value: stats.averageRating, locale })');
        });
    });

    describe('i18n', () => {
        it('should call createTranslations(locale)', () => {
            expect(src).toContain('createTranslations(locale)');
        });

        it('should use t() for card title with fallback', () => {
            expect(src).toContain("t('destinations.detail.stats.title'");
            expect(src).toContain('En este destino');
        });

        it('should pluralize the countable stat labels and use t() for rating', () => {
            // accommodations/events/attractions/reviews carry a real count and are
            // pluralized ("1 alojamiento" vs "3 alojamientos" — HOS plural audit);
            // rating has no count and stays a plain t() lookup.
            expect(src).toContain("tPlural('destinations.detail.stats.accommodations'");
            expect(src).toContain("tPlural('destinations.detail.stats.events'");
            expect(src).toContain("tPlural('destinations.detail.stats.attractions'");
            expect(src).toContain("tPlural('destinations.detail.stats.reviews'");
            expect(src).toContain("t('destinations.detail.stats.rating'");
        });

        it('should use the plural `destinations` namespace, not the non-existent singular `destination` (BETA-188)', () => {
            // The i18n namespace backed by destination.json is registered as
            // `destinations` (plural). Using `destination.` (singular) resolves to
            // nothing, so every locale silently falls back to the Spanish default —
            // which is exactly why /en/ and /pt/ rendered these labels in Spanish.
            expect(src).not.toMatch(/t\('destination\.detail\.stats\./);
        });
    });

    describe('i18n key resolution (BETA-188 regression)', () => {
        // A source-only assertion cannot catch a key that resolves to nothing.
        // These load the real locale bundles and assert the keys the component
        // reads actually EXIST in es/en/pt, so /en/ and /pt/ render translated
        // labels instead of falling back to the Spanish default.
        const LOCALES = ['es', 'en', 'pt'] as const;
        // `title`/`rating` are plain (no count); the rest are pluralized
        // (HOS plural audit) so only their `_other` form is checked here.
        const STAT_KEYS = ['title', 'rating'] as const;
        const PLURAL_STAT_KEYS = ['accommodations', 'events', 'attractions', 'reviews'] as const;

        const loadDestinationDict = (locale: string): Record<string, unknown> =>
            JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        `../../../../../packages/i18n/src/locales/${locale}/destination.json`
                    ),
                    'utf8'
                )
            );

        for (const locale of LOCALES) {
            it(`resolves detail.stats.* and detail.location in "${locale}"`, () => {
                const dict = loadDestinationDict(locale);
                const detail = dict.detail as Record<string, unknown>;
                const stats = detail?.stats as Record<string, unknown> | undefined;
                expect(stats, `detail.stats missing in ${locale}`).toBeDefined();
                for (const key of STAT_KEYS) {
                    expect(
                        typeof stats?.[key] === 'string' && (stats[key] as string).length > 0,
                        `detail.stats.${key} missing/empty in ${locale}`
                    ).toBe(true);
                }
                for (const key of PLURAL_STAT_KEYS) {
                    const otherKey = `${key}_other`;
                    expect(
                        typeof stats?.[otherKey] === 'string' &&
                            (stats[otherKey] as string).length > 0,
                        `detail.stats.${otherKey} missing/empty in ${locale}`
                    ).toBe(true);
                }
                expect(
                    typeof detail?.location === 'string' && (detail.location as string).length > 0,
                    `detail.location missing/empty in ${locale}`
                ).toBe(true);
            });
        }
    });

    describe('accessibility', () => {
        it('should mark decorative icons as aria-hidden', () => {
            expect(src).toContain('aria-hidden="true"');
        });

        it('should use role="list" on the stats list', () => {
            expect(src).toContain('role="list"');
        });
    });

    describe('styling', () => {
        it('should use CSS custom properties only (no hardcoded hex colors)', () => {
            expect(src).toContain('var(--');
            expect(src).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
        });

        it('should use --radius-card on the card', () => {
            expect(src).toContain('var(--radius-card)');
        });

        it('should use --shadow-card', () => {
            expect(src).toContain('var(--shadow-card)');
        });

        it('should use --brand-primary for icon color', () => {
            expect(src).toContain('var(--brand-primary)');
        });
    });
});
