import {
    EntitlementKeyEnum,
    LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL,
    LISTING_SECTIONS,
    partitionGalleryByCap,
    REVIEW_RULES,
    VENUE_RESERVATION_KIND_BY_BUSINESS_LINE,
    VerticalEnum
} from '@repo/schemas';
import {
    foldListingDelta,
    type RehydratedEffectiveSet,
    rehydrateEffectiveSet,
    resolveListingSections,
    resolvePublicBusinessLines,
    type SourceGrant
} from '@repo/verticals';
import { incrementDomainCounter } from '../middlewares/metrics';
import { getListingAccessPorts } from './listing-access/ports';
import { apiLogger } from './logger';

type ListingRecord = Record<string, unknown> & {
    readonly id: string;
    readonly ownerId: string;
    readonly businessLines?: readonly string[] | null;
    readonly type?: string;
};

const VERTICALS = {
    venue: VerticalEnum.VENUE,
    experience: VerticalEnum.EXPERIENCE,
    accommodation: VerticalEnum.ACCOMMODATION
} as const;
/** Verticals whose public payload the catalog projects. */
export type PublicVertical = keyof typeof VERTICALS;

/**
 * Projects nested menu-section and item shapes using the menu traits. These
 * nested fields describe content shape; section response field names come
 * from the catalog metadata below.
 */
function projectVenueMenuTraits(
    listing: Record<string, unknown>,
    states: ReadonlyMap<
        string,
        { readonly state: string; readonly traits: ReadonlyMap<string, string> }
    >
): Record<string, unknown> {
    const menu = states.get('menu');
    const sectionsField = (
        LISTING_SECTIONS.venue as readonly {
            readonly id: string;
            readonly readOnlyFields?: readonly string[];
        }[]
    )
        .find(({ id }) => id === 'menu')
        ?.readOnlyFields?.at(-1);
    if (!sectionsField) return listing;
    const sections = listing[sectionsField];
    if (menu?.state !== 'available' || !Array.isArray(sections)) return listing;
    const keepPhotos = menu.traits.get('itemPhotos') === 'available';
    const keepTranslations = menu.traits.get('translations') === 'available';
    const projectTranslation = (entity: Record<string, unknown>) =>
        keepTranslations ? entity : { ...entity, nameI18n: null, descriptionI18n: null };
    return {
        ...listing,
        [sectionsField]: sections.map((rawSection) => {
            const section = projectTranslation(rawSection as Record<string, unknown>);
            const items = Array.isArray(section.items) ? section.items : [];
            return {
                ...section,
                items: items.map((rawItem) => {
                    const { photoPublicId: _photoPublicId, ...rest } = rawItem as Record<
                        string,
                        unknown
                    >;
                    const withPhoto = keepPhotos
                        ? rest
                        : { ...rest, photoUrl: null, photoAlt: null };
                    return projectTranslation(withPhoto);
                })
            };
        })
    };
}

/**
 * Filters weekly agenda entries while the recurrence trait is unavailable.
 * The section id and response field are read from the catalog so this projector
 * keeps no response-field inventory of its own. Stored rows are never changed.
 */
export function projectVenueEventTraits(
    listing: Record<string, unknown>,
    states: ReadonlyMap<
        string,
        { readonly state: string; readonly traits: ReadonlyMap<string, string> }
    >
): Record<string, unknown> {
    const section = (
        LISTING_SECTIONS.venue as readonly {
            readonly id: string;
            readonly readOnlyFields?: readonly string[];
            readonly traits?: readonly { readonly id: string }[];
        }[]
    ).find((candidate) => candidate.traits?.some(({ id }) => id === 'recurrence'));
    const eventsField = section?.readOnlyFields?.[0];
    if (!section || !eventsField) return listing;
    const state = states.get(section.id);
    const events = listing[eventsField];
    if (
        state?.state !== 'available' ||
        state.traits.get('recurrence') === 'available' ||
        !Array.isArray(events)
    ) {
        return listing;
    }
    const visible = events.filter(
        (event) => (event as Record<string, unknown>).recurrence !== 'weekly'
    );
    if (visible.length > 0) return { ...listing, [eventsField]: visible };
    const projected = { ...listing };
    delete projected[eventsField];
    return projected;
}

