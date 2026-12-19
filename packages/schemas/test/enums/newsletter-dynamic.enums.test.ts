import { describe, expect, it } from 'vitest';
import {
    ENABLED_DYNAMIC_ENTITY_TYPES,
    EntityTypeEnum,
    NewsletterDynamicEntityTypeEnum
} from '../../src/enums/index.js';

// The declared sources, below-minimum actions and entity types are frozen by
// test/enums/enums.snapshot.test.ts; what stays here is how they relate to the
// shared EntityTypeEnum.
describe('Dynamic newsletter enum contracts', () => {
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

    it('enables every operational entity and the static What’s New catalog', () => {
        expect(ENABLED_DYNAMIC_ENTITY_TYPES).toEqual([
            'ACCOMMODATION',
            'VENUE',
            'POST',
            'EVENT',
            'EXPERIENCE',
            'PARTNER',
            'WHATS_NEW'
        ]);
        for (const value of ENABLED_DYNAMIC_ENTITY_TYPES) {
            expect(Object.values(NewsletterDynamicEntityTypeEnum)).toContain(value);
        }
    });
});
