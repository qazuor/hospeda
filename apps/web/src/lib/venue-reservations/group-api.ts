/**
 * @file group-api.ts
 * @description Typed calls to the named-group endpoints (HOS-2277) and the birthday
 * benefit owner endpoints (HOS-2278). One place for the paths so no component writes
 * a URL. Failures come back as `ApiResult` (never thrown).
 *
 * @module lib/venue-reservations/group-api
 */

import { apiClient } from '@/lib/api/client';
import type { ApiResult } from '@/lib/api/types';
import type { BirthdayBenefitDraft } from './birthday-form';
import type { GroupInvite, GroupMembership } from './group-view';

const PUBLIC_INVITES = '/api/v1/public/venue-group-invites';
const PROTECTED_INVITES = '/api/v1/protected/venue-group-invites';
const PROTECTED_MEMBERSHIPS = '/api/v1/protected/me/venue-group-memberships';
const PROTECTED_MINE = '/api/v1/protected/me/venue-reservations';
const PROTECTED_VENUES = '/api/v1/protected/venues';

/**
 * Reads the public invite of a group. Unknown, closed, past and unconfirmed all answer
 * the same 404, so a caller cannot tell them apart (and neither can the page).
 *
 * @param params.token - The 32 hex chars of the link.
 */
export function fetchGroupInvite({
    token
}: {
    readonly token: string;
}): Promise<ApiResult<GroupInvite>> {
    return apiClient.get<GroupInvite>({ path: `${PUBLIC_INVITES}/${encodeURIComponent(token)}` });
}

/** Confirms the signed-in user in the group (`201`). */
export function joinGroup({
    token
}: {
    readonly token: string;
}): Promise<ApiResult<{ readonly membership: GroupMembership }>> {
    return apiClient.postProtected({
        path: `${PROTECTED_INVITES}/${encodeURIComponent(token)}/join`,
        body: {}
    });
}

/** Lists the groups the signed-in user joined. */
export function listMyMemberships({
    cookieHeader
}: {
    readonly cookieHeader?: string;
} = {}): Promise<ApiResult<{ readonly items: readonly GroupMembership[] }>> {
    return apiClient.getProtected({ path: PROTECTED_MEMBERSHIPS, cookieHeader });
}

/** Leaves a group (own membership only). */
export function leaveGroup({
    membershipId
}: {
    readonly membershipId: string;
}): Promise<ApiResult<{ readonly membership: GroupMembership }>> {
    return apiClient.postProtected({
        path: `${PROTECTED_MEMBERSHIPS}/${membershipId}/leave`,
        body: {}
    });
}

/** Closes the invite link of a group the signed-in user organizes. */
export function closeGroupLink({
    reservationId
}: {
    readonly reservationId: string;
}): Promise<ApiResult<{ readonly reservationId: string; readonly closedAt: string }>> {
    return apiClient.postProtected({
        path: `${PROTECTED_MINE}/${reservationId}/group-link/close`,
        body: {}
    });
}

/** Reads the venue's birthday benefit (`benefit` is `null` until it is set). */
export function getBirthdayBenefit({
    venueId
}: {
    readonly venueId: string;
}): Promise<ApiResult<{ readonly benefit: BirthdayBenefitDraft | null }>> {
    return apiClient.getProtected({ path: `${PROTECTED_VENUES}/${venueId}/birthday-benefit` });
}

/** Saves the venue's birthday benefit. */
export function putBirthdayBenefit({
    venueId,
    benefit
}: {
    readonly venueId: string;
    readonly benefit: BirthdayBenefitDraft;
}): Promise<ApiResult<{ readonly benefit: BirthdayBenefitDraft | null }>> {
    return apiClient.put({
        path: `${PROTECTED_VENUES}/${venueId}/birthday-benefit`,
        body: benefit
    });
}

/** Deactivates (removes) the venue's birthday benefit. */
export function deleteBirthdayBenefit({
    venueId
}: {
    readonly venueId: string;
}): Promise<ApiResult<{ readonly benefit: BirthdayBenefitDraft | null }>> {
    return apiClient.delete({ path: `${PROTECTED_VENUES}/${venueId}/birthday-benefit` });
}
