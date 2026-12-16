/**
 * @file listing-verified-badge.test.ts
 * @description The verification badge of venues and experiences (HOS-3048).
 *
 * Astro components cannot be rendered in Vitest, so the cards are source-read (the
 * documented approach for `.astro` coverage here) and the transforms are run for real.
 * The owner's HAS_VERIFICATION_BADGE gate is applied by the API; the web only reads
 * `isVerified`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toExperienceCardProps, toVenueCardProps } from '../../../../src/lib/api/transforms';

const read = (path: string) => readFileSync(resolve(__dirname, '../../../../src', path), 'utf8');

describe('card transforms map isVerified', () => {
    const base = { id: 'x', slug: 'x', name: 'X', type: 'BAR' };

    it.each([
        ['venue', toVenueCardProps],
        ['experience', toExperienceCardProps]
    ] as const)('%s: true stays true, absent or null reads false', (_name, transform) => {
        // Act
        const verified = transform({ item: { ...base, isVerified: true }, locale: 'es' });
        const absent = transform({ item: { ...base }, locale: 'es' });
        const nulled = transform({ item: { ...base, isVerified: null }, locale: 'es' });

        // Assert
        expect(verified.isVerified).toBe(true);
        expect(absent.isVerified).toBe(false);
        expect(nulled.isVerified).toBe(false);
    });
});

describe('venue and experience cards render the verified chip only when verified', () => {
    it.each([
        ['venue/VenueCard.astro'],
        ['experience/ExperienceCard.astro']
    ])('%s gates the chip on data.isVerified', (file) => {
        // Arrange
        const src = read(`components/${file}`);

        // Assert
        expect(src).toContain('ListingVerifiedChip');
        expect(src).toContain('{data.isVerified && <ListingVerifiedChip locale={locale} />}');
    });

    it('the chip is a static label (no nested button inside the experience card link)', () => {
        // Arrange
        const src = read('components/shared/cards/ListingVerifiedChip.astro');

        // Assert
        expect(src).toContain("t('home.accommodations.badge.verified')");
        expect(src).not.toContain('<button');
    });
});
