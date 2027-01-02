/**
 * Joining, separating and naming the units of a conversion plan (HOS-55, U13.14). Each function
 * answers another plan where nothing of a listing was lost: its unit, its photos and its amenities
 * always have a place. Pure.
 */
import type {
    AccommodationConversionTargetFamily,
    ConversionPlan,
    ConversionPlanAmenity,
    ConversionPlanGroup
} from '@repo/schemas';
import type { ConversionFacts } from './conversion-facts';

/** The plan being edited. */
export interface ConversionDraft {
    readonly plan: ConversionPlan;
    /** The data each listing had when its group was joined to another, by listing. Never sent. */
    readonly remembered: Readonly<Record<string, ConversionPlanGroup>>;
}

/** What every change needs. */
interface DraftInput {
    readonly draft: ConversionDraft;
    readonly facts: ConversionFacts;
}

/** The longest name of a unit. */
const MAX_UNIT_NAME = 60;

const comparable = (name: string): string => name.trim().toLowerCase();

/** The listings with a unit in a group, in the order of the plan. */
export function listingsOfGroup({
    plan,
    groupId
}: {
    readonly plan: ConversionPlan;
    readonly groupId: string;
}): readonly string[] {
    return plan.units.flatMap((unit) =>
        unit.groupId === groupId && unit.sourceListingId ? [unit.sourceListingId] : []
    );
}

/** The data a listing gives to a group: what it had before being joined, or the proposed one. */
function dataOf({
    draft,
    facts,
    listingId,
    groupId
}: DraftInput & { readonly listingId: string; readonly groupId: string }): ConversionPlanGroup {
    const data = draft.remembered[listingId] ?? facts.listings.get(listingId)?.group;
    if (!data) throw new Error('The listing is not part of the plan');
    return withSaleModeOf({
        family: draft.plan.family,
        group: { ...data, id: groupId, sourceListingId: listingId } as ConversionPlanGroup
    });
}

/** Only a hotel sells by the bed. */
function withSaleModeOf({
    family,
    group
}: {
    readonly family: AccommodationConversionTargetFamily;
    readonly group: ConversionPlanGroup;
}): ConversionPlanGroup {
    return family !== 'HOTEL' && group.saleMode === 'BED' ? { ...group, saleMode: 'UNIT' } : group;
}

/** The plan without a cover that is no longer a general photo. */
function withValidCover(plan: ConversionPlan): ConversionPlan {
    const isGeneral = plan.photos.some(
        ({ photoId, destination }) => photoId === plan.coverPhotoId && destination === 'GENERAL'
    );
    return plan.coverPhotoId === null || isGeneral ? plan : { ...plan, coverPhotoId: null };
}

/**
 * Gives a place to everything the plan has to name, and drops what it cannot name. What already has
 * a valid place keeps it.
 *
 * @param input.plan - The plan
 * @param input.facts - What its listings have
 */
