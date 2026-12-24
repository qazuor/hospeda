/**
 * Preview links of unpublished listings: lifecycle and public read (HOS-354 §6.8).
 *
 * One row per listing in `listing_preview_link`. Issuing is a single upsert, so
 * concurrent issues leave exactly one valid digest. The public read re-checks
 * everything that can invalidate a link on EVERY request (revoked, expired,
 * listing deleted, moderated or purged) and every miss is the same `null`.
 *
 * @module services/listing-preview/listing-preview.service
 */

import { and, eq, getDb, gt, isNull, listingPreviewLinks } from '@repo/db';
import {
    type Accommodation,
    type Experience,
    LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL,
    type ListingPreviewLinkStatus,
    ListingPreviewTokenSchema,
    type ListingPreviewView,
    PermissionEnum,
    PublicationStatusEnum,
    ServiceErrorCode,
    type Venue,
    VerticalEnum
} from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    ExperienceService,
    entityNotFoundError,
    ListingDiscoveryService,
    ServiceError,
    VenueService
} from '@repo/service-core';
import { buildPublicAccommodationDetail } from '../../routes/accommodation/public/getBySlug';
import { departureService } from '../../routes/experience/departure-service';
import { buildPublicExperienceDetail } from '../../routes/experience/public/getBySlug';
import { buildPublicVenueDetail } from '../../routes/venue/public/getBySlug';
import { createGuestActor } from '../../utils/actor';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { apiLogger } from '../../utils/logger';
import { generateListingPreviewToken, hashListingPreviewToken } from './listing-preview-token';

/** Days a preview link stays valid (HOS-354 §6.8). */
export const LISTING_PREVIEW_TTL_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The verticals whose listings can be previewed. */
export type ListingPreviewVertical =
    | VerticalEnum.ACCOMMODATION
    | VerticalEnum.VENUE
    | VerticalEnum.EXPERIENCE;

/** Unpublished states a link may show. A moderated or purged listing never is. */
const PREVIEWABLE_STATUSES: ReadonlySet<string> = new Set([
    PublicationStatusEnum.DRAFT,
    PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
    PublicationStatusEnum.ARCHIVED
]);

const accommodationService = new AccommodationService({ logger: apiLogger });
const venueService = new VenueService({ logger: apiLogger });
const experienceService = new ExperienceService({ logger: apiLogger });
const discoveryService = new ListingDiscoveryService({ logger: apiLogger });

/**
 * The actor the preview reads with: the guest plus the one permission that lets
 * it load an unpublished row. It is never the owner nor staff, so actor-aware
 * projections (the exact location of an accommodation) stay on the public side.
 */
function createPreviewActor(vertical: ListingPreviewVertical): Actor {
    const guest = createGuestActor();
    const permission = {
        [VerticalEnum.ACCOMMODATION]: PermissionEnum.ACCOMMODATION_VIEW_ALL,
        [VerticalEnum.VENUE]: PermissionEnum.VENUE_VIEW_ALL,
        [VerticalEnum.EXPERIENCE]: PermissionEnum.EXPERIENCE_VIEW_ALL
    }[vertical];
    return { ...guest, permissions: [...guest.permissions, permission] };
}

interface ListingRef {
    readonly vertical: ListingPreviewVertical;
    readonly listingId: string;
}

const whereListing = ({ vertical, listingId }: ListingRef) =>
    and(eq(listingPreviewLinks.entityType, vertical), eq(listingPreviewLinks.entityId, listingId));

type LoadedListing =
    | { readonly vertical: VerticalEnum.ACCOMMODATION; readonly data: Accommodation }
    | { readonly vertical: VerticalEnum.VENUE; readonly data: Venue }
    | { readonly vertical: VerticalEnum.EXPERIENCE; readonly data: Experience };

/** Loads the row for a preview, or `null` when it does not exist or is deleted. */
async function loadListing({ vertical, listingId }: ListingRef): Promise<LoadedListing | null> {
    const actor = createPreviewActor(vertical);
    const service = {
        [VerticalEnum.ACCOMMODATION]: accommodationService,
        [VerticalEnum.VENUE]: venueService,
        [VerticalEnum.EXPERIENCE]: experienceService
    }[vertical];
    const result = await service.getById(actor, listingId);
    if (result.error) {
        const { code, message } = result.error;
        if (code === ServiceErrorCode.NOT_FOUND || code === ServiceErrorCode.GONE) return null;
        throw new ServiceError(code, message);
    }
    if (!result.data || result.data.deletedAt) return null;
    return { vertical, data: result.data } as LoadedListing;
}

/** Whether a listing has a live preview link. Never returns the token. */
export async function getListingPreviewLink(
    input: ListingRef & { readonly now?: Date }
): Promise<ListingPreviewLinkStatus> {
    const [row] = await getDb()
        .select({ expiresAt: listingPreviewLinks.expiresAt })
        .from(listingPreviewLinks)
        .where(
            and(
                whereListing(input),
                isNull(listingPreviewLinks.revokedAt),
                gt(listingPreviewLinks.expiresAt, input.now ?? new Date())
            )
        )
        .limit(1);
    return { active: row !== undefined, expiresAt: row?.expiresAt ?? null };
}

/**
 * Issues the link of a listing, replacing any previous one.
 *
 * @param input.actorId - Who issues it.
 * @param input.now - Issue instant (injected for tests).
 * @returns The raw token (return it once), the listing slug and the expiry.
 * @throws {ServiceError} NOT_FOUND when the listing cannot be previewed.
 */
