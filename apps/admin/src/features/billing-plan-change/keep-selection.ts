import type {
    PlanChangeListingChoice,
    PlanChangeUnitChoice,
    SubscriptionPlanChangePreviewResponse
} from '@repo/schemas';

/** One list to choose from: the common listings, or the units of a family. */
export type KeepChoice = PlanChangeListingChoice | PlanChangeUnitChoice;

/** Ids to keep, by limit key: the shape the plan change request takes. */
export type KeepSelection = Readonly<Record<string, readonly string[]>>;

/** The lists the server sent with a preview; none when nothing is left to choose. */
export function keepChoicesOf(args: {
    readonly preview: SubscriptionPlanChangePreviewResponse | undefined;
}): readonly KeepChoice[] {
    const { preview } = args;
    if (!preview || preview.outcome === 'UNAVAILABLE') return [];
    const listings = preview.outcome === 'SUCCESSION' ? preview.listings : undefined;
    return [...(listings ? [listings] : []), ...(preview.units ?? [])];
}

/**
 * What is ticked on the lists on screen, and so what is sent: ids still listed, up to the cap. A
 * list nobody touched starts with the stored choice. Without lists it is `{}`.
 */
export function reconcileKeepSelection(args: {
    readonly ticked: KeepSelection;
    readonly choices: readonly KeepChoice[];
}): KeepSelection {
    return Object.fromEntries(
        args.choices.map(({ limitKey, targetLimit, units, selected }) => {
            const known = new Set(units.map(({ id }) => id));
            const ids = (args.ticked[limitKey] ?? selected).filter((id) => known.has(id));
            return [limitKey, ids.slice(0, targetLimit)];
        })
    );
}
