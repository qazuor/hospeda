import type { Clock } from '@repo/billing-verticals-contract';
import {
    type AccommodationFamily,
    PublicationStatusEnum,
    type VerticalActivationEvent
} from '@repo/schemas';
import { consumeTrialInTransaction } from '../trial/trial-consume';
import { evaluateTrialStart, startTrialInTransaction } from '../trial/trial-start';
import type { TrialStartDeniedReason } from '../trial/trial-start-types';
import { publicationAfterCommit, withPublicationLock } from './publication-lock';
import type {
    PostCommitWarning,
    PublicationAfterCommit,
    PublicationBilling,
    PublicationUnitOfWork,
    PublicationVertical
} from './publication-types';
import {
    planUnitPublication,
    type UnitVisibilityDenial,
    writeUnitVisibility
} from './unit-publication';

/** A PB1 rejection that is not about the units of a complex or hotel. */
type ListingDeniedReason =
    | 'LISTING_NOT_FOUND'
    | 'NOT_OWNER'
    | 'INVALID_FROM'
    | 'LIMIT_REACHED'
    | 'TRIAL_LIMIT_REACHED'
    | 'NEW_PAID_SIGNUPS_FROZEN'
    | 'STATE_CHANGED'
    | TrialStartDeniedReason;

/** A normal PB1 rejection, distinct from infrastructure errors. */
export type PublishDeniedReason = ListingDeniedReason | UnitVisibilityDenial['reason'];

/** PB1's committed result and any independent post-commit warnings. */
export type PublishListingResult =
    | { readonly published: false; readonly reason: ListingDeniedReason }
    | ({ readonly published: false } & UnitVisibilityDenial)
    | {
          readonly published: true;
          readonly trialStarted: boolean;
          readonly trialConsumed: boolean;
          readonly warnings: readonly PostCommitWarning[];
      };

/**
 * Publishes immediately under the shared lock, starting T1 in that transaction when eligible.
 *
 * From `DRAFT` this is PB1. From `UNPUBLISHED_BY_BILLING` it is the owner's own
 * way back up (HOS-1997, owner decision 2026-11-02): allowed only while covered
 * and while the quota has a free slot, otherwise `LIMIT_REACHED`. The status
 * event is written by the owner, so it counts as a manual publish for the
 * restoration order. PB1 only allows the owner to publish (HOS-2001).
 *
 * The listing cap counts common listings only (HOS-55): a covered complex or hotel
 * neither uses a slot nor waits for one. It publishes its units in the same transaction
 * instead (`planUnitPublication`), and they have to fit in the unit cap of its family. The
 * publication that starts the trial has no unit cap.
 *
 * Returning a refusal commits the transaction, so every refusal comes before the first write.
 */