/**
 * Removes from a `policies` object the keys owned by an unavailable section
 * (HOS-2060, `policyKeys`). Anything that is not a plain object passes through.
 */
function stripPolicyKeys(value: unknown, keys: ReadonlySet<string>): unknown {
    if (keys.size === 0 || value === null || typeof value !== 'object' || Array.isArray(value)) {
        return value;
    }
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).filter(([key]) => !keys.has(key))
    );
}

/**
 * Empties, inside a nested `media` object, the keys a catalog field removal also
 * covers (HOS-2258). A trait declares `fields: ['videos']` at the top level, but
 * the read model repeats the value as `media.videos`; without this the video
 * would leave through the nested copy. The key stays and becomes `[]`, the same
 * shape the accommodation projection has always published, so a consumer that
 * reads `media.videos` keeps getting an array. Anything that is not a plain
 * object passes through.
 */
function emptyNestedMediaFields(value: unknown, removed: ReadonlySet<string>): unknown {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
            key,
            removed.has(key) && Array.isArray(entry) ? [] : entry
        ])
    );
}

/** Removes every catalog field whose section or trait is not available. */
export function projectPublicListing<T extends Record<string, unknown>>(args: {
    readonly vertical: PublicVertical;
    readonly listing: T;
    readonly states: ReadonlyMap<
        string,
        { readonly state: string; readonly traits: ReadonlyMap<string, string> }
    >;
}): T {
    const removed = new Set<string>();
    const removedPolicyKeys = new Set<string>();
    for (const section of LISTING_SECTIONS[args.vertical] as readonly {
        readonly id: string;
        readonly fields: readonly string[];
        readonly readOnlyFields?: readonly string[];
        readonly policyKeys?: readonly string[];
        readonly traits?: readonly { readonly id: string; readonly fields?: readonly string[] }[];
    }[]) {
        const state = args.states.get(section.id);
        if (state?.state !== 'available') {
            for (const field of section.fields) removed.add(field);
            for (const key of section.policyKeys ?? []) removedPolicyKeys.add(key);
            for (const field of section.readOnlyFields ?? []) removed.add(field);
            for (const trait of section.traits ?? []) {
                for (const field of trait.fields ?? []) removed.add(field);
            }
            continue;
        }
        for (const trait of section.traits ?? []) {
            if (state.traits.get(trait.id) !== 'available')
                for (const field of trait.fields ?? []) removed.add(field);
        }
    }
    const projected = Object.fromEntries(
        Object.entries(args.listing)
            .map(([key, value]): [string, unknown] => {
                if (key === 'policies') return [key, stripPolicyKeys(value, removedPolicyKeys)];
                if (key === 'media') return [key, emptyNestedMediaFields(value, removed)];
                return [key, value];
            })
            .filter(([key, value]) => {
                if (removed.has(key)) return false;
                return !(
                    args.vertical === 'experience' &&
                    key === 'meetingPointDirections' &&
                    Array.isArray(value) &&
                    value.length === 0
                );
            })
    );
    if (args.vertical === 'venue') {
        const withMenuTraits = projectVenueMenuTraits(projected, args.states);
        return projectVenueEventTraits(withMenuTraits, args.states) as T;
    }
    return projected as T;
}

/**
 * Trims the public gallery of one projected listing to its owner's effective
 * photo cap (HOS-2495, D-13/D-14). `media.gallery` is the composed public
 * gallery (approved, visible, non-featured, `sort_order`): its first N items are
 * shown and the rest hidden, without touching any row. `featuredImage` is never
 * touched. A key absent from the set reads as 0 (cover only), which is also what
 * a failed lookup yields through {@link deniedSet} (AC-22).
 *
 * @param args.vertical - The listing vertical.
 * @param args.listing - The projected public listing.
 * @param args.effective - The owner's effective set, already read for the page.
 * @param args.listingGrants - What the listing's own `LISTING` add-ons grant of the photo key
 *   (HOS-2669); folded onto the owner's cap for this listing only.
 * @returns The listing with `media.gallery` trimmed, or unchanged when it has none.
 */
