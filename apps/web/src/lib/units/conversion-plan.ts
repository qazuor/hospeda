/**
 * @file conversion-plan.ts
 * @description What the plan of an owner means for the proposal to join their listings (HOS-55,
 * AC-18.4): whether today's plan is enough, and which ones on sale are. Pure: the amounts come from
 * the preview of the API, the caps from the plan catalog and the comparison from `fitForPlan`.
 */

import { type ConversionPreviewResponse, isUnlimitedLimit } from '@repo/schemas';
import { fitForPlan, type PlanUsage } from '@repo/utils';

/** A plan on sale, with the caps this page compares. */
export interface ConversionPlanOption {
    readonly slug: string;
    readonly name: string;
    readonly complexUnits: number;
    readonly hotelRooms: number;
    readonly photosPerUnit: number;
}

/** A plan change, or the end of the plan, that waits for its date. */
export interface ScheduledPlanChange {
    /** `END`: the owner cancelled, and no other plan follows. */
    readonly kind: 'CHANGE' | 'END';
    /** The day, already written for the reader. */
    readonly date: string;
    readonly slug: string | null;
    readonly name: string | null;
}

/**
 * How the owner gets another plan, from what they have. `OPEN` is the only one in which the page of
 * the subscription offers the change.
 */
export interface PlanChangeWay {
    readonly kind:
        | 'OPEN'
        | 'CHECKOUT_OPEN'
        | 'GRACE'
        | 'ENDING'
        | 'SUSPENDED'
        | 'PAUSED'
        | 'COURTESY'
        | 'MANUAL'
        | 'GRANTED';
    /** From when it can be changed, already written for the reader. `null` when it is not known. */
    readonly date: string | null;
}

/** What the owner has contracted today. */
export type OwnerPlanNow =
    | { readonly state: 'UNREAD' }
    | { readonly state: 'NONE' }
    | {
          /** `INACTIVE`: suspended or paused, so it covers nothing now. */
          readonly state: 'LIVE' | 'INACTIVE';
          readonly slug: string;
          readonly name: string;
          readonly change: PlanChangeWay;
          readonly scheduled: ScheduledPlanChange | null;
      };

/** A listing of the owner, as they have it today. */
export interface OwnerListing {
    readonly id: string;
    readonly name: string;
    readonly isDraft: boolean;
    /** Down for lack of coverage is still published for its owner. */
    readonly isPublished: boolean;
}

/** What the page reads, besides the proposal, to speak of plans. */
export interface ConversionPlanContext {
    readonly now: OwnerPlanNow;
    /** `null` when the catalog could not be read. */
    readonly options: readonly ConversionPlanOption[] | null;
    /** Units loaded in the owner's complexes and hotels. `null` when it could not be read. */
    readonly loaded: { readonly complexUnits: number; readonly hotelRooms: number } | null;
    /** The listings of the owner today. `null` when they could not be read. */
    readonly listings: readonly OwnerListing[] | null;
}

/**
 * - `COVERED`: nothing to change.
 * - `PARTIAL`: there are more units to publish than the cap.
 * - `HELD`: units are stored although there is room: the listing itself cannot be published.
 * - `PARTIAL_HELD`: both things.
 * - `REQUIRED`: it cannot be applied until the plan covers units.
 * - `DRAFT_ONLY`: it can be applied without a plan, but not published.
 */
export type ConversionCoverage =
    | 'COVERED'
    | 'PARTIAL'
    | 'HELD'
    | 'PARTIAL_HELD'
    | 'REQUIRED'
    | 'DRAFT_ONLY';

/** What to offer once the owner accepted. */
export type ConversionPlanOffer =
    | { readonly state: 'FITS'; readonly options: readonly ConversionPlanOption[] }
    /** `CURRENT`: the plan they have is enough as soon as it is active again. */
    | { readonly state: 'CURRENT'; readonly name: string }
    | { readonly state: 'NOT_ENOUGH' | 'NONE_ON_SALE' | 'UNREAD' };

/** The cap each target family uses. */
const CAP_OF = { COMPLEX: 'complexUnits', HOTEL: 'hotelRooms' } as const;

/** Says whether what the owner has today is enough, from what the API answered. */
export function resolveConversionCoverage({
    plan
}: {
    readonly plan: ConversionPreviewResponse['plan'];
}): ConversionCoverage {
    if (plan.planRequired) return 'REQUIRED';
    const stored = plan.storedUnitIds.length;
    if (stored > 0) {
        const published = plan.units.filter(({ status }) => status === 'PUBLISHED').length;
        const free =
            plan.maxUnits === null
                ? Number.POSITIVE_INFINITY
                : Math.max(plan.maxUnits - plan.unitsInUse, 0);
        const isOver = published + stored > free;
        // The API fills every free place: one left over means the listing is what cannot be shown.
        const isHeld = published < free;
        if (!isOver) return 'HELD';
        return isHeld ? 'PARTIAL_HELD' : 'PARTIAL';
    }
    return plan.maxUnits !== null && plan.maxUnits < 1 ? 'DRAFT_ONLY' : 'COVERED';
}

