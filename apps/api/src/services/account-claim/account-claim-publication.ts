/**
 * Publishes what a claim promised (HOS-354 §6.7), with the customer as the actor and through
 * the same service as the «Publish» button, so every control runs again.
 *
 * It is idempotent. What an interruption leaves undone stays pending and is done the next
 * time the customer signs in. So does a listing whose vertical has an agreement that gives no
 * service yet: publishing it would start the free trial the claim page did not announce
 * (HOS-3373, AC-18.8).
 *
 * @module services/account-claim/account-claim-publication
 */

import { accountClaimModel, type ClaimListing, TITLE_EMITTING_STATUSES } from '@repo/db';
import {
    type AccountClaimResult,
    PublicationStatusEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    findLiveAgreementChildTerms,
    findLiveAgreementVerticals,
    ServiceError
} from '@repo/service-core';
import { findActiveUserForActor } from '../../middlewares/active-user-lookup';
import { buildActorForUser } from '../../middlewares/actor';
import { apiLogger } from '../../utils/logger';
import { captureAccommodationPublished } from '../listing-publication/accommodation-published-analytics';
import { ListingPublicationService } from '../listing-publication/listing-publication.service';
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
 * The verticals whose live agreement gives no service: offered and not accepted yet, or
 * suspended. They come from the read the claim page uses to leave a trial out, so what it
 * announces is what happens.
 */
async function verticalsWaitingForAgreement(input: {
    readonly userId: string;
}): Promise<ReadonlySet<string>> {
    const { userId } = input;
    const waiting = new Set<string>();
    for (const vertical of await findLiveAgreementVerticals({ userId })) {
        const child = await findLiveAgreementChildTerms({ userId, vertical });
        if (!child || !(TITLE_EMITTING_STATUSES as readonly string[]).includes(child.status))
            waiting.add(vertical);
    }
    return waiting;
}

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
    const waiting = await verticalsWaitingForAgreement({ userId });

    const publish = async ({ id, vertical, listingId }: ClaimListing) => {
        let reason: string | null = null;
        try {
            const data = await service.publish({ actor, id: listingId, vertical });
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
                reason = claimRefusalReason(error);
            }
        }
        await accountClaimModel.settleListing({ id, now: new Date(), failureReason: reason });
        return reason;
    };

    for (const item of pending) {
        const listing = owned.get(item.listingId);
        const base = {
            vertical: item.vertical,
            id: item.listingId,
            slug: listing?.slug ?? '',
            name: listing?.name ?? ''
        };
        if (waiting.has(item.vertical)) {
            settled.push({ ...base, state: 'PENDING', reason: null });
            continue;
        }
        try {
            const reason = await publish(item);
            settled.push({ ...base, state: reason ? 'FAILED' : 'PUBLISHED', reason });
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
