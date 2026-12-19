import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@repo/db', () => ({
    accommodations: { id: 'a' },
    venues: { id: 'v' },
    posts: { id: 'p' },
    events: { id: 'e' },
    partners: { id: 'pa' }
}));

describe('listing tables registry', () => {
    it('can be imported while @repo/db is partially mocked and resolves tables lazily', async () => {
        const { findDynamicListingTable } = await import(
            '../../../../src/services/newsletter/dynamic/listing-tables.js'
        );

        expect(findDynamicListingTable({ entityType: Entity.VENUE })).toEqual({ id: 'v' });
        expect(findDynamicListingTable({ entityType: Entity.POST })).toBeNull();
        expect(findDynamicListingTable({ entityType: Entity.EVENT })).toBeNull();
        expect(findDynamicListingTable({ entityType: Entity.PARTNER })).toBeNull();

        const { findDynamicEntityTable } = await import(
            '../../../../src/services/newsletter/dynamic/dynamic-entity-tables.js'
        );
        expect(findDynamicEntityTable({ entityType: Entity.POST })).toEqual({ id: 'p' });
        expect(findDynamicEntityTable({ entityType: Entity.EVENT })).toEqual({ id: 'e' });
        expect(findDynamicEntityTable({ entityType: Entity.PARTNER })).toEqual({ id: 'pa' });
        expect(findDynamicEntityTable({ entityType: Entity.VENUE })).toBeNull();
    });
});
