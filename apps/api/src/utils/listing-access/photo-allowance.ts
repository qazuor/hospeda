/**
 * The photo allowance of one owned listing (HOS-2495): the cap step 7 enforces,
 * how many gallery photos count toward it, how many approved photos the public
 * page hides, and — when it adds up — where the cap comes from.
 *
 * The cap is read from the SAME ports step 7 reads (the cached effective set,
 * then the pre-trial DRAFT fallback, then 0), so the number the editor shows is
 * the number the server enforces. The breakdown is a fresh fold and may
 * disagree with a cached snapshot; it is then dropped (`null`) and logged, never
 * shown half-right.
 *
 * @module utils/listing-access/photo-allowance
 */
import { accommodationMediaModel, experienceMediaModel, venueMediaModel } from '@repo/db';
import {
    type Accommodation,
    type AccommodationFamily,
    isUnlimitedLimit,
    LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL,
    LimitKeyEnum,
    type ListingPhotoAllowance,
    ModerationStatusEnum,
    PublicationStatusEnum,
    partitionGalleryByCap,
    VerticalEnum
} from '@repo/schemas';
import { foldListingDelta, isPreTrialDraftLimitKey, type SourceGrant } from '@repo/verticals';
import { apiLogger } from '../logger';
import type { ListingPhotoVertical } from './photo-limit';
import { getListingAccessPorts } from './ports';

type Contribution = NonNullable<ListingPhotoAllowance['breakdown']>['contributions'][number];

/** The most rows one gallery read returns (`BaseModelImpl` page cap). */
const GALLERY_READ_PAGE_SIZE = 200;

/** Visible non-featured rows of a listing, in `sort_order`, any moderation state. */
async function readGallery({
    vertical,
    listingId
}: {
    readonly vertical: ListingPhotoVertical;
    readonly listingId: string;
}): Promise<{
    readonly used: number;
    readonly rows: readonly { readonly moderationState: string }[];
}> {
    const filter = {
        state: 'visible',
        isFeatured: false,
        pageSize: GALLERY_READ_PAGE_SIZE
    } as const;
    const { items, total } =
        vertical === VerticalEnum.VENUE
            ? await venueMediaModel.findByVenue({ venueId: listingId, ...filter })
            : vertical === VerticalEnum.EXPERIENCE
              ? await experienceMediaModel.findByExperience({ experienceId: listingId, ...filter })
              : await accommodationMediaModel.findByAccommodation({
                    accommodationId: listingId,
                    owner: 'listing',
                    ...filter
                });
    return { used: total, rows: items };
}

/**
 * What the listing's own `LISTING` add-ons grant of the photo key (HOS-2669). A failed read is
 * logged and answers no grants: the editor then shows the owner's cap, never a higher one.
 */
async function readListingGrants({
    vertical,
    listingId,
    ownerId,
    key
}: {
    readonly vertical: ListingPhotoVertical;
    readonly listingId: string;
    readonly ownerId: string;
    readonly key: string;
}): Promise<readonly SourceGrant[]> {
    try {
        return await getListingAccessPorts().listingLimitDelta({
            userId: ownerId,
            vertical,
            listingId,
            key
        });
    } catch (error) {
        apiLogger.warn(
            { vertical, listingId, error: String(error) },
            'Photo allowance could not read the per-listing add-on grants'
        );
        return [];
    }
}

/** The cap step 7 would use for a gallery write on this listing, and its source. */
async function readCap({
    vertical,
    ownerId,
    publicationStatus,
    key,
    listingGrants
}: {
    readonly vertical: ListingPhotoVertical;
    readonly ownerId: string;
    readonly publicationStatus: PublicationStatusEnum | null;
    readonly key: string;
    readonly listingGrants: readonly SourceGrant[];
}): Promise<{ readonly raw: number; readonly source: ListingPhotoAllowance['source'] }> {
    const ports = getListingAccessPorts();
    const effective = await ports.effectiveSet({ userId: ownerId, vertical });
    const fromSet = foldListingDelta({
        key,
        base: effective.limits.get({ key, userId: ownerId, vertical }),
        deltas: listingGrants
    });
    if (fromSet !== undefined) return { raw: fromSet, source: 'EFFECTIVE_SET' };
    if (
        publicationStatus === PublicationStatusEnum.DRAFT &&
        isPreTrialDraftLimitKey({ vertical, key })
    ) {
        const draft = (await ports.preTrialDraftLimits({ userId: ownerId, vertical })).get(key);
        if (draft !== undefined) return { raw: draft, source: 'PRE_TRIAL_DRAFT' };
    }
    return { raw: 0, source: 'EFFECTIVE_SET' };
}

