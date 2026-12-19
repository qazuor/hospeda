import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ownerPromotions } from '../../src/schemas/owner-promotion/owner_promotion.dbschema.ts';

/**
 * HOS-2361 contract guard: `owner_promotions` no longer carries the legacy
 * `accommodation_id` column, its FK or its index; the polymorphic target is
 * `entity_type` + `entity_id` alone.
 */
describe('owner_promotions schema (HOS-2361 contract)', () => {
    it('has no accommodationId column and keeps the polymorphic target pair', () => {
        const config = getTableConfig(ownerPromotions);
        const columnNames = config.columns.map((column) => column.name);

        expect(columnNames).not.toContain('accommodation_id');
        expect('accommodationId' in ownerPromotions).toBe(false);
        expect(columnNames).toContain('entity_type');
        expect(columnNames).toContain('entity_id');
    });

    it('dropped the legacy FK and index and keeps the polymorphic target index', () => {
        const config = getTableConfig(ownerPromotions);

        expect(config.foreignKeys.some((fk) => fk.getName().includes('accommodation_id'))).toBe(
            false
        );
        expect(
            config.indexes.some(
                (index) => index.config.name === 'ownerPromotions_accommodationId_idx'
            )
        ).toBe(false);
        expect(
            config.indexes.some(
                (index) => index.config.name === 'ownerPromotions_entityType_entityId_idx'
            )
        ).toBe(true);
    });
});
