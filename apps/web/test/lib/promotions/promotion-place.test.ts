/**
 * HOS-2705: one mapping from a promotion's entity type to its public URL section.
 */
import { describe, expect, it } from 'vitest';
import { resolvePromotionPlace } from '../../../src/lib/promotions/promotion-place';

describe('resolvePromotionPlace', () => {
    it.each([
        ['accommodation', 'alojamientos', 'common.promotions.viewAccommodation'],
        ['venue', 'comer-y-salir', 'common.promotions.viewVenue'],
        ['experience', 'experiencias', 'common.promotions.viewExperience']
    ] as const)('maps %s to /%s/ and its own link label', (entityType, section, viewLabelKey) => {
        // Act
        const result = resolvePromotionPlace({ entityType });

        // Assert
        expect(result).toEqual({ section, viewLabelKey });
    });
});
