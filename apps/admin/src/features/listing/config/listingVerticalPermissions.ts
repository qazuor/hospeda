/**
 * @file listingVerticalPermissions.ts
 * Maps a listing vertical to the permission set the shared listing sections use.
 */
import { PermissionEnum, type VenueOrExperience } from '@repo/schemas';

/**
 * Returns the venue or experience permissions for the shared listing sections.
 *
 * @param vertical - The listing vertical.
 * @returns View, edit-all, edit-own, moderate-review and verify permissions of that vertical.
 */
export function permissionsForVertical(vertical: VenueOrExperience) {
    return vertical === 'venue'
        ? {
              view: PermissionEnum.VENUE_VIEW_ALL,
              editAll: PermissionEnum.VENUE_EDIT_ALL,
              editOwn: PermissionEnum.VENUE_EDIT_OWN,
              moderateReview: PermissionEnum.VENUE_MODERATE_REVIEW,
              verify: PermissionEnum.VENUE_VERIFY
          }
        : {
              view: PermissionEnum.EXPERIENCE_VIEW_ALL,
              editAll: PermissionEnum.EXPERIENCE_EDIT_ALL,
              editOwn: PermissionEnum.EXPERIENCE_EDIT_OWN,
              moderateReview: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
              verify: PermissionEnum.EXPERIENCE_VERIFY
          };
}