export function settlePlan({
    plan,
    facts
}: {
    readonly plan: ConversionPlan;
    readonly facts: ConversionFacts;
}): ConversionPlan {
    const newGroupIds = new Set<string>(plan.groups.map(({ id }) => id));
    const groupOf = new Map(
        plan.units.flatMap(({ sourceListingId, groupId }) =>
            sourceListingId ? [[sourceListingId as string, groupId as string] as const] : []
        )
    );

    const amenityById = new Map(plan.amenities.map((one) => [one.amenityId as string, one]));
    const order = [...new Set([...amenityById.keys(), ...facts.amenities.keys()])];
    const amenities = order.flatMap((amenityId): ConversionPlanAmenity[] => {
        const having = facts.amenities.get(amenityId);
        if (!having) return [];
        const ownGroupIds = [
            ...new Set([...having].map((listingId) => groupOf.get(listingId) ?? ''))
        ].filter((id) => newGroupIds.has(id));
        // Everybody who had it joined a group of the target, which has its own.
        if (ownGroupIds.length === 0) return [];
        const current = amenityById.get(amenityId);
        if (!facts.isExistingTarget) {
            if (current?.scope === 'ALL') return [current];
            if (!current && having.size === facts.listings.size) {
                return [{ scope: 'ALL', amenityId } as ConversionPlanAmenity];
            }
        }
        const kept =
            current?.scope === 'UNIT'
                ? [...new Set(current.groupIds)].filter((id) => newGroupIds.has(id))
                : [];
        const groupIds = kept.length > 0 ? kept : ownGroupIds;
        return [{ scope: 'UNIT', amenityId, groupIds } as ConversionPlanAmenity];
    });

    const photoById = new Map(plan.photos.map((photo) => [photo.photoId as string, photo]));
    const photos = facts.proposal.photos.map((proposed) => {
        if (facts.archivedPhotoIds.has(proposed.photoId)) return proposed;
        const current = photoById.get(proposed.photoId);
        const isPlaced =
            current && (current.destination !== 'GROUP' || newGroupIds.has(current.groupId));
        if (isPlaced) return current;
        const listingId = facts.photos.get(proposed.photoId) ?? facts.targetId;
        const groupId = groupOf.get(listingId) ?? '';
        const goesToGroup = newGroupIds.has(groupId) && proposed.destination === 'GROUP';
        return goesToGroup
            ? { ...proposed, groupId: groupId as typeof proposed.groupId }
            : { destination: 'GENERAL' as const, photoId: proposed.photoId };
    });

    const { existingGroupIds: _previous, ...rest } = plan;
    const existingGroupIds = [...new Set(plan.units.map(({ groupId }) => groupId))].filter(
        (id) => !newGroupIds.has(id)
    );
    return withValidCover({
        ...rest,
        ...(existingGroupIds.length > 0 ? { existingGroupIds } : {}),
        amenities,
        photos
    });
}

/**
 * Takes the unit of a listing to another group, with its photos and its amenities. The units that
 * were added by hand stay in their group while it has a listing, and go along when it is the last.
 *
 * A group the target already has takes only the unit: its data, its amenities and its photos do not
 * change, so the photos go to the general gallery.
 *
 * @param input.listingId - The listing
 * @param input.to - The id of the group, or `null` for one of its own
 * @param input.newId - Makes the id of a new group
 */
export function moveListing({
    draft,
    facts,
    listingId,
    to,
    newId = () => crypto.randomUUID()
}: DraftInput & {
    readonly listingId: string;
    readonly to: string | null;
    readonly newId?: () => string;
}): ConversionDraft {
    const { plan } = draft;
    const moved = plan.units.find(({ sourceListingId }) => sourceListingId === listingId);
    if (!moved || moved.groupId === to) return draft;
    const fromId: string = moved.groupId;
    const from = plan.groups.find(({ id }) => id === fromId);
    const staying = listingsOfGroup({ plan, groupId: fromId }).filter((id) => id !== listingId);
    // Alone in its group already.
    if (to === null && from && staying.length === 0) return draft;

    const toId = to ?? newId();
    const isToNew = to === null || plan.groups.some(({ id }) => id === to);
    const isFromClosed = from !== undefined && staying.length === 0;

    const remembered = { ...draft.remembered };
    if (from?.sourceListingId === listingId) remembered[listingId] = from;
    const next: ConversionDraft = { plan, remembered };

    const groups = plan.groups.flatMap((group): ConversionPlanGroup[] => {
        if (group.id !== fromId) return [group];
        if (isFromClosed) return [];
        const heir = staying[0];
        return group.sourceListingId === listingId && heir
            ? [dataOf({ draft: next, facts, listingId: heir, groupId: fromId })]
            : [group];
    });
    if (to === null) groups.push(dataOf({ draft: next, facts, listingId, groupId: toId }));

    const units = plan.units.map((unit) =>
        unit.groupId === fromId && (unit.sourceListingId === listingId || isFromClosed)
            ? { ...unit, groupId: toId as typeof unit.groupId }
            : unit
    );

    const amenities = plan.amenities.flatMap((amenity): ConversionPlanAmenity[] => {
        if (amenity.scope === 'ALL') return [amenity];
        const having = facts.amenities.get(amenity.amenityId);
        const had = amenity.groupIds.some((id) => id === fromId);
        const isOwn = having?.has(listingId) ?? false;
        const leavesGroup =
            isFromClosed || (isOwn && !staying.some((id) => having?.has(id) ?? false));
        // Leaving a group of the target, which the plan never names, brings its own back.
        const arrives = isToNew && (isFromClosed ? had : isOwn && (had || !from));
        const groupIds = [
            ...amenity.groupIds.filter((id) => id !== fromId || !leavesGroup),
            ...(arrives ? [toId] : [])
        ];
        const unique = [...new Set<string>(groupIds)];
        return unique.length > 0 ? [{ ...amenity, groupIds: unique } as ConversionPlanAmenity] : [];
    });

    const photos = plan.photos.map((photo) => {
        const isOwn = facts.photos.get(photo.photoId) === listingId;
        const follows =
            photo.destination === 'GROUP' && photo.groupId === fromId && (isOwn || isFromClosed);
        const returns = photo.destination === 'GENERAL' && isOwn && !from && isToNew;
        if (!follows && !returns) return photo;
        return isToNew
            ? {
                  destination: 'GROUP' as const,
                  photoId: photo.photoId,
                  groupId: toId as ConversionPlanGroup['id']
              }
            : { destination: 'GENERAL' as const, photoId: photo.photoId };
    });

    return {
        remembered,
        plan: settlePlan({ plan: { ...plan, groups, units, amenities, photos }, facts })
    };
}

