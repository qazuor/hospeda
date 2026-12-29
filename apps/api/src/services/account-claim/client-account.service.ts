/**
 * What an operator does with an account before its customer claims it (HOS-354 §6.7):
 * create it, choose what the claim publishes, send the link and fix the email.
 *
 * @module services/account-claim/client-account
 */

import { randomUUID } from 'node:crypto';
import {
    accountAccessGrantModel,
    accountClaimModel,
    accountClosureModel,
    type DrizzleClient,
    type OwnedDraft,
    withTransaction
} from '@repo/db';
import {
    ACCOUNT_CLAIM_TTL_DAYS,
    type AccountClaimListingRef,
    type AccountCreateInput,
    type AccountCreateResult,
    type AccountDraftListings,
    RoleEnum,
    RoleGrantReason,
    ServiceErrorCode
} from '@repo/schemas';
import {
    entityNotFoundError,
    extractPostgresErrorCause,
    grantRole,
    ServiceError
} from '@repo/service-core';
import { buildUserSlug } from '../../lib/user-slug';
import { getAccountAccessService } from '../account-access/account-access';
import { readIncompleteListingIds } from '../listing-publication/listing-publish-completeness';
import { sendClaimInviteMail } from './account-claim-notices';
import { claimPreviewTokenOf, claimTokenOf, digestClaimToken } from './account-claim-token';

const DAY_MS = 24 * 60 * 60 * 1000;
/** An automatic resend does not replace a link sent this recently. */
const RESEND_QUIET_MS = 10 * 60 * 1000;

/** `error.reason` when the email already belongs to an account. */
export const ACCOUNT_EXISTS_REASON = 'ACCOUNT_EXISTS';

const accountExists = () =>
    new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'That email already has an account.',
        undefined,
        ACCOUNT_EXISTS_REASON
    );

/**
 * Creates an account for a customer: no password, unverified email, no mail. Its creator
 * gets access to it in the same transaction.
 *
 * @throws {ServiceError} ALREADY_EXISTS (`ACCOUNT_EXISTS`) when the email is taken; that
 *   account is not touched.
 */
export async function createClientAccount(input: {
    readonly operatorId: string;
    readonly data: AccountCreateInput;
    readonly now: Date;
}): Promise<AccountCreateResult> {
    const { operatorId, data, now } = input;
    const result = await withTransaction((tx) =>
        createClientAccountInTx({ tx, operatorId, data, now })
    );
    if ('conflict' in result) throw accountExists();
    return { accountId: result.userId, grantId: result.grantId };
}

/**
 * The body of {@link createClientAccount}, run inside the caller's transaction so an offer
 * creates the account and the agreement together, or neither (AC-18.1, D47).
 *
 * It never sends a mail and never checks `ACCOUNT_ACT_AS_CREATE`: that permission stays in
 * the HOS-354 route, not in this function.
 *
 * @param input.tx - The caller's transaction; the account, its USER role and the creator's
 *   access grant all commit or roll back with it.
 * @returns The new account (and the creator's grant), or `ACCOUNT_EXISTS` with the existing
 *   account id when the email is already taken (the offer publishes it as `details.userId`).
 */
export async function createClientAccountInTx(input: {
    readonly tx: DrizzleClient;
    readonly operatorId: string;
    readonly data: AccountCreateInput;
    readonly now: Date;
}): Promise<
    | { readonly userId: string; readonly grantId: string }
    | { readonly conflict: 'ACCOUNT_EXISTS'; readonly userId: string | null }
> {
    const { tx, operatorId, data, now } = input;
    const account = await accountClaimModel.createAccount(
        {
            email: data.email,
            displayName: data.name,
            slug: buildUserSlug({ name: data.name, email: data.email }),
            provisionedById: operatorId,
            now
        },
        tx
    );
    if (!account) {
        // `createAccount` inserts with `ON CONFLICT DO NOTHING`, so a race ends here without
        // aborting the caller's transaction. Return the existing account for `details.userId`.
        const userId = await accountClosureModel.findLiveAccountIdByEmail({
            tx,
            email: data.email
        });
        return { conflict: 'ACCOUNT_EXISTS', userId };
    }
    // Without a role the account could not even be read. It throws inside a transaction.
    await grantRole({
        userId: account.id,
        role: RoleEnum.USER,
        grantedBy: operatorId,
        reason: RoleGrantReason.ACCOUNT_PROVISIONED,
        ctx: { tx }
    });
    const grant = await accountAccessGrantModel.createApproved(
        {
            granteeUserId: operatorId,
            subjectUserId: account.id,
            requestedEmail: data.email,
            reason: RoleGrantReason.ACCOUNT_PROVISIONED,
            origin: 'CREATED',
            decidedById: operatorId,
            expiresAt: null,
            now
        },
        tx
    );
    return { userId: account.id, grantId: grant.id };
}