export async function publishListing(args: {
    readonly unitOfWork: PublicationUnitOfWork;
    readonly billing: PublicationBilling;
    readonly clock: Clock;
    readonly afterCommit: PublicationAfterCommit;
    readonly userId: string;
    /** Account that requested publication; defaults to `userId` for owner callers. */
    readonly actorId?: string;
    readonly vertical: PublicationVertical;
    readonly listingId: string;
    readonly event: VerticalActivationEvent;
    readonly emailPseudonym: string;
    readonly correlationId: string;
    /**
     * The family the caller checked the listing as (HOS-55). A listing that changed it meanwhile
     * answers `STATE_CHANGED`: what it needs to be published is not the same.
     */
    readonly expectedFamily?: AccommodationFamily;
    /** The units of a complex or hotel to publish. A common listing ignores it. */
    readonly unitIds?: readonly string[];
    /** Optional global signup freeze check, consulted only when PB1 would start T1. */
    readonly newSignupsFrozen?: () => Promise<boolean>;
}): Promise<PublishListingResult> {
    const decision = await withPublicationLock({
        unitOfWork: args.unitOfWork,
        userId: args.userId,
        vertical: args.vertical,
        work: async (tx) => {
            const listing = await tx.readListing({
                vertical: args.vertical,
                listingId: args.listingId
            });
            if (!listing) return { published: false, reason: 'LISTING_NOT_FOUND' } as const;
            if (listing.ownerId !== args.userId || (args.actorId ?? args.userId) !== args.userId)
                return { published: false, reason: 'NOT_OWNER' } as const;
            if (
                listing.publicationStatus !== PublicationStatusEnum.DRAFT &&
                listing.publicationStatus !== PublicationStatusEnum.UNPUBLISHED_BY_BILLING
            ) {
                return { published: false, reason: 'INVALID_FROM' } as const;
            }
            const from = listing.publicationStatus;
            const { family } = listing;
            if (args.expectedFamily !== undefined && args.expectedFamily !== family)
                return { published: false, reason: 'STATE_CHANGED' } as const;
            const units =
                family === 'SINGLE'
                    ? null
                    : await planUnitPublication({
                          tx,
                          listing,
                          family,
                          ...(args.unitIds ? { unitIds: args.unitIds } : {})
                      });
            if (units && !units.ok) return { published: false, ...units.denial } as const;
            const coverage = await args.billing.coverage({
                userId: args.userId,
                vertical: args.vertical
            });
            let trialStarted = false;
            let trialConsumed = false;
            if (coverage.covered) {
                if (units) {
                    const overCap = await units.plan.refuseOverCap();
                    if (overCap) return { published: false, ...overCap } as const;
                    if (!units.plan.hasOperative)
                        return { published: false, reason: 'LAST_OPERATIVE_UNIT' } as const;
                } else {
                    const limit = await tx.readPublishLimit({
                        userId: args.userId,
                        vertical: args.vertical
                    });
                    const count = await tx.countPublished({
                        vertical: args.vertical,
                        ownerId: args.userId,
                        families: 'SINGLE'
                    });
                    if (count >= limit)
                        return { published: false, reason: 'LIMIT_REACHED' } as const;
                }
                // A listing coming back from UNPUBLISHED_BY_BILLING was already published
                // once, so it never converts a trial (T6 belongs to the first publish).
                if (from === PublicationStatusEnum.DRAFT) {
                    const consumed = await consumeTrialInTransaction({
                        tx,
                        coverage,
                        input: {
                            userId: args.userId,
                            vertical: args.vertical,
                            emailPseudonym: args.emailPseudonym,
                            expectedEvent: args.event
                        }
                    });
                    trialConsumed = consumed.consumed;
                }
            } else {
                const count = await tx.countPublished({
                    vertical: args.vertical,
                    ownerId: args.userId,
                    families: 'ANY'
                });
                if (count > 0) return { published: false, reason: 'TRIAL_LIMIT_REACHED' } as const;
                const input = {
                    userId: args.userId,
                    vertical: args.vertical,
                    event: args.event,
                    emailPseudonym: args.emailPseudonym
                };
                const preflight = await evaluateTrialStart({
                    reader: tx,
                    billing: args.billing,
                    input
                });
                if (!preflight.starts)
                    return { published: false, reason: preflight.reason } as const;
                if (await args.newSignupsFrozen?.()) {
                    return { published: false, reason: 'NEW_PAID_SIGNUPS_FROZEN' } as const;
                }
                if (units && !units.plan.hasOperative)
                    return { published: false, reason: 'LAST_OPERATIVE_UNIT' } as const;
                const trial = await startTrialInTransaction({
                    tx,
                    billing: args.billing,
                    clock: args.clock,
                    input
                });
                if (!trial.started) return { published: false, reason: trial.reason } as const;
                trialStarted = true;
            }
            const at = args.clock.now();
            const changed = await tx.setPublicationStatus({
                vertical: args.vertical,
                listingId: args.listingId,
                from,
                to: PublicationStatusEnum.PUBLISHED,
                inactiveSince: at,
                actorId: args.userId
            });
            if (!changed) throw new Error('publication status changed inside locked transaction');
            // After the status: what the listing shows from its units depends on it.
            if (units) {
                await writeUnitVisibility({
                    tx,
                    clock: args.clock,
                    listingId: args.listingId,
                    publish: units.plan.publish,
                    hide: units.plan.hide
                });
            }
            await tx.insertStatusChangedEvent({
                vertical: args.vertical,
                listingId: args.listingId,
                from,
                to: PublicationStatusEnum.PUBLISHED,
                oldInactiveSince: listing.inactiveSince,
                inactiveSince: at,
                actorType: 'owner',
                actorId: args.userId,
                correlationId: args.correlationId
            });
            return { published: true, trialStarted, trialConsumed } as const;
        }
    });
    if (!decision.published) return decision;
    const warnings = await publicationAfterCommit({
        tasks: [
            ...(decision.trialStarted
                ? [
                      {
                          warning: 'COVERAGE_NOTICE_FAILED' as const,
                          run: () =>
                              args.afterCommit.emitCoverageChanged({
                                  userId: args.userId,
                                  vertical: args.vertical,
                                  sourceType: 'TRIAL',
                                  change: 'CHANGED'
                              })
                      }
                  ]
                : []),
            ...(decision.trialConsumed
                ? [
                      {
                          warning: 'COVERAGE_NOTICE_FAILED' as const,
                          run: () =>
                              args.afterCommit.emitCoverageChanged({
                                  userId: args.userId,
                                  vertical: args.vertical,
                                  sourceType: 'TRIAL',
                                  change: 'REMOVED'
                              })
                      }
                  ]
                : []),
            {
                warning: 'CACHE_INVALIDATION_FAILED',
                run: () => args.afterCommit.invalidateUser({ userId: args.userId })
            },
            {
                warning: 'REVALIDATION_FAILED',
                run: () =>
                    args.afterCommit.revalidate({
                        vertical: args.vertical,
                        listingIds: [args.listingId]
                    })
            }
        ]
    });
    return { ...decision, warnings };
}