export function trimPublicGallery<T extends Record<string, unknown>>(args: {
    readonly vertical: PublicVertical;
    readonly listing: T;
    readonly ownerId: string;
    readonly effective: RehydratedEffectiveSet;
    readonly listingGrants?: readonly SourceGrant[];
}): T {
    const media = args.listing.media;
    if (media === null || typeof media !== 'object' || Array.isArray(media)) return args.listing;
    const gallery = (media as Record<string, unknown>).gallery;
    if (!Array.isArray(gallery)) return args.listing;
    const key = LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL[args.vertical];
    const cap =
        foldListingDelta({
            key,
            base: args.effective.limits.get({
                key,
                userId: args.ownerId,
                vertical: VERTICALS[args.vertical]
            }),
            deltas: args.listingGrants ?? []
        }) ?? 0;
    return {
        ...args.listing,
        media: { ...media, gallery: partitionGalleryByCap({ items: gallery, cap }).shown }
    };
}

/** The effective set of an owner that holds nothing: every section keyed by an entitlement is `locked`. */
export function deniedSet(userId: string, vertical: PublicVertical): RehydratedEffectiveSet {
    return rehydrateEffectiveSet({
        version: 1,
        userId,
        vertical: VERTICALS[vertical],
        hasLiveNonTrialTitle: false,
        inheritsTouristVip: false,
        entries: []
    });
}

/**
 * Reads one effective set per distinct owner (the N+1 guard of every public page).
 * A lookup that fails is logged and answered with {@link deniedSet}, so a failure
 * hides paid content instead of leaking it.
 *
 * @param args.previewSet - Only the preview of a DRAFT passes it (HOS-354): the set its
 *   owner will hold once the trial starts, used instead of the current one.
 */
export async function readOwnerEffectiveSets(args: {
    readonly previewSet?: RehydratedEffectiveSet;
    readonly vertical: PublicVertical;
    readonly ownerIds: readonly string[];
    readonly onEffectiveSetFailure?: () => void;
}): Promise<Map<string, RehydratedEffectiveSet>> {
    const owners = [...new Set(args.ownerIds)];
    const effectiveByOwner = new Map<string, RehydratedEffectiveSet>();
    await Promise.all(
        owners.map(async (userId) => {
            if (args.previewSet?.userId === userId) {
                effectiveByOwner.set(userId, args.previewSet);
                return;
            }
            try {
                effectiveByOwner.set(
                    userId,
                    await getListingAccessPorts().effectiveSet({
                        userId,
                        vertical: VERTICALS[args.vertical]
                    })
                );
            } catch {
                args.onEffectiveSetFailure?.();
                apiLogger.warn(
                    { userId, vertical: VERTICALS[args.vertical] },
                    'Effective set lookup failed for public listing'
                );
                effectiveByOwner.set(userId, deniedSet(userId, args.vertical));
            }
        })
    );
    return effectiveByOwner;
}

/**
 * Reads, once per distinct owner, what each listing's own `LISTING` add-ons grant of the photo
 * key (HOS-2669). A failed read is logged and answered with no grants: the gallery then keeps
 * the owner's cap, so a failure hides paid content instead of leaking it.
 *
 * @returns The grants by listing id, across every owner of the page.
 */
export async function readOwnerListingPhotoGrants(args: {
    readonly vertical: PublicVertical;
    readonly ownerIds: readonly string[];
}): Promise<ReadonlyMap<string, readonly SourceGrant[]>> {
    const grants = new Map<string, readonly SourceGrant[]>();
    await Promise.all(
        [...new Set(args.ownerIds)].map(async (userId) => {
            try {
                const byListing = await getListingAccessPorts().ownerListingLimitDeltas({
                    userId,
                    vertical: VERTICALS[args.vertical],
                    key: LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL[args.vertical]
                });
                for (const [listingId, listingGrants] of byListing)
                    grants.set(listingId, listingGrants);
            } catch {
                apiLogger.warn(
                    { userId, vertical: VERTICALS[args.vertical] },
                    'Per-listing photo grants lookup failed for public listing'
                );
            }
        })
    );
    return grants;
}