const incompleteIds = async (drafts: readonly OwnedDraft[]): Promise<ReadonlySet<string>> => {
    const incomplete = new Set<string>();
    for (const vertical of new Set(drafts.map((draft) => draft.vertical))) {
        const missing = await readIncompleteListingIds({
            vertical,
            listingIds: drafts.filter((draft) => draft.vertical === vertical).map(({ id }) => id)
        });
        for (const id of missing.keys()) incomplete.add(id);
    }
    return incomplete;
};

/** The drafts of an unclaimed account, and which of them could be published. */
export async function listClientDrafts(input: {
    readonly operatorId: string;
    readonly accountId: string;
    readonly now: Date;
}): Promise<AccountDraftListings> {
    const account = await getAccountAccessService().authorizeUnclaimed(input);
    const [drafts, chosen] = await Promise.all([
        accountClaimModel.listOwnedListings({ userId: account.id }),
        accountClaimModel.listListings({ userId: account.id })
    ]);
    const incomplete = await incompleteIds(drafts);
    const chosenIds = new Set(chosen.map(({ listingId }) => listingId));
    return {
        listings: drafts.map(({ vertical, id, name }) => ({
            vertical,
            id,
            name,
            ready: !incomplete.has(id),
            chosen: chosenIds.has(id)
        }))
    };
}

/** Replaces the live link of an account, and the preview tokens that hang from it. */
async function renewInvite(input: {
    readonly tx: DrizzleClient;
    readonly account: { readonly id: string; readonly email: string };
    readonly createdById: string | null;
    readonly now: Date;
}): Promise<{ readonly inviteId: string; readonly expiresAt: Date }> {
    const { tx, account, createdById, now } = input;
    const { id: userId, email } = account;
    const inviteId = randomUUID();
    const expiresAt = new Date(now.getTime() + ACCOUNT_CLAIM_TTL_DAYS * DAY_MS);
    await accountClaimModel.cancelInvites({ userId, now }, tx);
    await accountClaimModel.createInvite(
        {
            id: inviteId,
            userId,
            email,
            tokenDigest: digestClaimToken({ token: claimTokenOf({ inviteId }) }),
            createdById,
            now,
            expiresAt
        },
        tx
    );
    for (const { id, listingId } of await accountClaimModel.listListings({ userId }, tx)) {
        await accountClaimModel.rekeyListing(
            { id, previewTokenDigest: previewDigestOf({ inviteId, listingId }) },
            tx
        );
    }
    return { inviteId, expiresAt };
}

const previewDigestOf = (input: { readonly inviteId: string; readonly listingId: string }) =>
    digestClaimToken({ token: claimPreviewTokenOf(input) });

/**
 * Locks the account and reads it, now that nobody else can change it. What was read before the
 * lock is not to be used after it: its email may have been corrected meanwhile.
 *
 * @returns The account, or `null` when it no longer waits for its customer.
 */
const lockUnclaimed = async (tx: DrizzleClient, userId: string) => {
    const account = await accountClosureModel.lockAccount({ tx, userId });
    return account && (await accountClaimModel.isUnclaimed({ userId }, tx)) ? account : null;
};

/**
 * Sends the customer the link that claims the account, and stores what it publishes. The
 * previous link stops working.
 *
 * @throws {ServiceError} NOT_FOUND for an account or a listing that is not the operator's to
 *   prepare; VALIDATION_ERROR (`LISTING_INCOMPLETE`) for a listing that could not be published.
 */