export async function issueListingPreviewLink(
    input: ListingRef & { readonly actorId: string; readonly now?: Date }
): Promise<{ readonly token: string; readonly slug: string; readonly expiresAt: Date }> {
    const listing = await loadListing(input);
    if (!listing || !PREVIEWABLE_STATUSES.has(String(listing.data.publicationStatus)))
        throw entityNotFoundError({ entityName: 'Listing' });
    const { token, digest } = generateListingPreviewToken();
    const now = input.now ?? new Date();
    const values = {
        tokenDigest: digest,
        issuedById: input.actorId,
        issuedAt: now,
        expiresAt: new Date(now.getTime() + LISTING_PREVIEW_TTL_DAYS * DAY_MS),
        revokedAt: null
    };
    await getDb()
        .insert(listingPreviewLinks)
        .values({ entityType: input.vertical, entityId: input.listingId, ...values })
        .onConflictDoUpdate({
            target: [listingPreviewLinks.entityType, listingPreviewLinks.entityId],
            set: values
        });
    return { token, slug: listing.data.slug, expiresAt: values.expiresAt };
}

/** Revokes the live link of a listing. Idempotent. */
export async function revokeListingPreviewLink(
    input: ListingRef & { readonly now?: Date }
): Promise<{ readonly revoked: boolean }> {
    const rows = await getDb()
        .update(listingPreviewLinks)
        .set({ revokedAt: input.now ?? new Date() })
        .where(and(whereListing(input), isNull(listingPreviewLinks.revokedAt)))
        .returning({ id: listingPreviewLinks.id });
    return { revoked: rows.length > 0 };
}

/**
 * The gallery cap a DRAFT will have once its trial starts. Without it, an owner
 * who never published would see a preview with the cover photo only.
 */
async function readDraftGalleryCap(args: {
    readonly vertical: ListingPreviewVertical;
    readonly ownerId: string;
    readonly publicationStatus: unknown;
}): Promise<number | undefined> {
    if (args.publicationStatus !== PublicationStatusEnum.DRAFT) return undefined;
    const limits = await getListingAccessPorts().preTrialDraftLimits({
        userId: args.ownerId,
        vertical: args.vertical
    });
    const keyByVertical = {
        [VerticalEnum.ACCOMMODATION]: LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL.accommodation,
        [VerticalEnum.VENUE]: LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL.venue,
        [VerticalEnum.EXPERIENCE]: LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL.experience
    };
    return limits.get(keyByVertical[args.vertical]);
}

/**
 * Resolves a raw token to what its page must show.
 *
 * @param input.token - The raw token as it came in the link.
 * @param input.now - Read instant (injected for tests).
 * @returns The public payload of the unpublished listing, only its address when
 *   it was published meanwhile, or `null` for every kind of miss.
 */
export async function readListingPreview(input: {
    readonly token: string;
    readonly now?: Date;
}): Promise<ListingPreviewView | null> {
    if (!ListingPreviewTokenSchema.safeParse(input.token).success) return null;
    const [row] = await getDb()
        .select({
            vertical: listingPreviewLinks.entityType,
            listingId: listingPreviewLinks.entityId
        })
        .from(listingPreviewLinks)
        .where(
            and(
                eq(
                    listingPreviewLinks.tokenDigest,
                    hashListingPreviewToken({ token: input.token }).digest
                ),
                isNull(listingPreviewLinks.revokedAt),
                gt(listingPreviewLinks.expiresAt, input.now ?? new Date())
            )
        )
        .limit(1);
    if (!row) return null;
    const loaded = await loadListing(row);
    if (!loaded) return null;
    const { slug, ownerId, publicationStatus } = loaded.data;
    if (publicationStatus === PublicationStatusEnum.PUBLISHED)
        return { status: 'published', vertical: row.vertical, slug };
    if (!PREVIEWABLE_STATUSES.has(String(publicationStatus))) return null;

    const draftGalleryCap = await readDraftGalleryCap({
        vertical: row.vertical,
        ownerId,
        publicationStatus
    });
    const actor = createPreviewActor(row.vertical);
    // Both preview routes already answer `no-store`, whatever the owner's grants say.
    const detail = { draftGalleryCap, onEffectiveSetFailure: () => undefined };
    // The route's response schema strips each listing to its vertical's public
    // schema and refuses the whole answer when it does not match.
    const base = { status: 'preview', vertical: row.vertical, slug } as const;
    if (loaded.vertical === VerticalEnum.ACCOMMODATION) {
        const [listing, nearby] = await Promise.all([
            buildPublicAccommodationDetail({ accommodation: loaded.data, ...detail }),
            accommodationService.getNearbyPois({ slug }, actor)
        ]);
        return { ...base, listing, nearbyPois: nearby.data ?? [] } as ListingPreviewView;
    }
    const nearbyPois = await discoveryService.getNearbyPois({
        vertical: loaded.vertical,
        params: { slug },
        actor,
        includeUnpublished: true
    });
    if (loaded.vertical === VerticalEnum.VENUE) {
        const listing = await buildPublicVenueDetail({ venue: loaded.data, ...detail });
        return { ...base, listing, nearbyPois } as ListingPreviewView;
    }
    const [listing, departures] = await Promise.all([
        buildPublicExperienceDetail({ experience: loaded.data, ...detail }),
        departureService.listUpcoming(
            { actor, experienceId: row.listingId },
            { includeUnpublished: true }
        )
    ]);
    return {
        ...base,
        listing,
        nearbyPois,
        departures: departures.data?.items ?? []
    } as ListingPreviewView;
}
