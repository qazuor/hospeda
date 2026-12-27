import type { Clock } from '@repo/billing-verticals-contract';
import { PublicationStatusEnum } from '@repo/schemas';
import { publicationAfterCommit, withPublicationLock } from './publication-lock';
import { buildRestitutionPayload } from './publication-notices';
import {
    isRestorableArchiveOrigin,
    orderRestorationCandidates,
    selectSurplusToLower
} from './publication-order';
import type {
    PostCommitWarning,
    PublicationAfterCommit,
    PublicationBilling,
    PublicationListing,
    PublicationTransaction,
    PublicationUnitOfWork,
    PublicationVertical
} from './publication-types';
import { applyUnitCoverage, readUnitSlots, type UnitCoverageResult } from './unit-coverage';
import type { UnitFamily } from './unit-publication-types';

/** The families whose cap counts units, each one with its own. */
const UNIT_FAMILIES: readonly UnitFamily[] = ['COMPLEX', 'HOTEL'];

/** Coverage recalculation reports every changed listing and stamped fact. */
export interface CoverageRecalculationResult {
    readonly lowered: readonly string[];
    readonly loweredBySurplus: readonly string[];
    readonly restored: readonly string[];
    readonly restoredFromArchived: readonly string[];
    readonly stamped: readonly string[];
    readonly warnings: readonly PostCommitWarning[];
}

/**
 * Applies PB2 or PB3 and the covered-owner surplus reconciliation under one lock.
 *
 * The post-commit revalidation covers every listing that was PUBLISHED when the
 * recalculation started, plus the ones this pass lowered or restored. A plan
 * change can remove paid content — the menu, the video, the enriched
 * description — without changing any publication status, so revalidating only
 * the rows that moved would leave the paid pages cached
 * (HOS-1787 F-V1-029; HOS-1793).
 *
 * Losing coverage lowers every listing, and leaves the units as they are. While
 * covered, the surplus and the restoration of the listing cap work on common
 * (`SINGLE`) listings only (HOS-55). Then each family with units has its own pass,
 * under the cap of units of the plan ({@link applyUnitCoverage}).
 *
 * @param args.keepListingIds - The common listings the owner chose to keep
 * @param args.keepUnitIds - The units the owner chose to keep
 */
