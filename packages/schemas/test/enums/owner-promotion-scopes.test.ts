import { describe, expect, it } from 'vitest';
import {
    OWNER_PROMOTION_SCOPES,
    OwnerPromotionEntityTypeEnum
} from '../../src/enums/owner-promotion-entity-type.enum.js';
import { VerticalEnum } from '../../src/enums/vertical.enum.js';

describe('OWNER_PROMOTION_SCOPES', () => {
    it('should have exactly one row per entity type', () => {
        // Arrange
        const enumValues = Object.values(OwnerPromotionEntityTypeEnum).sort();

        // Act
        const keys = Object.keys(OWNER_PROMOTION_SCOPES).sort();

        // Assert
        expect(keys).toEqual(enumValues);
    });

    it('should point every row at a real vertical', () => {
        for (const scope of Object.values(OWNER_PROMOTION_SCOPES)) {
            expect(Object.values(VerticalEnum)).toContain(scope.vertical);
        }
    });

    it('should allow owner-wide promotions only for accommodation', () => {
        expect(OWNER_PROMOTION_SCOPES[OwnerPromotionEntityTypeEnum.ACCOMMODATION].ownerWide).toBe(
            true
        );
        expect(OWNER_PROMOTION_SCOPES[OwnerPromotionEntityTypeEnum.VENUE].ownerWide).toBe(false);
        expect(OWNER_PROMOTION_SCOPES[OwnerPromotionEntityTypeEnum.EXPERIENCE].ownerWide).toBe(
            false
        );
    });
});
