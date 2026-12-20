/**
 * venue-reservation-request-gates.ts
 *
 * The rules a reservation request must also pass when it asks for a named group
 * (HOS-2277) or a birthday (HOS-2278). They run AFTER the HOS-2275 rules of
 * `VenueReservationService.request`, and only when the request asks for one of
 * the two, so an ordinary booking never consults the group entitlement.
 *
 * @module venue-reservation/request-gates
 */

import type { VenueBirthdayBenefitModel } from '@repo/db';
import {
    ServiceErrorCode,
    VENUE_RESERVATION_REASONS,
    type VenueBirthdayBenefitSnapshot
} from '@repo/schemas';
import { ServiceError } from '../../types';
import { evaluateBirthday, isGroupPartySize } from './venue-reservation-extras';
import { refuse } from './venue-reservation-shared';

/** What a request adds to the stored row. */
export interface RequestExtras {
    readonly groupName: string | null;
    readonly isBirthday: boolean;
    readonly birthdayBenefitId: string | null;
    readonly birthdayBenefitSnapshot: VenueBirthdayBenefitSnapshot | null;
}

/** The extras of an ordinary request. */
export const NO_REQUEST_EXTRAS: RequestExtras = {
    groupName: null,
    isBirthday: false,
    birthdayBenefitId: null,
    birthdayBenefitSnapshot: null
};

/**
 * Judges the group and birthday parts of a request.
 *
 * Fail closed: the owner's plan is consulted FIRST and a missing key refuses
 * with `RESERVATIONS_DISABLED` (409), the reason a paused venue gets, so the
 * answer never tells the plan apart from any other reason. Then, in order:
 * the venue's `allowsGroups` and a party of 2 or more for a group; the venue's
 * active benefit, its minimum party and its weekdays for a birthday.
 *
 * @param params.body - The parsed request body slice.
 * @param params.venue - The venue (id and owner).
 * @param params.allowsGroups - The venue setting.
 * @param params.isOwnerGroupEntitled - Asks whether the owner's plan grants
 *   `venue_group_reservations`. Consulted only when a group or a birthday is asked.
 * @param params.benefits - The benefit model.
 * @returns What to store on the reservation row.
 */
export async function resolveRequestExtras({
    body,
    venue,
    allowsGroups,
    isOwnerGroupEntitled,
    benefits
}: {
    readonly body: {
        readonly groupName?: string;
        readonly isBirthday?: boolean;
        readonly partySize: number;
        readonly date: string;
    };
    readonly venue: { readonly id: string; readonly ownerId: string };
    readonly allowsGroups: boolean;
    readonly isOwnerGroupEntitled: (args: { readonly ownerId: string }) => Promise<boolean>;
    readonly benefits: Pick<VenueBirthdayBenefitModel, 'findByVenueId'>;
}): Promise<RequestExtras> {
    const wantsGroup = body.groupName !== undefined;
    const wantsBirthday = body.isBirthday === true;
    if (!wantsGroup && !wantsBirthday) return NO_REQUEST_EXTRAS;

    if (!(await isOwnerGroupEntitled({ ownerId: venue.ownerId }))) {
        refuse(
            ServiceErrorCode.ALREADY_EXISTS,
            VENUE_RESERVATION_REASONS.RESERVATIONS_DISABLED,
            'This venue is not taking reservations'
        );
    }

    if (wantsGroup) {
        if (!allowsGroups) {
            refuse(
                ServiceErrorCode.VALIDATION_ERROR,
                VENUE_RESERVATION_REASONS.GROUPS_NOT_ALLOWED,
                'This venue does not accept group reservations'
            );
        }
        if (!isGroupPartySize({ partySize: body.partySize })) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'A group is 2 people or more'
            );
        }
    }

    if (!wantsBirthday) {
        return { ...NO_REQUEST_EXTRAS, groupName: body.groupName ?? null };
    }
    const evaluation = evaluateBirthday({
        benefit: await benefits.findByVenueId({ venueId: venue.id }),
        partySize: body.partySize,
        date: body.date
    });
    if (!evaluation.ok) {
        refuse(
            ServiceErrorCode.ALREADY_EXISTS,
            evaluation.reason,
            'The birthday benefit does not apply to this reservation'
        );
    }
    return {
        groupName: body.groupName ?? null,
        isBirthday: true,
        birthdayBenefitId: evaluation.benefitId,
        birthdayBenefitSnapshot: evaluation.snapshot
    };
}
