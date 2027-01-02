import { randomUUID } from 'node:crypto';
import { VerticalEnum } from '@repo/schemas';
import { syncListingFeatured } from '../featured/sync-listing-featured';
import { recalculateCoverage } from './coverage-recalculation';
import type {
    ReconcilerLiveLimits,
    ReconcilerOwnerSummary,
    ReconcilerPorts,
    ReconcilerSummary
} from './coverage-reconciler-types';

/** Stable monitor slug shared with the daily cron registration. */
export const DAILY_COVERAGE_RECONCILER_JOB = 'listing-coverage-reconciler';
/** Number of owner and vertical pairs read per page. */
export const RECONCILER_PAGE_SIZE = 200;

/** Reconciles missed coverage notices and stale Partner presence cache entries. */
export async function runDailyCoverageReconciler(args: {
    readonly ports: ReconcilerPorts;
}): Promise<ReconcilerSummary> {
    let pairsRead = 0;
    let ran = 0;
    let lowered = 0;
    let restored = 0;
    let unitsStored = 0;
    let unitsReturned = 0;
    let derivedFixed = 0;
    let photosArchived = 0;
    let featuredChanged = 0;
    let partnerChecked = 0;
    let partnerInvalidated = 0;
    const failures: {
        userId: string;
        vertical?: ReconcilerSummary['failures'][number]['vertical'];
        error: unknown;
    }[] = [];
    let after: {
        readonly userId: string;
        readonly vertical: import('./publication-types').PublicationVertical;
    } | null = null;
    do {
        const page = await args.ports.population.listOwnerVerticals({
            after,
            limit: RECONCILER_PAGE_SIZE
        });
        for (const pair of page.items) {
            pairsRead += 1;
            try {
                const summary = await args.ports.reader.summarize(pair);
                const coverage = await args.ports.billing.coverage(pair);
                // HOS-1718: a boost changes no publication status, so sync every pair.
                if (args.ports.featured) {
                    try {
                        const featured = await syncListingFeatured({
                            ports: {
                                billing: {
                                    coverage: (input) => args.ports.billing.coverage(input)
                                },
                                reader: args.ports.featured.reader,
                                unitOfWork: args.ports.featured.unitOfWork,
                                afterCommit: args.ports.afterCommit
                            },
                            ...pair
                        });
                        featuredChanged += featured.featuredOn.length + featured.featuredOff.length;
                    } catch (error) {
                        failures.push({ ...pair, error });
                    }
                }
                // Before the recalculation, which would fix a wrong value without telling.
                const derived = await repairUnitDerivedFields({ ports: args.ports, pair });
                derivedFixed += derived.fixed;
                failures.push(...derived.failures.map((error) => ({ ...pair, error })));
                const limits = await args.ports.liveLimits(pair);
                if (needsRecalculation({ covered: coverage.covered, summary, limits })) {
                    const result = await recalculateCoverage({
                        ...args.ports,
                        ...pair,
                        correlationId: randomUUID(),
                        liveLimit: args.ports.liveLimit
                    });
                    ran += 1;
                    lowered += result.lowered.length;
                    restored += result.restored.length;
                    unitsStored += result.storedUnitIds.length;
                    unitsReturned += result.returnedUnitIds.length;
                }
            } catch (error) {
                failures.push({ ...pair, error });
            }
            // Apart, as in the coverage listener: neither failure hides the other.
            if (pair.vertical === VerticalEnum.ACCOMMODATION) {
                try {
                    const photos = await args.ports.unitPhotos.archiveSurplus(pair);
                    photosArchived += photos.archived;
                } catch (error) {
                    failures.push({ ...pair, error });
                }
            }
        }
        after = page.next;
    } while (after !== null);
    let partnerAfter: string | null = null;
    do {
        const page = await args.ports.population.listPartnerUsers({
            after: partnerAfter,
            limit: RECONCILER_PAGE_SIZE
        });
        for (const userId of page.items) {
            partnerChecked += 1;
            try {
                const cached = await args.ports.presence.cachedKeys({ userId });
                if (cached === null) continue;
                const live = await args.ports.presence.liveKeys({ userId });
                if (!sameKeys(cached, live)) {
                    await args.ports.presence.invalidate({ userId });
                    partnerInvalidated += 1;
                }
            } catch (error) {
                failures.push({ userId, error });
            }
        }
        partnerAfter = page.next;
    } while (partnerAfter !== null);
    const complete = failures.length === 0;
    let pinged = false;
    if (complete) {
        try {
            await args.ports.monitor.ping({ job: DAILY_COVERAGE_RECONCILER_JOB });
            pinged = true;
        } catch {
            pinged = false;
        }
    }
    return {
        pairsRead,
        ran,
        lowered,
        restored,
        unitsStored,
        unitsReturned,
        derivedFixed,
        photosArchived,
        ...(args.ports.featured ? { featuredChanged } : {}),
        partnerChecked,
        partnerInvalidated,
        failures,
        complete,
        pinged
    };
}

/**
 * Whether a recalculation would change something. A false positive is harmless: it changes nothing
 * when all is well.
 */
function needsRecalculation({
    covered,
    summary,
    limits
}: {
    readonly covered: boolean;
    readonly summary: ReconcilerOwnerSummary;
    readonly limits: ReconcilerLiveLimits;
}): boolean {
    if (!covered) return summary.publishedAnyFamily > 0;
    const { listing } = limits;
    const listingsOff =
        listing !== null &&
        (summary.published > listing ||
            (summary.published < listing &&
                (summary.unpublishedByBilling > 0 || summary.archivedReturnable > 0)));
    return (
        listingsOff ||
        (['COMPLEX', 'HOTEL'] as const).some((family) => {
            const units = summary.units[family];
            // An unlimited cap is the largest integer: never exceeded, always with room.
            const cap = limits.units[family];
            const hasRoom = units.usingCap < cap;
            return units.published > cap || (hasRoom && units.stored + units.hiddenListings > 0);
        })
    );
}

/** Recomputes every complex and hotel of a pair; one that fails does not stop the others. */
async function repairUnitDerivedFields({
    ports,
    pair
}: {
    readonly ports: ReconcilerPorts;
    readonly pair: Parameters<ReconcilerPorts['liveLimits']>[0];
}): Promise<{ readonly fixed: number; readonly failures: readonly unknown[] }> {
    const fixed: string[] = [];
    const failures: unknown[] = [];
    for (const listingId of await ports.unitDerived.listListingIds(pair)) {
        try {
            const { changed } = await ports.unitDerived.recompute({
                userId: pair.userId,
                listingId
            });
            if (changed) fixed.push(listingId);
        } catch (error) {
            failures.push(error);
        }
    }
    if (fixed.length > 0) {
        try {
            await ports.afterCommit.revalidate({ vertical: pair.vertical, listingIds: fixed });
        } catch (error) {
            failures.push(error);
        }
    }
    return { fixed: fixed.length, failures };
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((key) => right.includes(key));
}
