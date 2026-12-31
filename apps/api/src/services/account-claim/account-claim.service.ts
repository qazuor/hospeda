/**
 * What the customer does with the link (HOS-354 §6.7): look at what was prepared, claim the
 * account, or say they never asked for it.
 *
 * @module services/account-claim/account-claim
 */

import { randomUUID } from 'node:crypto';
import {
    accountClaimModel,
    accountClosureModel,
    buildAccountEmailPseudonym,
    getDb,
    type OwnedDraft,
    withTransaction
} from '@repo/db';
import type { AccountClaimInput, AccountClaimResult, AccountClaimView } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import {
    acquireIntegrationRelayLock,
    entityNotFoundError,
    findLiveAgreementVerticals,
    pseudonymiseIntegrationDataOfUser,
    readAgreementPublicationBlock,
    ServiceError
} from '@repo/service-core';
import type { Context } from 'hono';
import { getAuth } from '../../lib/auth';
import { linkAnonymousConversations } from '../../lib/link-anonymous-conversations';
import { readCurrentTrialPlanDays } from '../../routes/plan-catalog/public/read-sellable-catalog';
import { getListingPublicationPorts } from '../../utils/listing-publication/ports';
import { apiLogger } from '../../utils/logger';
import { fingerprintAddress } from '../email-outbox/bounced-address-log';
import { readClaimResumptions } from './account-claim-disposition';
import { notifyClaimOperator } from './account-claim-notices';
import { publishClaimedListings } from './account-claim-publication';
import { claimPreviewTokenOf, digestClaimToken } from './account-claim-token';

/** An expired, used, replaced or cancelled link is the same as one that never existed. */
const linkNotFound = () => entityNotFoundError({ entityName: 'Claim link' });

/** The customer has an agreement, so the account is a paying customer and cannot be removed. */
const agreementBlocksRemoval = () =>
    new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'This account has an agreement with Hospeda.',
        undefined,
        'ACCOUNT_HAS_AGREEMENT'
    );

/** The listings of an account by id, to name the ones a claim publishes. */
export const ownedListingsById = async (input: {
    readonly userId: string;
}): Promise<ReadonlyMap<string, OwnedDraft>> =>
    new Map((await accountClaimModel.listOwnedListings(input)).map((item) => [item.id, item]));

/**
 * The verticals publication would refuse for the pending proposal: only an uncovered one reads the
 * agreement block, so an independent title publishes its draft anyway. Same coverage read as
 * `publishListing`.
 */
const uncoveredVerticals = async (input: {
    readonly userId: string;
    readonly chosen: Awaited<ReturnType<typeof accountClaimModel.listListings>>;
}): Promise<ReadonlySet<string>> => {
    const { userId, chosen } = input;
    const { billing } = getListingPublicationPorts();
    const uncovered = await Promise.all(
        [...new Set(chosen.map(({ vertical }) => vertical))].map(async (vertical) => {
            const { covered } = await billing.coverage({ userId, vertical });
            return covered ? [] : [vertical];
        })
    );
    return new Set(uncovered.flat());
};

/**
 * What the customer is about to accept. It does not use the link up.
 *
 * @throws {ServiceError} NOT_FOUND for any link that is no longer worth anything.
 */
export async function viewClaim(input: {
    readonly token: string;
    readonly now: Date;
}): Promise<AccountClaimView> {
    const invite = await accountClaimModel.findLiveInvite({
        tokenDigest: digestClaimToken(input),
        now: input.now
    });
    if (!invite) throw linkNotFound();
    const { id: inviteId, userId } = invite;
    const [chosen, owned, coveredByAgreement, agreementBlock] = await Promise.all([
        accountClaimModel.listListings({ userId }),
        ownedListingsById({ userId }),
        findLiveAgreementVerticals({ userId }),
        readAgreementPublicationBlock({ tx: getDb(), userId, now: input.now })
    ]);
    // Only the fact travels: the preview never names the proposal (AC-19.1).
    const pendingAgreementResponse = agreementBlock !== null;
    const waiting = pendingAgreementResponse
        ? await uncoveredVerticals({ userId, chosen })
        : new Set<string>();
    const resumptions = await readClaimResumptions({ tx: getDb(), userId, listings: chosen });
    const listings = chosen.flatMap(({ id, vertical, listingId }) => {
        const listing = owned.get(listingId);
        if (!listing) return [];
        const { slug, name } = listing;
        const needsPublishPress =
            resumptions.get(id)?.resumeDisposition === 'EXPLICIT_PUBLICATION_REQUIRED';
        return [
            {
                vertical,
                slug,
                name,
                previewToken: claimPreviewTokenOf({ inviteId, listingId }),
                waitsForProposal: !needsPublishPress && waiting.has(vertical),
                needsPublishPress
            }
        ];
    });
    const trials: AccountClaimView['trials'] = [];
    const trialVerticals = pendingAgreementResponse
        ? []
        : new Set(listings.map((listing) => listing.vertical));
    for (const vertical of trialVerticals) {
        // AC-18.8: no trial starts in a vertical the agreement covers, or is about to cover.
        if (coveredByAgreement.includes(vertical)) continue;
        const days = await readCurrentTrialPlanDays({ vertical });
        if (days) trials.push({ vertical, days });
    }
    return {
        email: invite.email,
        name: invite.displayName,
        expiresAt: invite.expiresAt,
        listings,
        trials,
        pendingAgreementResponse
    };
}