/** Takes the data of a group from another of its listings. The one it had is not forgotten. */
export function changeGroupSource({
    draft,
    facts,
    groupId,
    listingId
}: DraftInput & { readonly groupId: string; readonly listingId: string }): ConversionDraft {
    const group = draft.plan.groups.find(({ id }) => id === groupId);
    if (!group || group.sourceListingId === listingId) return draft;
    if (!listingsOfGroup({ plan: draft.plan, groupId }).includes(listingId)) return draft;
    const next: ConversionDraft = {
        plan: draft.plan,
        remembered: { ...draft.remembered, [group.sourceListingId]: group }
    };
    const data = dataOf({ draft: next, facts, listingId, groupId });
    return {
        ...next,
        plan: {
            ...draft.plan,
            groups: draft.plan.groups.map((one) => (one.id === groupId ? data : one))
        }
    };
}

/**
 * Adds a unit no listing stands for, such as a fourth equal cabin. Its name is the one of the group
 * with the first number that is free.
 *
 * @param input.usedNames - Names of units the target already has
 */
export function addUnit({
    plan,
    groupId,
    usedNames = [],
    newId = () => crypto.randomUUID()
}: {
    readonly plan: ConversionPlan;
    readonly groupId: string;
    readonly usedNames?: readonly string[];
    readonly newId?: () => string;
}): ConversionPlan {
    const group = plan.groups.find(({ id }) => id === groupId);
    if (!group) return plan;
    const taken = new Set([...usedNames, ...plan.units.map(({ name }) => name)].map(comparable));
    let name = '';
    for (let number = 2; name === '' || taken.has(comparable(name)); number += 1) {
        const suffix = ` ${number}`;
        const base = [...group.name.trim()].slice(0, MAX_UNIT_NAME - suffix.length).join('');
        name = `${base.trim()}${suffix}`;
    }
    const unit = { id: newId(), groupId, name, sourceListingId: null };
    return { ...plan, units: [...plan.units, unit as ConversionPlan['units'][number]] };
}

/** Removes a unit added by hand. The one of a listing cannot be removed. */
export function removeUnit({
    plan,
    unitId
}: {
    readonly plan: ConversionPlan;
    readonly unitId: string;
}): ConversionPlan {
    return {
        ...plan,
        units: plan.units.filter(({ id, sourceListingId }) => id !== unitId || sourceListingId)
    };
}

/** The groups of a plan as the given category allows them. */
export function groupsForFamily({
    groups,
    family
}: {
    readonly groups: ConversionPlan['groups'];
    readonly family: AccommodationConversionTargetFamily;
}): ConversionPlan['groups'] {
    return groups.map((group) => withSaleModeOf({ family, group }));
}
