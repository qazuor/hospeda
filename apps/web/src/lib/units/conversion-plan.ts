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

/** A plan change that waits for its date. */
export interface ScheduledPlanChange {
    /** The day, already written for the reader. */
    readonly date: string;
    readonly slug: string | null;
    readonly name: string | null;
}

/** What the owner has contracted today. */
export type OwnerPlanNow =
    | { readonly state: 'UNREAD' }
    | { readonly state: 'NONE' }
    | {
          /** `INACTIVE`: suspended or paused, so it covers nothing now. */
          readonly state: 'LIVE' | 'INACTIVE';
          readonly name: string;
          readonly scheduled: ScheduledPlanChange | null;
      };

/** What the page reads, besides the proposal, to speak of plans. */
export interface ConversionPlanContext {
    readonly now: OwnerPlanNow;
    /** `null` when the catalog could not be read. */
    readonly options: readonly ConversionPlanOption[] | null;
    /** Units loaded in the owner's complexes and hotels. `null` when it could not be read. */
    readonly loaded: { readonly complexUnits: number; readonly hotelRooms: number } | null;
}

/**
 * - `COVERED`: nothing to change.
 * - `PARTIAL`: some units are left stored.
 * - `REQUIRED`: it cannot be applied until the plan covers units.
 * - `DRAFT_ONLY`: it can be applied without a plan, but not published.
 */
export type ConversionCoverage = 'COVERED' | 'PARTIAL' | 'REQUIRED' | 'DRAFT_ONLY';

/** What to offer once the owner accepted. */
export type ConversionPlanOffer =
    | { readonly state: 'FITS'; readonly options: readonly ConversionPlanOption[] }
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
    if (plan.storedUnitIds.length > 0) return 'PARTIAL';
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
 * The plans on sale that are enough for every unit, or why there is none to show.
 *
 * @param input.preview - The preview of the proposal
 * @param input.context - What the page read of plans
 */
export function resolvePlanOffer({
    preview,
    context: { options, loaded }
}: {
    readonly preview: ConversionPreviewResponse;
    readonly context: ConversionPlanContext;
}): ConversionPlanOffer {
    const usage = usageAfter({ preview, loaded });
    if (!options || !usage) return { state: 'UNREAD' };
    const enough = options.filter((planLimits) => fitForPlan({ usage, planLimits }).fit === 'FITS');
    if (enough.length > 0) return { state: 'FITS', options: enough };
    const own = CAP_OF[preview.stays.family];
    return { state: options.some((option) => option[own] > 0) ? 'NOT_ENOUGH' : 'NONE_ON_SALE' };
}

/**
 * Whether the plan of a change that waits for its date is enough.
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
    const slug = now.state === 'LIVE' || now.state === 'INACTIVE' ? now.scheduled?.slug : null;
    const planLimits = options?.find((option) => option.slug === slug);
    const usage = usageAfter({ preview, loaded });
    if (!planLimits || !usage) return null;
    return fitForPlan({ usage, planLimits }).fit === 'FITS';
}

/** A cap as a number, or `null` when the plan has no maximum. */
export function readCap({ value }: { readonly value: number }): number | null {
    return isUnlimitedLimit({ value }) ? null : value;
}