/** Resolve and project one public page, reading one effective set per distinct owner. */
export async function projectPublicListings<T extends ListingRecord>(args: {
    readonly vertical: Exclude<PublicVertical, 'accommodation'>;
    readonly listings: readonly T[];
    readonly onEffectiveSetFailure?: () => void;
    /** See {@link readOwnerEffectiveSets}. Public reads never pass it. */
    readonly previewSet?: RehydratedEffectiveSet;
}): Promise<T[]> {
    const effectiveByOwner = await readOwnerEffectiveSets({
        vertical: args.vertical,
        previewSet: args.previewSet,
        ownerIds: args.listings.map((listing) => listing.ownerId),
        onEffectiveSetFailure: args.onEffectiveSetFailure
    });
    const listingGrants = await readOwnerListingPhotoGrants({
        vertical: args.vertical,
        ownerIds: args.listings.map((listing) => listing.ownerId)
    });
    return args.listings.map((listing) => {
        const businessLines = resolvePublicBusinessLines({
            vertical: args.vertical,
            type: listing.type ?? '',
            businessLines: listing.businessLines
        });
        if (!listing.businessLines?.length) {
            apiLogger.error(
                { vertical: args.vertical, id: listing.id, type: listing.type ?? null },
                'Listing has no business lines; applying type preselection for public projection'
            );
            incrementDomainCounter('listing_empty_business_lines_total', 'failure');
        }
        const effective =
            effectiveByOwner.get(listing.ownerId) ?? deniedSet(listing.ownerId, args.vertical);
        const resolved = resolveListingSections({
            vertical: args.vertical,
            businessLines,
            effective,
            userId: listing.ownerId
        });
        const projected = trimPublicGallery({
            vertical: args.vertical,
            listing: projectPublicListing({
                vertical: args.vertical,
                listing,
                states: resolved.sections
            }),
            ownerId: listing.ownerId,
            effective,
            listingGrants: listingGrants.get(listing.id)
        });
        if (args.vertical === 'experience') {
            const meetingPoint = resolved.sections.get('meetingPoint');
            return {
                ...projected,
                meetingPointDirectionsEnabled:
                    meetingPoint?.traits.get('directions') === 'available'
            } as T;
        }
        // HOS-1849 / 4.5: `multiLine` is the same resolved fact the owner's
        // `sectionStates` route already exposes. It travels with the public
        // listing so the web never re-derives it from business lines.
        // HOS-1866 / 6.6: `reviewSectionStates` publishes only the sections a
        // review dimension is bound to, so the web can decide which dimensions
        // to offer without comparing business lines (G-FAC-03).
        const reservationsPlan = resolved.sections.get('reservations')?.state === 'available';
        // HOS-2277 / HOS-2278: the `birthday` section is `available` exactly when the
        // owner's plan has `venue_group_reservations` (and the lines offer it).
        const groupPlan = resolved.sections.get('birthday')?.state === 'available';
        // HOS-2266: whether the owner's plan holds `venue_event_notifications`. Read from the
        // effective set this projector ALREADY loaded (no second lookup per owner), the same
        // read `probeEffectiveKeys` does. A failed lookup came back as `deniedSet`, so it is false.
        const notificationsPlan =
            (effective.entitlements.get({
                key: EntitlementKeyEnum.VENUE_EVENT_NOTIFICATIONS,
                userId: listing.ownerId,
                vertical: VERTICALS[args.vertical]
            }) ?? 0) > 0;
        const result = projectVenueDimensionRatings(
            {
                ...projected,
                multiLine: resolved.multiLine,
                reviewSectionStates: projectVenueReviewSectionStates(resolved.sections),
                // HOS-2275: the plan half of "can the public book here". It is a bare
                // boolean (never the plan, never the key) and is narrowed again by
                // `withReservationsSwitch`, which adds the owner's own on/off switch.
                reservationsEnabled: reservationsPlan,
                // The kinds the booking form may offer, from the same lines the section reads.
                reservationKinds: reservationsPlan
                    ? businessLines.flatMap((line) =>
                          line in VENUE_RESERVATION_KIND_BY_BUSINESS_LINE
                              ? [
                                    VENUE_RESERVATION_KIND_BY_BUSINESS_LINE[
                                        line as keyof typeof VENUE_RESERVATION_KIND_BY_BUSINESS_LINE
                                    ]
                                ]
                              : []
                      )
                    : [],
                // HOS-2277: the plan half of "can the booking form offer a group"; the
                // venue's own `allows_groups` is added by `withReservationsSwitch`.
                groupReservationsEnabled: reservationsPlan && groupPlan,
                // HOS-2266: the "Seguir" / "Avisame" buttons. A bare boolean (never the plan,
                // never the key), the same mechanism as `reservationsEnabled`. The endpoints
                // re-check the gate on every follow, so a stale cached true is harmless.
                notificationsEnabled: notificationsPlan,
                // HOS-2278: always `null` here. `withReservationsSwitch` fills it, and
                // only for the listings registered below.
                birthdayBenefit: null
            },
            resolved.sections
        ) as T;
        if (groupPlan) BIRTHDAY_PLAN_HALF.add(result);
        return result;
    });
}

