import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
/**
 * Test suite for AmenityService permission helpers
 *
 * This suite covers:
 * - Permission checks for adding and removing amenities from accommodations
 * - Ensures correct ServiceError is thrown for missing permissions
 */
import { describe, expect, it } from 'vitest';
import {
    checkCanAddAmenityToAccommodation,
    checkCanDeleteAmenity,
    checkCanRemoveAmenityFromAccommodation
} from '../../../src/services/amenity/amenity.permissions';
import { type Actor, ServiceError } from '../../../src/types';

const actorWithPerms: Actor = {
    id: 'user-1',
    roles: [RoleEnum.USER],
    permissions: [PermissionEnum.ACCOMMODATION_AMENITIES_EDIT]
};
const actorNoPerms: Actor = { id: 'user-2', roles: [RoleEnum.USER], permissions: [] };
const actorWithDeletePerm: Actor = {
    id: 'user-3',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.AMENITY_DELETE]
};
const actorWithUpdatePerm: Actor = {
    id: 'user-4',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.AMENITY_UPDATE]
};

describe('AmenityService permissions', () => {
    it('should allow adding amenity to accommodation if actor has permission', () => {
        expect(() => checkCanAddAmenityToAccommodation(actorWithPerms)).not.toThrow();
    });
    it('should throw FORBIDDEN if actor lacks permission to add amenity', () => {
        try {
            checkCanAddAmenityToAccommodation(actorNoPerms);
        } catch (err) {
            expect(err).toBeInstanceOf(ServiceError);
            expect((err as ServiceError).code).toBe(ServiceErrorCode.FORBIDDEN);
        }
    });
    it('should allow removing amenity from accommodation if actor has permission', () => {
        expect(() => checkCanRemoveAmenityFromAccommodation(actorWithPerms)).not.toThrow();
    });
    it('should throw FORBIDDEN if actor lacks permission to remove amenity', () => {
        try {
            checkCanRemoveAmenityFromAccommodation(actorNoPerms);
        } catch (err) {
            expect(err).toBeInstanceOf(ServiceError);
            expect((err as ServiceError).code).toBe(ServiceErrorCode.FORBIDDEN);
        }
    });

    describe('restore (HOS-3812)', () => {
        it('allows restoring with AMENITY_DELETE, the same permission the admin route asks', () => {
            expect(() => checkCanDeleteAmenity(actorWithDeletePerm, {} as never)).not.toThrow();
        });
        it('rejects restoring for an actor holding only AMENITY_UPDATE', () => {
            expect(() => checkCanDeleteAmenity(actorWithUpdatePerm, {} as never)).toThrowError(
                ServiceError
            );
        });
        it('rejects restoring for an actor without permissions', () => {
            expect(() => checkCanDeleteAmenity(actorNoPerms, {} as never)).toThrowError(
                ServiceError
            );
        });
    });
});