export async function inviteClient(input: {
    readonly operatorId: string;
    readonly accountId: string;
    readonly listings: readonly AccountClaimListingRef[];
    readonly now: Date;
}): Promise<{ readonly expiresAt: Date }> {
    const { operatorId, accountId, listings, now } = input;
    await getAccountAccessService().authorizeUnclaimed(input);
    const drafts = await accountClaimModel.listOwnedListings({ userId: accountId });
    const wanted = new Set(listings.map(({ vertical, id }) => `${vertical}:${id}`));
    const chosen = drafts.filter(({ vertical, id }) => wanted.has(`${vertical}:${id}`));
    if (chosen.length !== wanted.size) throw entityNotFoundError({ entityName: 'Listing' });
    if ((await incompleteIds(chosen)).size > 0) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Only complete listings can be published by the claim.',
            undefined,
            'LISTING_INCOMPLETE'
        );
    }
    return withTransaction(async (tx) => {
        const account = await lockUnclaimed(tx, accountId);
        if (!account) throw entityNotFoundError({ entityName: 'Account' });
        await accountClaimModel.replaceListings(
            {
                userId: accountId,
                preparedById: operatorId,
                listings: chosen.map(({ vertical, id }) => ({
                    vertical,
                    listingId: id,
                    // The invite gives it its own below.
                    previewTokenDigest: previewDigestOf({ inviteId: randomUUID(), listingId: id })
                }))
            },
            tx
        );
        const invite = await renewInvite({ tx, account, createdById: operatorId, now });
        await sendClaimInviteMail({
            tx,
            account,
            ...invite,
            listingNames: chosen.map(({ name }) => name),
            reminder: false
        });
        return { expiresAt: invite.expiresAt };
    });
}

/**
 * Corrects the email of an unclaimed account. The link that went to the old one stops working.
 *
 * @throws {ServiceError} ALREADY_EXISTS (`ACCOUNT_EXISTS`) when the new email is taken.
 */
export async function changeClientEmail(input: {
    readonly operatorId: string;
    readonly accountId: string;
    readonly email: string;
    readonly now: Date;
}): Promise<{ readonly email: string }> {
    const { accountId, email, now } = input;
    const account = await getAccountAccessService().authorizeUnclaimed(input);
    if (account.email === email) return { email };
    try {
        await withTransaction(async (tx) => {
            await lockUnclaimed(tx, accountId);
            const changed = await accountClaimModel.changeEmail(
                { userId: accountId, email, now },
                tx
            );
            if (!changed) throw entityNotFoundError({ entityName: 'Account' });
            await accountClaimModel.cancelInvites({ userId: accountId, now }, tx);
        });
    } catch (error) {
        if (extractPostgresErrorCause(error)?.code === '23505') throw accountExists();
        throw error;
    }
    return { email };
}

/**
 * Sends the claim link again without an operator, keeping what it publishes: the reminder,
 * or somebody proving the mailbox by another way (password reset, sign-up, Google). Those can
 * be started by anybody who knows the email, so they repeat a link that still works instead of
 * replacing it, and at most once every {@link RESEND_QUIET_MS}.
 *
 * @param input.onlyFirst - The activation link of an agreement (HOS-3371): send it only when
 *   the account is not blocked, has an active agreement and no link at its current email that
 *   still works or was created since the first activation. Decided under the account lock, so concurrent callers send it once.
 * @returns Whether the account waits for its customer. When it does not, nothing is sent. With
 *   `onlyFirst`, whether this call sent the link.
 */
export async function resendClaimLink(input: {
    readonly userId: string;
    readonly reminder?: boolean;
    readonly now?: Date;
    readonly onlyFirst?: boolean;
}): Promise<boolean> {
    const { userId, reminder = false, now = new Date(), onlyFirst = false } = input;
    return withTransaction(async (tx) => {
        const account = await lockUnclaimed(tx, userId);
        if (!account) return false;
        if (onlyFirst && !(await accountClaimModel.needsActivationLink({ userId, now }, tx)))
            return false;
        const live = await accountClaimModel.findLiveInviteOf({ userId, now }, tx);
        const wasJustSent = live && now.getTime() - live.createdAt.getTime() < RESEND_QUIET_MS;
        if (wasJustSent) return true;
        // A reminder is a new link: the time to use it starts again.
        const repeated = live && !reminder ? live : null;
        const invite = repeated
            ? { inviteId: repeated.id, expiresAt: repeated.expiresAt }
            : await renewInvite({ tx, account, createdById: null, now });
        const chosen = new Set(
            (await accountClaimModel.listListings({ userId }, tx)).map(({ listingId }) => listingId)
        );
        const drafts = await accountClaimModel.listOwnedListings({ userId }, tx);
        await sendClaimInviteMail({
            tx,
            account,
            ...invite,
            listingNames: drafts.filter(({ id }) => chosen.has(id)).map(({ name }) => name),
            reminder,
            ...(repeated ? { occurrence: String(Math.floor(now.getTime() / RESEND_QUIET_MS)) } : {})
        });
        return true;
    });
}