/**
 * The projected venues whose owner's plan holds the birthday benefit (HOS-2278).
 *
 * A WeakSet, not a payload field: a flag in the payload would travel to every
 * public venue endpoint that does not go through `withReservationsSwitch`, and
 * "this owner has the group key" must never be published. The switch asks
 * {@link hasBirthdayPlanHalf} about the very object the projector returned; a
 * copy that lost its identity is simply not a candidate (fail closed).
 */
const BIRTHDAY_PLAN_HALF = new WeakSet<object>();

/**
 * Whether the projector found the owner's plan holding the birthday benefit for
 * this projected venue.
 *
 * @param params.item - An object returned by `projectPublicListings`, unchanged.
 */
export function hasBirthdayPlanHalf({ item }: { readonly item: object }): boolean {
    return BIRTHDAY_PLAN_HALF.has(item);
}

/**
 * Publishes the state of only the sections a review dimension is bound to
 * (HOS-1866 / 6.6).
 *
 * `locked` is published as `available`: a tourist who reached the listing may
 * have eaten there even when the owner's current plan does not grant the menu,
 * and the public, cacheable page must not reveal the owner's plan (DEC-FAC-072).
 * `absent` is the only state that changes with the business lines, which is the
 * only reason the detail-page cache is purged — so publishing anything else
 * would leave a stale value behind a plan change.
 *
 * @param states - The resolver's section states for this listing.
 * @returns One `{ state }` entry per bound section, `absent` or `available`.
 */
export function projectVenueReviewSectionStates(
    states: ReadonlyMap<string, { readonly state: string }>
): Partial<Record<string, { readonly state: 'absent' | 'available' }>> {
    const projected: Record<string, { readonly state: 'absent' | 'available' }> = {};
    for (const dimension of REVIEW_RULES.venue.dimensions) {
        if (!('boundSection' in dimension)) continue;
        const state = states.get(dimension.boundSection)?.state;
        if (!state) continue;
        projected[dimension.boundSection] = {
            state: state === 'absent' ? 'absent' : 'available'
        };
    }
    return projected;
}

/** Hide persisted dimension aggregates when the dimension's section is absent. */
export function projectVenueDimensionRatings<T extends Record<string, unknown>>(
    listing: T,
    states: ReadonlyMap<
        string,
        { readonly state: string; readonly traits: ReadonlyMap<string, string> }
    >
): T {
    const rating = listing.rating;
    if (!rating || typeof rating !== 'object' || Array.isArray(rating)) return listing;
    const next = { ...(rating as Record<string, unknown>) };
    for (const dimension of REVIEW_RULES.venue.dimensions) {
        if ('boundSection' in dimension && states.get(dimension.boundSection)?.state === 'absent') {
            delete next[dimension.id];
        }
    }
    return { ...listing, rating: next } as T;
}
