import { describe, expect, it } from 'vitest';
import { PermissionCategoryEnum, PermissionEnum } from '../../src/enums/permission.enum.js';
import {
    getPermissionsByCategory,
    PERMISSION_TO_CATEGORY
} from '../../src/utils/permission-grouping.js';

// ============================================================================
// PointOfInterest permissions — HOS-113 T-014
//
// 7 CRUD/lifecycle permissions (POINT_OF_INTEREST_*) plus the destination
// join-management permission (DESTINATION_POINT_OF_INTEREST_MANAGE).
//
// Deviation note (deliberate): unlike attraction's split-brain gate (route
// layer checks ATTRACTION_* while the service layer mostly checks
// DESTINATION_*), POI uses POINT_OF_INTEREST_* consistently at both layers.
//
// The literal values are frozen by permission-values.frozen.json
// (permission-catalog-completeness.test.ts, which also asserts uniqueness) and
// the values snapshot in enums.snapshot.test.ts; what stays here is how the
// grouping derives their category.
// ============================================================================

describe('PointOfInterest permission enum values (HOS-113 T-014)', () => {
    describe('Category auto-derivation (permission-grouping)', () => {
        it('should categorize all POINT_OF_INTEREST_* keys under POINT_OF_INTEREST', () => {
            expect(PERMISSION_TO_CATEGORY[PermissionEnum.POINT_OF_INTEREST_CREATE]).toBe(
                PermissionCategoryEnum.POINT_OF_INTEREST
            );
            expect(PERMISSION_TO_CATEGORY[PermissionEnum.POINT_OF_INTEREST_VIEW]).toBe(
                PermissionCategoryEnum.POINT_OF_INTEREST
            );
            expect(PERMISSION_TO_CATEGORY[PermissionEnum.POINT_OF_INTEREST_HARD_DELETE]).toBe(
                PermissionCategoryEnum.POINT_OF_INTEREST
            );
        });

        it('should categorize DESTINATION_POINT_OF_INTEREST_MANAGE under DESTINATION (longest-prefix match)', () => {
            expect(
                PERMISSION_TO_CATEGORY[PermissionEnum.DESTINATION_POINT_OF_INTEREST_MANAGE]
            ).toBe(PermissionCategoryEnum.DESTINATION);
        });

        it('should list the POINT_OF_INTEREST category with its 7 permissions', () => {
            const grouped = getPermissionsByCategory();
            const poiPermissions = grouped.get(PermissionCategoryEnum.POINT_OF_INTEREST);

            expect(poiPermissions).toBeDefined();
            expect(poiPermissions).toHaveLength(7);
            expect(poiPermissions).toContain(PermissionEnum.POINT_OF_INTEREST_CREATE);
            expect(poiPermissions).not.toContain(
                PermissionEnum.DESTINATION_POINT_OF_INTEREST_MANAGE
            );
        });
    });
});