export async function recalculateCoverage(args: {
    readonly unitOfWork: PublicationUnitOfWork;
    readonly billing: PublicationBilling;
    readonly clock: Clock;
    readonly afterCommit: PublicationAfterCommit;
    readonly userId: string;
    readonly vertical: PublicationVertical;
    readonly correlationId: string;
    readonly keepListingIds?: ReadonlySet<string>;
    readonly keepUnitIds?: ReadonlySet<string>;
    readonly liveLimit?: (input: {
        readonly userId: string;
        readonly vertical: PublicationVertical;
    }) => Promise<number | null>;
}): Promise<CoverageRecalculationResult> {
    const { publishedAtStart, ...decision } = await withPublicationLock({
        unitOfWork: args.unitOfWork,
        userId: args.userId,
        vertical: args.vertical,
        work: async (tx) => {
            const coverage = await args.billing.coverage({
                userId: args.userId,
                vertical: args.vertical
            });
            const listings = await tx.listByOwner({
                vertical: args.vertical,
                ownerId: args.userId
            });
            const applicable = listings.filter(
                (row) =>
                    row.publicationStatus === PublicationStatusEnum.DRAFT ||
                    row.publicationStatus === PublicationStatusEnum.PUBLISHED ||
                    row.publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
            );
            const publishedAtStart = applicable
                .filter((row) => row.publicationStatus === PublicationStatusEnum.PUBLISHED)
                .map((row) => row.id);
            const at = args.clock.now();
            const lowered: string[] = [];
            const loweredBySurplus: string[] = [];
            const restored: string[] = [];
            const restoredFromArchived: string[] = [];
            const stamped: string[] = [];
            if (!coverage.covered) {
                for (const listing of applicable) {
                    if (listing.publicationStatus !== PublicationStatusEnum.PUBLISHED) continue;
                    const changed = await tx.setPublicationStatus({
                        vertical: args.vertical,
                        listingId: listing.id,
                        from: PublicationStatusEnum.PUBLISHED,
                        to: PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
                        inactiveSince: at
                    });
                    if (!changed) continue;
                    // What a complex or hotel shows from its units depends on being published.
                    if (listing.family !== 'SINGLE')
                        await tx.recomputeDerivedFields({ listingId: listing.id });
                    await tx.insertStatusChangedEvent({
                        vertical: args.vertical,
                        listingId: listing.id,
                        from: PublicationStatusEnum.PUBLISHED,
                        to: PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
                        oldInactiveSince: listing.inactiveSince,
                        inactiveSince: at,
                        actorType: 'job',
                        correlationId: args.correlationId
                    });
                    lowered.push(listing.id);
                    stamped.push(listing.id);
                }
                const others = applicable
                    .filter((row) => row.publicationStatus !== PublicationStatusEnum.PUBLISHED)
                    .map((row) => row.id);
                if (others.length > 0)
                    await tx.stampInactiveSince({
                        vertical: args.vertical,
                        listingIds: others,
                        at
                    });
                stamped.push(...others);
                return {
                    publishedAtStart,
                    lowered,
                    loweredBySurplus,
                    restored,
                    restoredFromArchived,
                    stamped
                };
            }

            const singles = applicable.filter((row) => row.family === 'SINGLE');
            const limit = args.liveLimit
                ? await args.liveLimit({ userId: args.userId, vertical: args.vertical })
                : await tx.readDeclaredPublishLimit({
                      userId: args.userId,
                      vertical: args.vertical
                  });
            const archived = listings.filter(
                (row) =>
                    row.family === 'SINGLE' &&
                    row.publicationStatus === PublicationStatusEnum.ARCHIVED
            );
            const origins = await tx.readArchiveOrigins({
                vertical: args.vertical,
                listingIds: archived.map((row) => row.id)
            });
            const archivedCandidates = archived.filter((row) =>
                isRestorableArchiveOrigin({ origin: origins.get(row.id) })
            );
            const candidatesAtStart = singles.filter(
                (row) => row.publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
            );
            const publicationRows = singles.filter(
                (row) =>
                    row.publicationStatus === PublicationStatusEnum.PUBLISHED ||
                    row.publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
            );
            const instants = await tx.readPublicationInstants({
                vertical: args.vertical,
                listingIds: publicationRows.map((row) => row.id)
            });
            const archivedInstants = await tx.readPublicationInstants({
                vertical: args.vertical,
                listingIds: archivedCandidates.map((row) => row.id)
            });
            const allInstants = new Map([...instants, ...archivedInstants]);
            const entry = (row: PublicationListing) => ({
                id: row.id,
                createdAt: row.createdAt,
                publishedAt: allInstants.get(row.id) ?? null
            });
            if (limit !== null) {
                const toLower = selectSurplusToLower({
                    published: singles
                        .filter((row) => row.publicationStatus === PublicationStatusEnum.PUBLISHED)
                        .map(entry),
                    limit,
                    keep: args.keepListingIds
                });
                for (const candidate of toLower) {
                    const listing = singles.find((row) => row.id === candidate.id);
                    if (!listing) continue;
                    const changed = await tx.setPublicationStatus({
                        vertical: args.vertical,
                        listingId: listing.id,
                        from: PublicationStatusEnum.PUBLISHED,
                        to: PublicationStatusEnum.UNPUBLISHED_BY_BILLING
                    });
                    if (!changed) continue;
                    await tx.insertStatusChangedEvent({
                        vertical: args.vertical,
                        listingId: listing.id,
                        from: PublicationStatusEnum.PUBLISHED,
                        to: PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
                        actorType: 'job',
                        correlationId: args.correlationId
                    });
                    lowered.push(listing.id);
                    loweredBySurplus.push(listing.id);
                }
            }

            const excluded = new Set(loweredBySurplus);
            const stampIds = singles.filter((row) => !excluded.has(row.id)).map((row) => row.id);
            if (stampIds.length > 0)
                await tx.stampInactiveSince({ vertical: args.vertical, listingIds: stampIds, at });
            stamped.push(...stampIds);

            const notRestored: string[] = [];
            if (limit !== null) {
                const publishedNow = await tx.countPublished({
                    vertical: args.vertical,
                    ownerId: args.userId,
                    families: 'SINGLE'
                });
                let available = Math.max(0, limit - publishedNow);
                const returning = [...candidatesAtStart, ...archivedCandidates];
                const incomplete =
                    returning.length > 0
                        ? await tx.readIncompleteListingIds({
                              vertical: args.vertical,
                              listingIds: returning.map((candidate) => candidate.id)
                          })
                        : new Map<string, readonly string[]>();
                const eligibleReturning = returning.filter(
                    (candidate) => !incomplete.has(candidate.id)
                );
                // The candidate order is shared with the MP4 preview (HOS-1640); this
                // effectful loop is not. A write that answers "not changed" inside the
                // lock (the HOS-1810 one-address rule, a deleted row) leaves its slot to
                // the next candidate: the slot is only spent on a real change.
                const ordered = orderRestorationCandidates({
                    entries: eligibleReturning.map(entry)
                });
                for (const candidate of ordered) {
                    if (available === 0) break;
                    const listing = returning.find((row) => row.id === candidate.id);
                    if (!listing) continue;
                    const changed = await tx.setPublicationStatus({
                        vertical: args.vertical,
                        listingId: candidate.id,
                        from: listing.publicationStatus,
                        to: PublicationStatusEnum.PUBLISHED,
                        inactiveSince: at
                    });
                    if (!changed) continue;
                    await tx.insertStatusChangedEvent({
                        vertical: args.vertical,
                        listingId: candidate.id,
                        from: listing.publicationStatus,
                        to: PublicationStatusEnum.PUBLISHED,
                        oldInactiveSince: listing.inactiveSince,
                        inactiveSince: at,
                        actorType: 'job',
                        correlationId: args.correlationId
                    });
                    restored.push(candidate.id);
                    if (listing.publicationStatus === PublicationStatusEnum.ARCHIVED)
                        restoredFromArchived.push(candidate.id);
                    available -= 1;
                }
                const restoredIds = new Set(restored);
                notRestored.push(
                    ...ordered.map(({ id }) => id).filter((id) => !restoredIds.has(id))
                );
            }

            for (const family of UNIT_FAMILIES) {
                const ofFamily = listings.filter((row) => row.family === family);
                if (ofFamily.length === 0) continue;
                const units = await recalculateUnitFamily({ ...args, tx, family, ofFamily, at });
                lowered.push(...units.lowered);
                loweredBySurplus.push(...units.lowered);
                restored.push(...units.restored);
                restoredFromArchived.push(...units.restoredFromArchived);
                notRestored.push(...units.notRestored);
                stamped.push(...units.stamped);
            }

            // One notice per change: a second one with the same correlation would be dropped.
            if (restored.length > 0)
                await tx.enqueueRestitutionNotice({
                    vertical: args.vertical,
                    ownerId: args.userId,
                    payload: buildRestitutionPayload({
                        vertical: args.vertical,
                        restoredListingIds: restored,
                        notRestoredListingIds: notRestored
                    }),
                    correlationId: args.correlationId
                });
            return {
                publishedAtStart,
                lowered,
                loweredBySurplus,
                restored,
                restoredFromArchived,
                stamped
            };
        }
    });
    const revalidatedIds = [
        ...new Set([...publishedAtStart, ...decision.lowered, ...decision.restored])
    ];
    const warnings = await publicationAfterCommit({
        tasks: [
            {
                warning: 'CACHE_INVALIDATION_FAILED',
                run: () => args.afterCommit.invalidateUser({ userId: args.userId })
            },
            {
                warning: 'REVALIDATION_FAILED',
                run: () =>
                    args.afterCommit.revalidate({
                        vertical: args.vertical,
                        listingIds: revalidatedIds
                    })
            }
        ]
    });
    return { ...decision, warnings };
}