/** Everything the owner would have loaded after the proposal. `null` when it is not known. */
function usageAfter({
    preview,
    loaded
}: {
    readonly preview: ConversionPreviewResponse;
    readonly loaded: ConversionPlanContext['loaded'];
}): PlanUsage | null {
    if (!loaded) return null;
    const own = CAP_OF[preview.stays.family];
    return {
        // What happens to the common listings is told by the preview of the plan change.
        singles: 0,
        ...loaded,
        [own]: Math.max(loaded[own], preview.plan.unitsInUse) + preview.plan.units.length
    };
}

/**
 * The plans on sale that are enough for every unit, or why there is none to show. The one the
 * owner already has is never among them.
 *
 * @param input.preview - The preview of the proposal
 * @param input.context - What the page read of plans
 */
export function resolvePlanOffer({
    preview,
    context: { now, options, loaded }
}: {
    readonly preview: ConversionPreviewResponse;
    readonly context: ConversionPlanContext;
}): ConversionPlanOffer {
    const usage = usageAfter({ preview, loaded });
    if (!options || !usage) return { state: 'UNREAD' };
    const enough = options.filter((planLimits) => fitForPlan({ usage, planLimits }).fit === 'FITS');
    const slug = now.state === 'LIVE' || now.state === 'INACTIVE' ? now.slug : null;
    if (now.state === 'INACTIVE' && enough.some((option) => option.slug === slug)) {
        return { state: 'CURRENT', name: now.name };
    }
    const others = enough.filter((option) => option.slug !== slug);
    if (others.length > 0) return { state: 'FITS', options: others };
    const own = CAP_OF[preview.stays.family];
    return { state: options.some((option) => option[own] > 0) ? 'NOT_ENOUGH' : 'NONE_ON_SALE' };
}

/**
 * Whether the plan of a change that waits for its date is enough. After a cancellation there is
 * no plan, so nothing is.
 *
 * @returns `null` when it is not known
 */
export function scheduledPlanFits({
    preview,
    context: { now, options, loaded }
}: {
    readonly preview: ConversionPreviewResponse;
    readonly context: ConversionPlanContext;
}): boolean | null {
    const scheduled = now.state === 'LIVE' || now.state === 'INACTIVE' ? now.scheduled : null;
    if (!scheduled) return null;
    if (scheduled.kind === 'END') return false;
    const { slug } = scheduled;
    const planLimits = options?.find((option) => option.slug === slug);
    const usage = usageAfter({ preview, loaded });
    if (!planLimits || !usage) return null;
    return fitForPlan({ usage, planLimits }).fit === 'FITS';
}

/** A cap as a number, or `null` when the plan has no maximum. */
export function readCap({ value }: { readonly value: number }): number | null {
    return isUnlimitedLimit({ value }) ? null : value;
}

/** What guests stop seeing because the listing that stays is a draft. */
export interface HiddenByDraft {
    /** The published listings that disappear into it. Empty when none is known to be published. */
    readonly published: readonly string[];
}

/**
 * Whether new units are left as drafts and the listing that stays could not be read: it may be a
 * draft, and then nothing of the result is shown.
 */
export function isDraftUnknown({
    preview: { stays, plan },
    listings
}: {
    readonly preview: ConversionPreviewResponse;
    readonly listings: ConversionPlanContext['listings'];
}): boolean {
    return (
        !listings?.some(({ id }) => id === stays.listingId) &&
        plan.units.some(({ status }) => status === 'DRAFT')
    );
}

/**
 * Whether nothing of the result is shown until the owner publishes it. With the listings read it is
 * the rule of the admin panel; without them, only what the units of the preview prove.
 *
 * @returns `null` when guests keep seeing something, or there is nothing to tell
 */
export function resolveHiddenByDraft({
    preview: { stays, lost, plan },
    listings
}: {
    readonly preview: ConversionPreviewResponse;
    readonly listings: ConversionPlanContext['listings'];
}): HiddenByDraft | null {
    const target = listings?.find(({ id }) => id === stays.listingId);
    if (target?.isDraft) {
        const sources = new Set(lost.listings.map(({ id }) => id));
        const published = (listings ?? []).filter(
            ({ id, isPublished }) => isPublished && sources.has(id)
        );
        return { published: published.map(({ name }) => name) };
    }
    const total = stays.groups.reduce((sum, { unitCount }) => sum + unitCount, 0);
    const isAllNewDraft =
        plan.units.length > 0 && plan.units.every(({ status }) => status === 'DRAFT');
    // The units the listing already had may be visible: the preview does not say it.
    return !target && isAllNewDraft && total === plan.units.length ? { published: [] } : null;
}
