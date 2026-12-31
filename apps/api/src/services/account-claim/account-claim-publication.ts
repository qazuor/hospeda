/**
 * Publishes what a claim promised (HOS-354 §6.7), with the customer as the actor and through
 * the same service as the «Publish» button, so every control runs again.
 *
 * It is idempotent. What an interruption leaves undone stays pending and is done the next
 * time the customer signs in. So does a listing whose vertical has an agreement that gives no
 * service yet: publishing it would start the free trial the claim page did not announce
 * (HOS-3373, AC-18.8). A draft that had to wait for an agreement never starts a trial, and one
 * that agreement did not end up covering waits for the customer's Publish press (HOS-4544).
 *
 * @module services/account-claim/account-claim-publication
 */

import { accountClaimModel, type ClaimListing } from '@repo/db';
import {
    type AccountClaimResult,
    PublicationStatusEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { findLiveAgreementVerticals, ServiceError } from '@repo/service-core';
import { findActiveUserForActor } from '../../middlewares/active-user-lookup';
import { buildActorForUser } from '../../middlewares/actor';
import { apiLogger } from '../../utils/logger';
import { captureAccommodationPublished } from '../listing-publication/accommodation-published-analytics';
import { ListingPublicationService } from '../listing-publication/listing-publication.service';
import { persistClaimResumptions } from './account-claim-disposition';
import { notifyClaimOperator } from './account-claim-notices';
import { claimRefusalReason } from './claim-refusal-reason';

type SettledListing = AccountClaimResult['listings'][number];

/** Refusals that say nothing about the listing: they are tried again. */
const TRANSIENT: ReadonlySet<string> = new Set([
    ServiceErrorCode.INTERNAL_ERROR,
    ServiceErrorCode.SERVICE_UNAVAILABLE
]);

const statusOf = async (userId: string, listingId: string) =>
    (await accountClaimModel.listOwnedListings({ userId })).find(({ id }) => id === listingId)
        ?.publicationStatus;

/**
 * Publishes the listings a claimed account still has pending.
 *
 * @param input.userId - The customer. Nothing happens when they are not an active account.
 * @returns Every listing of the claim and how it ended. It never throws for a listing.
 */
export async function publishClaimedListings(input: {
    readonly userId: string;
}): Promise<SettledListing[]> {
    const { userId } = input;
    const owned = new Map(
        (await accountClaimModel.listOwnedListings({ userId })).map((item) => [item.id, item])
    );
    const pending = await accountClaimModel.listListings({ userId, onlyPending: true });
    const settled: SettledListing[] = [];
    const failedBy = new Map<string, string[]>();
    if (pending.length === 0) return settled;
    const actor = await buildActorForUser({ user: await findActiveUserForActor({ userId }) });
    if (actor.id !== userId) return settled;
    const service = new ListingPublicationService();
    const { pending: stillPending, resumptions } = await persistClaimResumptions({ userId });
    // Another sign-in may have settled some since `pending` was read: those keep their result.
    const open = new Set(stillPending.map(({ id }) => id));
    const stored = new Map(
        open.size === pending.length
            ? []
            : (await accountClaimModel.listListings({ userId })).map((row) => [row.id, row])
    );
    const storedResult = (id: string): Pick<SettledListing, 'state' | 'reason'> => {
        const row = stored.get(id);
        if (row?.publishedAt) return { state: 'PUBLISHED', reason: null };
        const reason = row?.failureReason ?? null;
        return { state: reason ? 'FAILED' : 'PENDING', reason };
    };

    const publish = async ({
        id,
        vertical,
        listingId
    }: ClaimListing): Promise<Pick<SettledListing, 'state' | 'reason'>> => {
        let reason: string | null = null;
        const waited = resumptions.get(id);
        if (
            waited?.resumeDisposition === 'EXPLICIT_PUBLICATION_REQUIRED' &&
            (await statusOf(userId, listingId)) !== PublicationStatusEnum.PUBLISHED
        )
            return { state: 'PENDING', reason: null };
        try {
            const data = await service.publish({
                actor,
                id: listingId,
                vertical,
                // The claim preview uses this same live-child predicate. Re-read it inside
                // PB1's lock, after coverage: ACTIVE -> SUSPENDED stays live, so it cannot
                // turn missing coverage into an unannounced trial. Existing coverage wins.
                // Consent to a trial is never inferred from the offer being gone.
                trialStartBlocked: async () =>
                    waited !== undefined ||
                    (await findLiveAgreementVerticals({ userId })).includes(vertical)
            });
            if (vertical === VerticalEnum.ACCOMMODATION) {
                captureAccommodationPublished({
                    actorId: userId,
                    accommodation: data as Parameters<
                        typeof captureAccommodationPublished
                    >[0]['accommodation']
                });
            }
        } catch (error) {
            // Another request of the same customer may have published it meanwhile.
            if ((await statusOf(userId, listingId)) !== PublicationStatusEnum.PUBLISHED) {
                if (!(error instanceof ServiceError) || TRANSIENT.has(error.code)) throw error;
                // An unanswered offer is a wait, not a failure (AC-18.8).
                if (
                    error.reason === 'TRIAL_START_BLOCKED' ||
                    error.reason === 'AGREEMENT_RESPONSE_REQUIRED' ||
                    error.reason === 'AGREEMENT_RESPONSE_CLOSING'
                )
                    return { state: 'PENDING', reason: null };
                reason = claimRefusalReason(error);
            }
        }
        await accountClaimModel.settleListing({ id, now: new Date(), failureReason: reason });
        return { state: reason ? 'FAILED' : 'PUBLISHED', reason };
    };

    for (const item of pending) {
        const listing = owned.get(item.listingId);
        const base = {
            vertical: item.vertical,
            id: item.listingId,
            slug: listing?.slug ?? '',
            name: listing?.name ?? ''
        };
        if (!open.has(item.id)) {
            settled.push({ ...base, ...storedResult(item.id) });
            continue;
        }
        try {
            const result = await publish(item);
            const { reason } = result;
            settled.push({ ...base, ...result });
            if (reason && item.preparedById) {
                const names = failedBy.get(item.preparedById) ?? [];
                failedBy.set(item.preparedById, [...names, base.name]);
            }
        } catch (error) {
            apiLogger.error(
                {
                    userId,
                    listingId: item.listingId,
                    error: error instanceof Error ? error.message : String(error)
                },
                '[account-claim] Could not publish now; it stays pending'
            );
            settled.push({ ...base, state: 'PENDING', reason: null });
        }
    }
    for (const [operatorId, listingNames] of failedBy) {
        await notifyClaimOperator({
            operatorId,
            accountId: userId,
            kind: 'PUBLISH_FAILED',
            listingNames
        });
    }
    return settled;
}

/** Completes an interrupted claim when its customer signs in. Never throws. */
export async function resumeClaimPublication(input: { readonly userId: string }): Promise<void> {
    try {
        if (await accountClaimModel.hasPendingPublication(input)) {
            await publishClaimedListings(input);
        }
    } catch (error) {
        apiLogger.error(
            {
                userId: input.userId,
                error: error instanceof Error ? error.message : String(error)
            },
            '[account-claim] Could not resume a publication'
        );
    }
}
