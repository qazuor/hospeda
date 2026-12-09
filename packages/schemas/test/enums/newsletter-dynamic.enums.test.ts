import { describe, expect, it } from 'vitest';
import {
    ENABLED_DYNAMIC_ENTITY_TYPES,
    EntityTypeEnum,
    NewsletterDynamicEntityTypeEnum,
    NewsletterDynamicSourceEnum,
    NewsletterIfBelowMinEnum
} from '../../src/enums/index.js';

describe('Dynamic newsletter enum contracts', () => {
    it('freezes the declared sources, including disabled featured', () => {
        expect(Object.values(NewsletterDynamicSourceEnum)).toEqual([
            'most_viewed',
            'newest',
            'top_rated',
            'featured',
            'published_since_last_edition'
        ]);
    });

    it('freezes below-minimum actions', () => {
        expect(Object.values(NewsletterIfBelowMinEnum)).toEqual([
            'skip_run',
            'hide_block',
            'send_anyway'
        ]);
    });

    it('freezes the declared entity types', () => {
        expect(Object.values(NewsletterDynamicEntityTypeEnum)).toEqual([
            'ACCOMMODATION',
            'VENUE',
            'POST',
            'EVENT',
            'EXPERIENCE',
            'PARTNER',
            'WHATS_NEW'
        ]);
    });

    it.each(
        Object.values(NewsletterDynamicEntityTypeEnum).filter(
            (type) => type !== NewsletterDynamicEntityTypeEnum.WHATS_NEW
        )
    )('%s exists in EntityTypeEnum', (value) => {
        expect(Object.values(EntityTypeEnum)).toContain(value);
    });

    it('keeps catalog-only IDs out of the shared entity enum', () => {
        expect(Object.values(EntityTypeEnum)).not.toContain(
            NewsletterDynamicEntityTypeEnum.WHATS_NEW
        );
    });

    it('enables accommodations and the static What’s New catalog', () => {
        expect(ENABLED_DYNAMIC_ENTITY_TYPES).toEqual(['ACCOMMODATION', 'WHATS_NEW']);
        for (const value of ENABLED_DYNAMIC_ENTITY_TYPES) {
            expect(Object.values(NewsletterDynamicEntityTypeEnum)).toContain(value);
        }
    });
});
