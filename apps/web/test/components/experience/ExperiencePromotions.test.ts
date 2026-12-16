/**
 * HOS-2705: the experience detail promotions block carries no promotion data in
 * the cached HTML; it only mounts the per-reader island (twin of
 * `VenuePromotions.test.ts`). The page and the card wire it through source reads,
 * the documented approach for `.astro` coverage.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
    readFileSync(resolve(__dirname, '../../../src', path), 'utf8');
const block = read('components/experience/ExperiencePromotions.astro');
const page = read('pages/[lang]/experiencias/[slug].astro');
const card = read('components/experience/ExperienceCard.astro');

describe('ExperiencePromotions.astro', () => {
    it('mounts the per-reader island for this experience', () => {
        expect(block).toContain('<PlacePromotions client:idle');
        expect(block).toContain('entityType="experience"');
        expect(block).toContain('entityId={experienceId}');
    });

    it('receives no promotion rows from SSR', () => {
        expect(block).not.toContain('items');
        expect(block).not.toContain('item.title');
        expect(block).not.toContain('formatPromotionBenefit');
    });
});

describe('experience detail page (HOS-2705)', () => {
    it('renders the promotions block in the canonical promotions slot, between hours and location', () => {
        const promotions = page.indexOf('<ListingDetailSlot name="promotions">');

        expect(promotions).toBeGreaterThan(page.indexOf('<ListingDetailSlot name="hours">'));
        expect(promotions).toBeLessThan(page.indexOf('<ListingDetailSlot name="location">'));
        expect(page).toContain('<ExperiencePromotions experienceId={experience.id}');
    });

    it('stays session-blind: no per-user read for promotions', () => {
        expect(page).not.toMatch(/owner-promotions\/visible/);
    });
});

describe('ExperienceCard.astro (HOS-2705)', () => {
    it('shows the promo pills from the experience promoBadge', () => {
        expect(card).toContain('resolveExperiencePromoBadges({ badge: data.promoBadge })');
        expect(card).toContain('<CardPromotionPills badges={promoBadges}');
    });
});