/**
 * Reads the cap of one photo key of a listing, the one step 7 uses: always its OWNER's, whoever is
 * uploading (HOS-55). A write that judges the cap again under its lock reads it here BEFORE
 * opening the transaction, so that several uploads at once never wait for a second connection.
 *
 * @param input.vertical - The listing vertical.
 * @param input.listingId - The listing id.
 * @param input.key - The limit key.
 * @returns The cap; `0` when the listing does not exist or the plan does not grant the key.
 */
export async function readListingPhotoCap({
    vertical,
    listingId,
    key
}: {
    readonly vertical: ListingPhotoVertical;
    readonly listingId: string;
    readonly key: string;
}): Promise<number> {
    const { facts, ownerId } = await getListingAccessPorts().loadFacts({ vertical, listingId });
    if (!facts || !ownerId) return 0;
    const listingGrants = await readListingGrants({ vertical, listingId, ownerId, key });
    const { raw } = await readCap({
        vertical,
        ownerId,
        publicationStatus: facts.publicationStatus,
        key,
        listingGrants
    });
    return raw;
}

/**
 * Reads the gallery cap the service judges again under the lock of a complex or hotel (HOS-55).
 *
 * @param input.listing - The listing the photo is added to.
 * @returns The cap; `undefined` for a common listing, whose cap only step 7 judges.
 */
export async function readMultiUnitGalleryLimits({
    listing
}: {
    readonly listing: Pick<Accommodation, 'id'>;
}): Promise<{ readonly maxPhotos: number } | undefined> {
    // TYPE-WORKAROUND: the row carries `family`, which the entity schema does not declare yet.
    const { family = 'SINGLE' } = listing as { readonly family?: AccommodationFamily };
    if (family === 'SINGLE') return undefined;
    return {
        maxPhotos: await readListingPhotoCap({
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: listing.id,
            key: LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION
        })
    };
}

/**
 * Reads the cap a restore of an archived photo is judged against (HOS-55): only the photo of a
 * unit group has one, the same an upload to its group reads.
 *
 * @param input.accommodationId - The listing
 * @param input.mediaId - The photo being restored
 * @returns The cap; `undefined` for any other photo, whose restore has none.
 */
export async function readUnitPhotoRestoreLimit({
    accommodationId,
    mediaId
}: {
    readonly accommodationId: string;
    readonly mediaId: string;
}): Promise<{ readonly maxUnitPhotos: number } | undefined> {
    // Only a complex or hotel has unit groups: a common listing reads nothing more.
    const { facts } = await getListingAccessPorts().loadFacts({
        vertical: VerticalEnum.ACCOMMODATION,
        listingId: accommodationId
    });
    if ((facts?.family ?? 'SINGLE') === 'SINGLE') return undefined;
    // TYPE-WORKAROUND: the row carries `unitGroupId`, which the entity schema does not declare.
    const photo = (await accommodationMediaModel.findById(mediaId)) as {
        readonly accommodationId: string;
        readonly unitGroupId?: string | null;
    } | null;
    if (!photo?.unitGroupId || photo.accommodationId !== accommodationId) return undefined;
    return {
        maxUnitPhotos: await readListingPhotoCap({
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: accommodationId,
            key: LimitKeyEnum.MAX_PHOTOS_PER_UNIT
        })
    };
}

/** Whether the contributions add up to the cap step 7 reads (AC-5). */
function addsUp({
    contributions,
    total,
    raw
}: {
    readonly contributions: readonly Contribution[];
    readonly total: number;
    readonly raw: number;
}): boolean {
    if (isUnlimitedLimit({ value: raw })) {
        return (
            isUnlimitedLimit({ value: total }) &&
            contributions.some(({ value }) => value === 'unlimited')
        );
    }
    if (total !== raw) return false;
    if (contributions.some(({ value }) => value === 'unlimited')) return false;
    const sum = contributions.reduce(
        (acc, { value }) => acc + (typeof value === 'number' ? value : 0),
        0
    );
    return sum === raw;
}