/**
 * The pass of one family with units, for a covered owner. Drafts and moderated listings take no
 * part, nor does one archived from a draft.
 */
async function recalculateUnitFamily(args: {
    readonly tx: PublicationTransaction;
    readonly clock: Clock;
    readonly userId: string;
    readonly vertical: PublicationVertical;
    readonly family: UnitFamily;
    /** Every listing of the family, in any status. */
    readonly ofFamily: readonly PublicationListing[];
    readonly keepUnitIds?: ReadonlySet<string>;
    readonly correlationId: string;
    readonly at: Date;
}): Promise<UnitCoverageResult & { readonly stamped: readonly string[] }> {
    const { tx, clock, vertical, userId, family, ofFamily, correlationId } = args;
    const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING, ARCHIVED } = PublicationStatusEnum;
    const archived = ofFamily.filter((row) => row.publicationStatus === ARCHIVED);
    const origins =
        archived.length > 0
            ? await tx.readArchiveOrigins({ vertical, listingIds: archived.map(({ id }) => id) })
            : new Map<string, PublicationStatusEnum>();
    const result = await applyUnitCoverage({
        tx,
        clock,
        vertical,
        listings: ofFamily.filter(
            ({ id, publicationStatus }) =>
                publicationStatus === PUBLISHED ||
                publicationStatus === UNPUBLISHED_BY_BILLING ||
                (publicationStatus === ARCHIVED &&
                    isRestorableArchiveOrigin({ origin: origins.get(id) }))
        ),
        slots: await readUnitSlots({ tx, userId, family }),
        ...(args.keepUnitIds ? { keepUnitIds: args.keepUnitIds } : {}),
        correlationId
    });
    // The same coverage fact the common listings get: every one but the lowered by the surplus.
    const lowered = new Set(result.lowered);
    const stamped = ofFamily
        .filter(
            ({ id, publicationStatus }) =>
                !lowered.has(id) &&
                (publicationStatus === DRAFT ||
                    publicationStatus === PUBLISHED ||
                    publicationStatus === UNPUBLISHED_BY_BILLING)
        )
        .map(({ id }) => id);
    if (stamped.length > 0)
        await tx.stampInactiveSince({ vertical, listingIds: stamped, at: args.at });
    return { ...result, stamped };
}
