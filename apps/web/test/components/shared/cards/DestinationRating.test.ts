/**
 * @file DestinationRating.test.ts
 * @description Source-based assertions for DestinationRating.astro.
 * Astro components cannot be DOM-rendered in Vitest, so we verify by reading
 * the source file and asserting on its contents — the same pattern used for
 * sibling card components.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(
    resolve(__dirname, '../../../../src/components/shared/cards/DestinationRating.astro'),
    'utf8'
);

describe('DestinationRating.astro', () => {
    describe('imports', () => {
        it('should render the shared star row instead of its own glyphs', () => {
            expect(src).toContain("from '@/components/shared/ui/RatingStars.astro'");
            expect(src).not.toContain('StarIcon');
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
        it('should declare averageRating as readonly number', () => {
            expect(src).toContain('readonly averageRating: number');
        });

        it('should declare reviewsCount as readonly number', () => {
            expect(src).toContain('readonly reviewsCount: number');
        });

        it('should declare locale as readonly SupportedLocale', () => {
            expect(src).toContain('readonly locale: SupportedLocale');
        });

        it('should declare onDark as optional readonly boolean', () => {
            expect(src).toContain('readonly onDark?: boolean');
        });

        it('should declare size as optional readonly number', () => {
            expect(src).toContain('readonly size?: number');
        });
    });

    describe('rendering', () => {
        it('should pass the rating to the shared star row', () => {
            expect(src).toContain('<RatingStars rating={averageRating}');
        });

        it('should print the score with the page locale', () => {
            expect(src).toContain('formatRating({ value: averageRating, locale })');
        });

        it('should conditionally render reviews count when reviewsCount > 0', () => {
            expect(src).toContain('reviewsCount > 0');
            expect(src).toContain('reviewsCount');
        });
    });

    describe('i18n', () => {
        it('should use createTranslations(locale)', () => {
            expect(src).toContain('createTranslations(locale)');
        });

        it('should use t() for the rating aria-label', () => {
            expect(src).toContain("t('destinations.card.rating.label'");
            expect(src).toContain("t('destinations.card.rating.of5'");
        });

        it('should pluralize the reviews label', () => {
            expect(src).toContain("tPlural('common.reviewsCount', reviewsCount)");
        });
    });

    describe('accessibility', () => {
        it('should expose an aria-label on the rating container', () => {
            expect(src).toContain('aria-label={ariaLabel}');
        });
    });

    describe('styling', () => {
        it('should use CSS custom properties (no hardcoded hex colors)', () => {
            expect(src).toContain('var(--');
            expect(src).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
        });

        it('should expose a dest-rating--on-dark modifier for overlay surfaces', () => {
            expect(src).toContain('dest-rating--on-dark');
        });
    });
});