/** Signs the customer in with the password they just chose. The claim stands either way. */
async function signIn(input: {
    readonly c: Context;
    readonly email: string;
    readonly password: string;
}): Promise<boolean> {
    const { c, email, password } = input;
    try {
        const { headers } = await getAuth().api.signInEmail({
            headers: c.req.raw.headers,
            body: { email, password },
            returnHeaders: true
        });
        for (const cookie of headers.getSetCookie()) {
            c.header('Set-Cookie', cookie, { append: true });
        }
        return true;
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            '[account-claim] Claimed, but could not sign in'
        );
        return false;
    }
}

/**
 * Claims the account: the email is verified, the password is the customer's and the chosen
 * listings go live. `claimed_at` is also when the terms were accepted: the request does not
 * validate without accepting them, and nothing else writes it.
 *
 * @throws {ServiceError} NOT_FOUND for any link that is no longer worth anything.
 */
export async function claimAccount(input: {
    readonly c: Context;
    readonly data: AccountClaimInput;
    readonly now: Date;
}): Promise<AccountClaimResult> {
    const { c, data, now } = input;
    const tokenDigest = digestClaimToken({ token: data.token });
    // Before the hash: a wrong token must not cost one.
    const invite = await accountClaimModel.findLiveInvite({ tokenDigest, now });
    if (!invite) throw linkNotFound();
    const passwordHash = await (await getAuth().$context).password.hash(data.password);
    const claimed = await withTransaction(async (tx) => {
        await accountClosureModel.lockAccount({ tx, userId: invite.userId });
        const result = await accountClaimModel.claim(
            { tokenDigest, passwordHash, credentialId: randomUUID(), now },
            tx
        );
        if (!result) throw linkNotFound();
        return result;
    });
    const { userId, email } = claimed;
    apiLogger.info({ userId }, '[account-claim] Account claimed');
    await linkAnonymousConversations({ userId, email });
    // Before signing in, which would start the same publication on its own.
    const listings = await publishClaimedListings({ userId });
    return { listings, signedIn: await signIn({ c, email, password: data.password }) };
}

/**
 * Removes an account nobody claimed, with everything prepared in it. The mailbox is freed.
 *
 * @param input.spareLiveInvite - Leaves it alone when its customer has a usable link.
 * @returns Whether it was removed, and whether an agreement kept it (`AGREEMENT`). An
 *   account with an agreement in `OFFERED`, `ACTIVE` or `ENDED` is never removed
 *   (HOS-3347, AC-18.6): it is a paying customer.
 */
export async function removeUnclaimedAccount(input: {
    readonly userId: string;
    readonly now: Date;
    readonly spareLiveInvite?: boolean;
}): Promise<{ readonly removed: boolean; readonly blockedBy: 'AGREEMENT' | null }> {
    const { userId, now, spareLiveInvite = false } = input;
    return withTransaction(async (tx) => {
        // The relay lock goes before any of ours, like in every account closure (HOS-2780).
        await acquireIntegrationRelayLock({ tx });
        await accountClosureModel.lockAccount({ tx, userId });
        if (!(await accountClaimModel.isUnclaimed({ userId }, tx)))
            return { removed: false, blockedBy: null };
        if (await accountClaimModel.accountHasBindingAgreement({ userId }, tx)) {
            return { removed: false, blockedBy: 'AGREEMENT' };
        }
        if (spareLiveInvite && (await accountClaimModel.findLiveInviteOf({ userId, now }, tx))) {
            return { removed: false, blockedBy: null };
        }
        await accountClaimModel.cancelInvites({ userId, now }, tx);
        await accountClaimModel.removePrepared(
            { userId, emailPseudonym: buildAccountEmailPseudonym({ userId }).email, now },
            tx
        );
        await accountClosureModel.closeAccount({
            tx,
            userId,
            actorId: userId,
            at: now,
            fingerprintAddress
        });
        await pseudonymiseIntegrationDataOfUser({ tx, userId });
        return { removed: true, blockedBy: null };
    });
}

/**
 * «I did not ask for this»: removes the account behind the link.
 *
 * @throws {ServiceError} NOT_FOUND for any link that is no longer worth anything;
 *   ALREADY_EXISTS (`ACCOUNT_HAS_AGREEMENT`) when the account has an agreement: it stays,
 *   the link stays usable, and the operator who created it is told (HOS-3347, AC-18.6).
 */
export async function rejectClaim(input: {
    readonly token: string;
    readonly now: Date;
}): Promise<{ readonly removed: true }> {
    const invite = await accountClaimModel.findLiveInvite({
        tokenDigest: digestClaimToken(input),
        now: input.now
    });
    if (!invite) throw linkNotFound();
    const { removed, blockedBy } = await removeUnclaimedAccount({
        userId: invite.userId,
        now: input.now
    });
    if (blockedBy === 'AGREEMENT') {
        if (invite.provisionedById)
            await notifyClaimOperator({
                operatorId: invite.provisionedById,
                accountId: invite.userId,
                kind: 'REJECTED_WITH_AGREEMENT',
                listingNames: []
            });
        throw agreementBlocksRemoval();
    }
    if (!removed) throw linkNotFound();
    apiLogger.info({ userId: invite.userId }, '[account-claim] Rejected by the customer');
    return { removed: true };
}
