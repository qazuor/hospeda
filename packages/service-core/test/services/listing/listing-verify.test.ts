/**
 * listing-verify.test.ts
 *
 * `verifyListing`: the admin verification badge of a venue or experience (HOS-3048),
 * mirroring `AccommodationService.verifyAccommodation`. Runs the real services with a
 * stubbed model, so the vertical permission slot and the written patch are what is asserted.
 */

import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceService } from '../../../src/services/experience/experience.service';
import { VenueService } from '../../../src/services/venue/venue.service';
import type { Actor } from '../../../src/types';
import * as permissionUtils from '../../../src/utils/permission';

const LISTING_ID = '00000000-0000-4000-a000-000000000001';
const OWNER_ID = '00000000-0000-4000-a000-000000000002';

type VerifiableService = VenueService | ExperienceService;

/** Builds the real service with a model stub holding `entity` (or nothing). */
function makeService(
    create: () => VerifiableService,
    entity: Record<string, unknown> | null
): { readonly service: VerifiableService; readonly update: ReturnType<typeof vi.fn> } {
    const service = create();
    const update = vi
        .fn()
        .mockImplementation(async (_where: unknown, data: Record<string, unknown>) => ({
            ...entity,
            ...data
        }));
    Object.assign(service, {
        model: { findById: vi.fn().mockResolvedValue(entity), update },
        _destinationModel: { findById: vi.fn().mockResolvedValue(null) }
    });
    return { service, update };
}

const CASES: readonly {
    readonly name: string;
    readonly create: () => VerifiableService;
    readonly permission: PermissionEnum;
    readonly other: PermissionEnum;
    readonly ownerPermission: PermissionEnum;
}[] = [
    {
        name: 'venue',
        create: () => new VenueService({}),
        permission: PermissionEnum.VENUE_VERIFY,
        other: PermissionEnum.EXPERIENCE_VERIFY,
        ownerPermission: PermissionEnum.VENUE_EDIT_OWN
    },
    {
        name: 'experience',
        create: () => new ExperienceService({}),
        permission: PermissionEnum.EXPERIENCE_VERIFY,
        other: PermissionEnum.VENUE_VERIFY,
        ownerPermission: PermissionEnum.EXPERIENCE_EDIT_OWN
    }
];

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
        (actor as Actor).permissions.includes(permission)
    );
});

describe.each(CASES)('$name verifyListing', ({ create, permission, other, ownerPermission }) => {
    const verifier: Actor = {
        id: 'verifier-uuid-1',
        roles: [RoleEnum.ADMIN],
        permissions: [permission]
    };
    const entity = { id: LISTING_ID, ownerId: OWNER_ID, isVerified: false };

    it('verifies: stamps isVerified, verifiedAt and the actor id', async () => {
        // Arrange
        const { service, update } = makeService(create, entity);

        // Act
        const result = await service.verifyListing(verifier, LISTING_ID, true);

        // Assert
        expect(result.error).toBeUndefined();
        expect(update).toHaveBeenCalledTimes(1);
        const patch = update.mock.calls[0]?.[1];
        expect(patch.isVerified).toBe(true);
        expect(patch.verifiedAt).toBeInstanceOf(Date);
        expect(patch.verifiedById).toBe(verifier.id);
        expect(patch.updatedById).toBe(verifier.id);
    });

    it('unverifies: clears isVerified, verifiedAt and verifiedById', async () => {
        // Arrange
        const { service, update } = makeService(create, { ...entity, isVerified: true });

        // Act
        const result = await service.verifyListing(verifier, LISTING_ID, false);

        // Assert
        expect(result.error).toBeUndefined();
        expect(update.mock.calls[0]?.[1]).toMatchObject({
            isVerified: false,
            verifiedAt: null,
            verifiedById: null
        });
    });

    it('refuses the owner and the other vertical verify permission with FORBIDDEN', async () => {
        // Arrange
        const { service, update } = makeService(create, entity);
        const owner: Actor = { id: OWNER_ID, roles: [], permissions: [ownerPermission] };
        const otherVertical: Actor = { id: 'v2', roles: [RoleEnum.ADMIN], permissions: [other] };

        // Act
        const asOwner = await service.verifyListing(owner, LISTING_ID, true);
        const asOther = await service.verifyListing(otherVertical, LISTING_ID, true);

        // Assert
        expect(asOwner.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(asOther.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(update).not.toHaveBeenCalled();
    });

    it('returns NOT_FOUND when the listing does not exist', async () => {
        // Arrange
        const { service, update } = makeService(create, null);

        // Act
        const result = await service.verifyListing(verifier, LISTING_ID, true);

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(update).not.toHaveBeenCalled();
    });

    it('returns INTERNAL_ERROR when the update writes nothing', async () => {
        // Arrange
        const { service, update } = makeService(create, entity);
        update.mockResolvedValue(null);

        // Act
        const result = await service.verifyListing(verifier, LISTING_ID, true);

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });
});
