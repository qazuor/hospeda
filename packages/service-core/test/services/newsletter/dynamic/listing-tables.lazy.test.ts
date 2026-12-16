import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@repo/db', () => ({ accommodations: { id: 'a' }, venues: { id: 'v' } }));

describe('listing tables registry', () => {
    it('can be imported while @repo/db is partially mocked and resolves tables lazily', async () => {
        const { findDynamicListingTable } = await import(
            '../../../../src/services/newsletter/dynamic/listing-tables.js'
        );

        expect(findDynamicListingTable({ entityType: Entity.VENUE })).toEqual({ id: 'v' });
        expect(findDynamicListingTable({ entityType: Entity.POST })).toBeNull();
    });
});
