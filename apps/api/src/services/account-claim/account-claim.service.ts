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
    type OwnedDraft,
    withTransaction
} from '@repo/db';
import type { AccountClaimInput, AccountClaimResult, AccountClaimView } from '@repo/schemas';
import {
    acquireIntegrationRelayLock,
    entityNotFoundError,
    pseudonymiseIntegrationDataOfUser
} from '@repo/service-core';
import type { Context } from 'hono';
import { getAuth } from '../../lib/auth';
import { linkAnonymousConversations } from '../../lib/link-anonymous-conversations';
import { readCurrentTrialPlanDays } from '../../routes/plan-catalog/public/read-sellable-catalog';
import { apiLogger } from '../../utils/logger';
import { fingerprintAddress } from '../email-outbox/bounced-address-log';
import { publishClaimedListings } from './account-claim-publication';
import { claimPreviewTokenOf, digestClaimToken } from './account-claim-token';

/** An expired, used, replaced or cancelled link is the same as one that never existed. */
const linkNotFound = () => entityNotFoundError({ entityName: 'Claim link' });

/** The listings of an account by id, to name the ones a claim publishes. */
export const ownedListingsById = async (input: {
    readonly userId: string;
}): Promise<ReadonlyMap<string, OwnedDraft>> =>
    new Map((await accountClaimModel.listOwnedListings(input)).map((item) => [item.id, item]));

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
    const [chosen, owned] = await Promise.all([
        accountClaimModel.listListings({ userId }),
        ownedListingsById({ userId })
    ]);
    const listings = chosen.flatMap(({ vertical, listingId }) => {
        const listing = owned.get(listingId);
        if (!listing) return [];
        const { slug, name } = listing;
        return [
            { vertical, slug, name, previewToken: claimPreviewTokenOf({ inviteId, listingId }) }
        ];
    });
    const trials: AccountClaimView['trials'] = [];
    for (const vertical of new Set(listings.map((listing) => listing.vertical))) {
        const days = await readCurrentTrialPlanDays({ vertical });
        if (days) trials.push({ vertical, days });
    }
    return {
        email: invite.email,
        name: invite.displayName,
        expiresAt: invite.expiresAt,
        listings,
        trials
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
 * @returns Whether it was removed; `false` when it was claimed or invited meanwhile.
 */
export async function removeUnclaimedAccount(input: {
    readonly userId: string;
    readonly now: Date;
    readonly spareLiveInvite?: boolean;
}): Promise<boolean> {
    const { userId, now, spareLiveInvite = false } = input;
    return withTransaction(async (tx) => {
        // The relay lock goes before any of ours, like in every account closure (HOS-2780).
        await acquireIntegrationRelayLock({ tx });
        await accountClosureModel.lockAccount({ tx, userId });
        if (!(await accountClaimModel.isUnclaimed({ userId }, tx))) return false;
        if (spareLiveInvite && (await accountClaimModel.findLiveInviteOf({ userId, now }, tx))) {
            return false;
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
        return true;
    });
}

/**
 * «I did not ask for this»: removes the account behind the link.
 *
 * @throws {ServiceError} NOT_FOUND for any link that is no longer worth anything.
 */
export async function rejectClaim(input: {
    readonly token: string;
    readonly now: Date;
}): Promise<{ readonly removed: true }> {
    const invite = await accountClaimModel.findLiveInvite({
        tokenDigest: digestClaimToken(input),
        now: input.now
    });
    if (!invite || !(await removeUnclaimedAccount({ userId: invite.userId, now: input.now }))) {
        throw linkNotFound();
    }
    apiLogger.info({ userId: invite.userId }, '[account-claim] Rejected by the customer');
    return { removed: true };
}
