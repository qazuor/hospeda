/**
 * Opens a saved plan over the listings as they are now (HOS-55, U13.14). Pure.
 */
import { type ConversionPlan, ConversionPlanSchema } from '@repo/schemas';
import type { ConversionFacts } from './conversion-facts';
import { type ConversionDraft, moveListing, settlePlan } from './plan-groups';

/** What the editor starts from. */
export interface OpenedPlan {
    readonly draft: ConversionDraft;
    /**
     * `proposal`: nothing was saved yet. `saved`: the saved plan, as it is. `adjusted`: the saved
     * plan, where what the listings no longer have, or have since, was fixed. `discarded`: the saved
     * one cannot be read and the proposal took its place.
     */
    readonly origin: 'proposal' | 'saved' | 'adjusted' | 'discarded';
}

/** What the listings have that the proposal does not tell. */
export interface FitInput {
    readonly saved: Readonly<Record<string, unknown>> | null;
    readonly facts: ConversionFacts;
    /** The groups of a target that already is a complex or hotel. */
    readonly existingGroupIds: ReadonlySet<string>;
    /** Every feature of the listings. */
    readonly featureIds: ReadonlySet<string>;
    /** The photos that can be a cover. */
    readonly approvedPhotoIds: ReadonlySet<string>;
    /** What the groups had on the screen, for a listing that has to get its own again. */
    readonly remembered?: ConversionDraft['remembered'];
}

/** Whether two plans say the same. The database does not keep the order of the keys, the schema does. */
export function isSamePlan(a: unknown, b: unknown): boolean {
    const [left, right] = [ConversionPlanSchema.safeParse(a), ConversionPlanSchema.safeParse(b)];
    return (
        left.success && right.success && JSON.stringify(left.data) === JSON.stringify(right.data)
    );
}

/** Gives the saved plan what the listings have now, without touching the rest. */
export function openPlan({
    saved,
    facts,
    existingGroupIds,
    featureIds,
    approvedPhotoIds,
    remembered = {}
}: FitInput): OpenedPlan {
    const proposed: ConversionDraft = { plan: facts.proposal, remembered: {} };
    if (saved === null) return { draft: proposed, origin: 'proposal' };
    const parsed = ConversionPlanSchema.safeParse(saved);
    if (!parsed.success) return { draft: proposed, origin: 'discarded' };

    const { proposal } = facts;
    const before = parsed.data;
    const sources = before.units.flatMap(({ sourceListingId }) => sourceListingId ?? []);
    const isSameListings =
        sources.length === facts.listings.size && sources.every((id) => facts.listings.has(id));
    // The listings of a conversion do not change: a plan about others is of something else.
    if (!isSameListings) return { draft: proposed, origin: 'discarded' };

    let plan: ConversionPlan = {
        ...before,
        ...(facts.isExistingTarget
            ? {
                  family: proposal.family,
                  type: proposal.type,
                  unitNoun: proposal.unitNoun,
                  texts: proposal.texts,
                  units: before.units.filter(({ sourceListingId }) => sourceListingId !== null)
              }
            : {}),
        addedFeatureIds: facts.isExistingTarget
            ? []
            : before.addedFeatureIds.filter((id) => featureIds.has(id)),
        coverPhotoId:
            !facts.isExistingTarget &&
            before.coverPhotoId !== null &&
            approvedPhotoIds.has(before.coverPhotoId)
                ? before.coverPhotoId
                : null
    };
    let draft: ConversionDraft = { plan, remembered };
    const newGroupIds = new Set<string>(plan.groups.map(({ id }) => id));
    for (const { groupId, sourceListingId } of plan.units) {
        const isGone = !newGroupIds.has(groupId) && !existingGroupIds.has(groupId);
        if (isGone && sourceListingId) {
            draft = moveListing({ draft, facts, listingId: sourceListingId, to: null });
        }
    }
    plan = settlePlan({ plan: draft.plan, facts });
    return {
        draft: { ...draft, plan },
        origin:
            JSON.stringify(ConversionPlanSchema.safeParse(plan).data) === JSON.stringify(before)
                ? 'saved'
                : 'adjusted'
    };
}

/** A plan being edited, over what the listings have now. */
export interface RefittedPlan {
    readonly draft: ConversionDraft;
    /** `false` when the listings gave no reason to touch the plan. */
    readonly isChanged: boolean;
    /** Photos and amenities the screen did not show before, or that another listing has now. */
    readonly newIds: ReadonlySet<string>;
    /** Whether the chosen cover cannot be one any more. */
    readonly isCoverLost: boolean;
}

/**
 * Adjusts a plan somebody is editing to what the listings have now. What was written stays.
 *
 * @param input.draft - The plan as it is on the screen
 * @param input.before - What the screen knew of the listings
 * @returns `null` when the plan cannot be about these listings, such as when the one that stays
 *   became a complex meanwhile
 */
export function refitPlan({
    draft,
    before,
    ...fit
}: Omit<FitInput, 'saved' | 'remembered'> & {
    readonly draft: ConversionDraft;
    readonly before: ConversionFacts;
}): RefittedPlan | null {
    const { facts } = fit;
    if (facts.isExistingTarget !== before.isExistingTarget) return null;
    // What a group had before its listings were joined is still there to come back to.
    const opened = openPlan({ ...fit, saved: draft.plan, remembered: draft.remembered });
    if (opened.origin === 'discarded') return null;
    const newPhotos = [...facts.photos.keys()].filter((id) => !before.photos.has(id));
    const newAmenities = [...facts.amenities].flatMap(([id, having]) =>
        [...having].some((listingId) => !before.amenities.get(id)?.has(listingId)) ? [id] : []
    );
    return {
        draft: opened.draft,
        isChanged: opened.origin === 'adjusted',
        newIds: new Set([...newPhotos, ...newAmenities]),
        isCoverLost: draft.plan.coverPhotoId !== null && opened.draft.plan.coverPhotoId === null
    };
}