/** Adds the listing's own add-on grants to the `ADDON` contribution (HOS-2669). */
function withListingGrants({
    contributions,
    listingGrants
}: {
    readonly contributions: readonly Contribution[];
    readonly listingGrants: readonly SourceGrant[];
}): readonly Contribution[] {
    const grants = listingGrants.filter(({ value }) => value !== 0);
    if (grants.length === 0) return contributions;
    const own = grants.reduce((sum, { value }) => sum + value, 0);
    const existing = contributions.find(({ kind }) => kind === 'ADDON');
    const ownValue = isUnlimitedLimit({ value: own }) ? 'unlimited' : own;
    const merged: Contribution = {
        kind: 'ADDON',
        sources: (existing?.sources ?? 0) + grants.length,
        value:
            existing?.value === 'unlimited' || ownValue === 'unlimited'
                ? 'unlimited'
                : (existing?.value ?? 0) + (ownValue as number)
    };
    const order = ['PLAN', 'TRIAL', 'COURTESY', 'PERMANENT_GRANT', 'ADDON', 'BASE'];
    return [...contributions.filter(({ kind }) => kind !== 'ADDON'), merged].sort(
        (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)
    );
}

/** The breakdown of the cap, or `null` when it does not add up or cannot be read. */
async function readBreakdown({
    vertical,
    listingId,
    ownerId,
    key,
    raw,
    source,
    listingGrants
}: {
    readonly vertical: ListingPhotoVertical;
    readonly listingId: string;
    readonly ownerId: string;
    readonly key: ListingPhotoAllowance['limitKey'];
    readonly raw: number;
    readonly source: ListingPhotoAllowance['source'];
    readonly listingGrants: readonly SourceGrant[];
}): Promise<ListingPhotoAllowance['breakdown']> {
    if (source === 'PRE_TRIAL_DRAFT') {
        if (raw <= 0) return { contributions: [] };
        return {
            contributions: [
                {
                    kind: 'PRE_TRIAL_DRAFT',
                    value: isUnlimitedLimit({ value: raw }) ? 'unlimited' : raw,
                    sources: 1
                }
            ]
        };
    }
    try {
        const breakdowns = await getListingAccessPorts().limitBreakdown({
            userId: ownerId,
            vertical,
            keys: [key]
        });
        const breakdown = breakdowns.get(key);
        const total = foldListingDelta({
            key,
            base: breakdown?.total ?? 0,
            deltas: listingGrants
        }) as number;
        const contributions = withListingGrants({
            contributions: breakdown?.contributions ?? [],
            listingGrants
        });
        if (addsUp({ contributions, total, raw })) return { contributions: [...contributions] };
        apiLogger.warn(
            { vertical, listingId, cap: raw, breakdownTotal: total },
            'Photo allowance breakdown disagrees with the enforced cap'
        );
        return null;
    } catch (error) {
        apiLogger.warn(
            { vertical, listingId, cap: raw, error: String(error) },
            'Photo allowance breakdown could not be resolved'
        );
        return null;
    }
}

/**
 * Resolves the photo allowance of one listing for its owner's editor.
 *
 * @param input.vertical - The listing vertical.
 * @param input.listingId - The listing id (access already verified by the route).
 * @param input.ownerId - The listing owner: the subject step 7 reads.
 * @param input.publicationStatus - The listing status (DRAFT enables the pre-trial fallback).
 * @returns The allowance, shaped as `ListingPhotoAllowanceSchema`.
 */
export async function resolveListingPhotoAllowance({
    vertical,
    listingId,
    ownerId,
    publicationStatus
}: {
    readonly vertical: ListingPhotoVertical;
    readonly listingId: string;
    readonly ownerId: string;
    readonly publicationStatus: PublicationStatusEnum | null;
}): Promise<ListingPhotoAllowance> {
    const limitKey = LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL[vertical];
    const listingGrants = await readListingGrants({
        vertical,
        listingId,
        ownerId,
        key: limitKey
    });
    const [{ raw, source }, gallery] = await Promise.all([
        readCap({ vertical, ownerId, publicationStatus, key: limitKey, listingGrants }),
        readGallery({ vertical, listingId })
    ]);
    const unlimited = isUnlimitedLimit({ value: raw });
    const finiteCap = unlimited ? null : Math.max(raw, 0);
    const approved = gallery.rows.filter(
        ({ moderationState }) => moderationState === ModerationStatusEnum.APPROVED
    );
    const hiddenCount = partitionGalleryByCap({ items: approved, cap: finiteCap }).hidden.length;
    const breakdown = await readBreakdown({
        vertical,
        listingId,
        ownerId,
        key: limitKey,
        raw,
        source,
        listingGrants
    });
    const common = {
        limitKey,
        source,
        used: gallery.used,
        hiddenCount,
        breakdown
    } as const;
    if (finiteCap === null) {
        return { ...common, status: 'UNLIMITED', cap: null, coverAllowed: true };
    }
    if (finiteCap === 0) {
        return { ...common, status: 'NONE', cap: 0, coverAllowed: false };
    }
    return { ...common, status: 'LIMITED', cap: finiteCap, coverAllowed: true };
}
