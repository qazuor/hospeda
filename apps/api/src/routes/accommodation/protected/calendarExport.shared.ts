/**
 * What the export routes of a common listing and of a unit share (HOS-2588, HOS-4089): who may
 * manage the link and how a new one is answered.
 *
 * @module routes/accommodation/protected/calendarExport.shared
 */
import {
    type Accommodation,
    type CalendarExportIssueResponse,
    PermissionEnum,
    PublicationStatusEnum
} from '@repo/schemas';
import { assertOccupancyReadAccess, entityNotFoundError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';

/** The secret URL and the state must never be stored by any cache. */
export const NO_STORE = 'private, no-store';

/** Permissions of the three operations. */
export const CALENDAR_EXPORT_PERMISSIONS = [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE];

/**
 * Requires the actor to be the owner of the listing. The calendar read helper admits inspection
 * staff; export management is owner-only.
 *
 * @param ctx - The request
 * @param accommodationId - The listing
 * @returns The listing
 * @throws {ServiceError} `NOT_FOUND` when it is missing, deleted or of somebody else
 */
export async function requireExportOwner(
    ctx: Context,
    accommodationId: string
): Promise<Accommodation> {
    const actor = getActorFromContext(ctx);
    const accommodation = await assertOccupancyReadAccess({ actor, accommodationId });
    if (accommodation.ownerId !== actor.id) {
        throw entityNotFoundError({ entityName: 'Accommodation' });
    }
    return accommodation;
}

/**
 * Refuses a link for a listing whose feed would never answer.
 *
 * @throws {ServiceError} `NOT_FOUND` when the listing is archived or purged
 */
export function assertExportableListing({
    accommodation
}: {
    readonly accommodation: Pick<Accommodation, 'publicationStatus'>;
}): void {
    if (
        accommodation.publicationStatus === PublicationStatusEnum.ARCHIVED ||
        accommodation.publicationStatus === PublicationStatusEnum.PURGED
    ) {
        throw entityNotFoundError({ entityName: 'Accommodation' });
    }
}

/** Answers a new link: the only time its complete URL is shown. */
export function toIssueResponse({
    token,
    issuedAt,
    rotatedAt
}: {
    readonly token: string;
    readonly issuedAt: Date;
    readonly rotatedAt: Date;
}): CalendarExportIssueResponse {
    const base = env.HOSPEDA_API_URL.replace(/\/$/, '');
    return { url: `${base}/api/v1/public/calendar-exports/${token}.ics`, issuedAt, rotatedAt };
}
