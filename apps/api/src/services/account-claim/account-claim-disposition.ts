/**
 * Whether a claimed draft may still publish on its own after having to wait for an agreement
 * (HOS-4544, AC-18.8, AC-19.7, AC-20.3). The wait belongs to the agreement, never to one of its
 * versions: replacing V1 with V2 closes nothing. Every claim and sign-in rechecks it under the
 * customer lock, because no writer that closes an offer tells the claim.
 *
 * @module services/account-claim/account-claim-disposition
 */

import {
    accountClaimModel,
    type ClaimAgreement,
    type ClaimListing,
    type DrizzleClient,
    withTransaction
} from '@repo/db';
import {
    findLiveAgreementVerticals,
    lockCustomerRow,
    readAgreementPublicationBlock
} from '@repo/service-core';
import { getClock } from '../../utils/clock';

/** The agreement a draft waits for and what that leaves the claim to do. */
export interface ClaimResumption {
    readonly waitingAgreementId: string;
    readonly resumeDisposition: NonNullable<ClaimListing['resumeDisposition']>;
}

/**
 * The agreement a draft that never waited has to answer to: one that was still open, or closed,
 * after the draft was prepared. A closure without activation wins over anything newer.
 */
const agreementOfDraft = (
    all: readonly ClaimAgreement[],
    preparedAt: Date
): ClaimAgreement | undefined => {
    const since = (at: Date | null) => at !== null && at >= preparedAt;
    return (
        all.find((one) => one.status === 'WITHDRAWN' && since(one.endedAt)) ??
        all.find((one) => one.status === 'ENDED' && since(one.endedAt)) ??
        all.find((one) => one.status === 'OFFERED') ??
        all.find((one) => one.status === 'ACTIVE' && since(one.firstActivatedAt))
    );
};

/**
 * Reads what each draft may still do, without writing it.
 *
 * @param input.tx - The caller's transaction or client
 * @param input.userId - The customer
 * @param input.listings - The drafts to resolve
 * @returns By claim row id; a draft that never had to wait has no entry
 */
export async function readClaimResumptions(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly listings: readonly ClaimListing[];
}): Promise<ReadonlyMap<string, ClaimResumption>> {
    const { tx, userId, listings } = input;
    const resumptions = new Map<string, ClaimResumption>();
    const all = await accountClaimModel.listClaimAgreements({ userId }, tx);
    if (all.length === 0) return resumptions;
    // The one place that decides whether an offer still blocks, expiry and late job included.
    const stillBlocks =
        (await readAgreementPublicationBlock({ tx, userId, now: getClock().clock.now() })) !== null;
    const covered = await findLiveAgreementVerticals({ userId, tx });
    for (const listing of listings) {
        const agreement =
            all.find((one) => one.id === listing.waitingAgreementId) ??
            agreementOfDraft(all, listing.createdAt);
        if (!agreement) continue;
        const { status } = agreement;
        const explicit =
            listing.resumeDisposition === 'EXPLICIT_PUBLICATION_REQUIRED' ||
            status === 'WITHDRAWN' ||
            (status === 'OFFERED' ? !stillBlocks : !covered.includes(listing.vertical));
        resumptions.set(listing.id, {
            waitingAgreementId: agreement.id,
            resumeDisposition: explicit
                ? 'EXPLICIT_PUBLICATION_REQUIRED'
                : status === 'OFFERED'
                  ? 'WAITING_AGREEMENT'
                  : 'AUTO'
        });
    }
    return resumptions;
}

/**
 * Resolves and stores the disposition of the pending drafts before any of them is published.
 * It reads the drafts itself, under the customer lock: rows read earlier could undo what
 * another sign-in stored meanwhile.
 *
 * @param input.userId - The customer
 * @returns The drafts still pending, and by claim row id the disposition of those that had to
 * wait
 */
export async function persistClaimResumptions(input: { readonly userId: string }): Promise<{
    readonly pending: readonly ClaimListing[];
    readonly resumptions: ReadonlyMap<string, ClaimResumption>;
}> {
    const { userId } = input;
    return withTransaction(async (tx) => {
        await lockCustomerRow({ tx, userId });
        const pending = await accountClaimModel.listListings({ userId, onlyPending: true }, tx);
        const resumptions = await readClaimResumptions({ tx, userId, listings: pending });
        for (const [id, resumption] of resumptions)
            await accountClaimModel.setListingResumption({ id, ...resumption }, tx);
        return { pending, resumptions };
    });
}
