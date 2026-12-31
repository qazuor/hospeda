/** What the suites of the unit routes of the team share (HOS-4051). */
import { accommodationMedia, asc, domainEventModel, emailOutbox, eq, getDb } from '@repo/db';
import { LimitKeyEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import type { initApp } from '../../../src/app';
import { actorHeaders } from './publication-routes.helpers';
import { ownerWithPlan } from './unit-publication.helpers';

/** The entitlements of a plan of complexes that edits, publishes and uses the calendar. */
const FULL_PLAN = ['publish_accommodations', 'edit_accommodation_info', 'can_use_calendar'];

/** Everything the unit routes of the team ask for. */
export const TEAM_PERMISSIONS = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCOMMODATION_VIEW_ALL,
    PermissionEnum.ACCOMMODATION_UPDATE_ANY,
    PermissionEnum.ACCOMMODATION_GALLERY_MANAGE,
    PermissionEnum.ACCOMMODATION_OCCUPANCY_VIEW,
    PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE,
    PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
];

/** Somebody with a plan of complexes with those caps of units and of photos per group. */
export const withCaps = (caps: { units: number; photos: number }): Promise<string> =>
    ownerWithPlan(
        {
            [LimitKeyEnum.MAX_COMPLEX_UNITS]: caps.units,
            [LimitKeyEnum.MAX_PHOTOS_PER_UNIT]: caps.photos,
            [LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION]: 10
        },
        'COMPLEX',
        FULL_PLAN
    );

/** The reason the team writes, as the panel sends it. */
export const REASON = 'La clienta lo pidió por teléfono';

/** Calls the routes of the listings of the panel as somebody of the team. */
export async function callTeam(
    app: ReturnType<typeof initApp>,
    input: {
        readonly teamId: string;
        readonly method: string;
        readonly path: string;
        readonly body?: unknown;
        readonly permissions?: readonly PermissionEnum[];
    }
) {
    const response = await app.request(`/api/v1/admin/accommodations/${input.path}`, {
        method: input.method,
        headers: {
            ...actorHeaders({
                id: input.teamId,
                role: RoleEnum.ADMIN,
                permissions: input.permissions ?? TEAM_PERMISSIONS
            }),
            'x-action-reason': encodeURIComponent(REASON)
        },
        ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) })
    });
    const { data, error } = (await response.json()) as {
        data?: Record<string, unknown>;
        error?: { code: string; reason?: string; details?: unknown };
    };
    return { status: response.status, data, error };
}

/** The support edits registered for a listing, oldest first, with their reason. */
export const supportEditsOf = async (entityId: string) =>
    (await domainEventModel.findByEntity({ entityType: 'accommodation', entityId }))
        .filter(({ eventType }) => eventType === 'listing.edited')
        .map(({ actorType, actorId, reason, changes }) => ({
            actorType,
            actorId,
            reason,
            fields: changes.map(({ field }) => field)
        }));

/** How many emails of a support edit wait for the owner. */
export const supportEmailsTo = async (ownerId: string): Promise<number> =>
    (
        await getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, ownerId))
    ).filter(({ template }) => template === 'verticals.listing-content-edited-by-support').length;

/** The photos of a group, in order, archived ones included. */
export const photosOf = (groupId: string) =>
    getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.unitGroupId, groupId))
        .orderBy(asc(accommodationMedia.sortOrder));

/** The address of an image uploaded to a listing. */
export const uploadedTo = (listingId: string, name: string): string =>
    `https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/accommodations/${listingId}/gallery/${name}.jpg`;
