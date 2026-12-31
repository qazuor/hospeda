/**
 * Reads and writes of accounts an operator created and their customer has not claimed yet
 * (HOS-354 §6.7): the invites, the listings they publish and the state of the account.
 *
 * It decides nothing. Every state change is conditional on the state it leaves, so two
 * submits of the same link cannot both win.
 */
import {
    and,
    asc,
    desc,
    eq,
    exists,
    gt,
    inArray,
    isNotNull,
    isNull,
    lte,
    ne,
    not,
    or,
    sql
} from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accountAccessGrants } from '../../schemas/account-access/account_access_grant.dbschema.ts';
import { accountAccessSessions } from '../../schemas/account-access/account_access_session.dbschema.ts';
import { accountClaimInvites } from '../../schemas/account-access/account_claim_invite.dbschema.ts';
import {
    accountClaimListings,
    type ClaimResumeDisposition
} from '../../schemas/account-access/account_claim_listing.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import {
    LISTING_PREVIEW_ENTITY_TYPES,
    type ListingPreviewEntityType
} from '../../schemas/listing/listing-preview-link.dbschema.ts';
import { accounts } from '../../schemas/user/account.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import { agreements } from '../../schemas/vertical/agreement.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { accountClaimAgreementQueries } from './account-claim-agreement.queries.ts';
import { isUnclaimed, wentToCurrentEmail } from './account-claim-conditions.ts';

/** An invite that can still be used, with its account. */
export interface LiveClaimInvite {
    readonly id: string;
    readonly userId: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly expiresAt: Date;
    /** The operator who created the account (not necessarily who sent this invite). */
    readonly provisionedById: string | null;
}

/** A listing a claim publishes, with what the customer needs to recognise it. */
export interface ClaimListing {
    readonly id: string;
    readonly vertical: ListingPreviewEntityType;
    readonly listingId: string;
    readonly preparedById: string | null;
    readonly publishedAt: Date | null;
    readonly failureReason: string | null;
    readonly createdAt: Date;
    readonly waitingAgreementId: string | null;
    readonly resumeDisposition: ClaimResumeDisposition | null;
}

/** An unpublished listing of an account. */
export interface OwnedDraft {
    readonly vertical: ListingPreviewEntityType;
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly publicationStatus: string;
}

const TABLES = { accommodation: accommodations, venue: venues, experience: experiences } as const;
const VERTICALS = LISTING_PREVIEW_ENTITY_TYPES;

const clientOf = (tx?: DrizzleClient): DrizzleClient => tx ?? getDb();

/**
 * Agreement statuses that block an unclaimed account from being removed (HOS-3347,
 * AC-18.6): `WITHDRAWN` does not count because nothing is owed on it.
 */
const BINDING_AGREEMENT_STATUSES = ['OFFERED', 'ACTIVE', 'ENDED'] as const;

/** Condition of an invite nobody used, cancelled or let expire. */
const isLiveInvite = (now: Date) =>
    and(
        isNull(accountClaimInvites.consumedAt),
        isNull(accountClaimInvites.cancelledAt),
        gt(accountClaimInvites.expiresAt, now)
    );

/** Unclaimed accounts, their invites and what they publish. */
export const accountClaimModel = {
    ...accountClaimAgreementQueries,

    /** Creates an account with no password, an unverified email and no claim. */
    async createAccount(
        input: {
            readonly email: string;
            readonly displayName: string;
            readonly slug: string;
            readonly provisionedById: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<{ readonly id: string } | null> {
        const { now, ...values } = input;
        const [row] = await tx
            .insert(users)
            .values({ ...values, emailVerified: false, provisionedAt: now })
            .onConflictDoNothing({ target: users.email })
            .returning({ id: users.id });
        return row ?? null;
    },

    /** Whether the account waits for its customer to claim it. */
    async isUnclaimed(input: { readonly userId: string }, tx?: DrizzleClient): Promise<boolean> {
        const [row] = await clientOf(tx)
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.id, input.userId), isUnclaimed))
            .limit(1);
        return row !== undefined;
    },

    /**
     * Whether the account holds an agreement in `OFFERED`, `ACTIVE` or `ENDED`. Such an
     * account must never be removed as "nobody claimed it": it is a paying customer
     * (HOS-3347, AC-18.6). A `WITHDRAWN` agreement does not count.
     */
    async accountHasBindingAgreement(
        input: { readonly userId: string },
        tx?: DrizzleClient
    ): Promise<boolean> {
        const [row] = await clientOf(tx)
            .select({ id: agreements.id })
            .from(agreements)
            .where(
                and(
                    eq(agreements.customerUserId, input.userId),
                    inArray(agreements.status, BINDING_AGREEMENT_STATUSES)
                )
            )
            .limit(1);
        return row !== undefined;
    },

    /** Cancels the invites of an account that nobody used. */
    async cancelInvites(
        input: { readonly userId: string; readonly now: Date },
        tx: DrizzleClient
    ): Promise<void> {
        await tx
            .update(accountClaimInvites)
            .set({ cancelledAt: input.now })
            .where(
                and(
                    eq(accountClaimInvites.userId, input.userId),
                    isNull(accountClaimInvites.consumedAt),
                    isNull(accountClaimInvites.cancelledAt)
                )
            );
    },

    /** The usable link of an account, or `null`. */
    async findLiveInviteOf(
        input: { readonly userId: string; readonly now: Date },
        tx: DrizzleClient
    ): Promise<{ readonly id: string; readonly createdAt: Date; readonly expiresAt: Date } | null> {
        const [row] = await tx
            .select({
                id: accountClaimInvites.id,
                createdAt: accountClaimInvites.createdAt,
                expiresAt: accountClaimInvites.expiresAt
            })
            .from(accountClaimInvites)
            .innerJoin(users, eq(users.id, accountClaimInvites.userId))
            .where(
                and(
                    eq(accountClaimInvites.userId, input.userId),
                    isLiveInvite(input.now),
                    wentToCurrentEmail
                )
            )
            .limit(1);
        return row ?? null;
    },

    /** Stores an invite. The caller cancels the previous one first. */
    async createInvite(
        input: {
            readonly id: string;
            readonly userId: string;
            readonly email: string;
            readonly tokenDigest: string;
            readonly createdById: string | null;
            readonly now: Date;
            readonly expiresAt: Date;
        },
        tx: DrizzleClient
    ): Promise<void> {
        const { now, ...values } = input;
        await tx.insert(accountClaimInvites).values({ ...values, createdAt: now });
    },

    /** The live invite of a token, when its account still waits. */
    async findLiveInvite(
        input: { readonly tokenDigest: string; readonly now: Date },
        tx?: DrizzleClient
    ): Promise<LiveClaimInvite | null> {
        const [row] = await clientOf(tx)
            .select({
                id: accountClaimInvites.id,
                userId: accountClaimInvites.userId,
                email: users.email,
                displayName: users.displayName,
                expiresAt: accountClaimInvites.expiresAt,
                provisionedById: users.provisionedById
            })
            .from(accountClaimInvites)
            .innerJoin(users, eq(users.id, accountClaimInvites.userId))
            .where(
                and(
                    eq(accountClaimInvites.tokenDigest, input.tokenDigest),
                    isLiveInvite(input.now),
                    wentToCurrentEmail,
                    isUnclaimed
                )
            )
            .limit(1);
        return row ?? null;
    },

    /**
     * Claims the account behind a token: consumes the invite, verifies the email and stores
     * the password. All or nothing, and only once.
     *
     * @returns The account, or `null` when the token is no longer worth anything.
     */
    async claim(
        input: {
            readonly tokenDigest: string;
            readonly passwordHash: string;
            readonly credentialId: string;
            readonly now: Date;
        },
        tx: DrizzleClient
    ): Promise<{ readonly userId: string; readonly email: string } | null> {
        const { now } = input;
        const [invite] = await tx
            .update(accountClaimInvites)
            .set({ consumedAt: now })
            .where(and(eq(accountClaimInvites.tokenDigest, input.tokenDigest), isLiveInvite(now)))
            .returning({ userId: accountClaimInvites.userId, email: accountClaimInvites.email });
        if (!invite) return null;
        const [account] = await tx
            .update(users)
            .set({ claimedAt: now, emailVerified: true, updatedAt: now })
            .where(
                and(
                    eq(users.id, invite.userId),
                    // Only the mailbox the link went to was proven.
                    sql`lower(${users.email}) = lower(${invite.email})`,
                    isUnclaimed
                )
            )
            .returning({ userId: users.id, email: users.email });
        if (!account) return null;
        // Whatever credential the account had was not chosen by its customer.
        await tx.delete(accounts).where(eq(accounts.userId, account.userId));
        await tx.insert(accounts).values({
            id: input.credentialId,
            accountId: account.userId,
            providerId: 'credential',
            userId: account.userId,
            password: input.passwordHash
        });
        return account;
    },

    /**
     * Corrects the email of an unclaimed account and of the accesses that name it. The request
     * of somebody else keeps the email they typed.
     */
    async changeEmail(
        input: { readonly userId: string; readonly email: string; readonly now: Date },
        tx: DrizzleClient
    ): Promise<boolean> {
        const [row] = await tx
            .update(users)
            .set({ email: input.email, updatedAt: input.now })
            .where(and(eq(users.id, input.userId), isUnclaimed))
            .returning({ id: users.id });
        if (!row) return false;
        await tx
            .update(accountAccessGrants)
            .set({ requestedEmail: input.email })
            .where(
                and(
                    eq(accountAccessGrants.subjectUserId, input.userId),
                    ne(accountAccessGrants.status, 'PENDING')
                )
            );
        return true;
    },

    /** Replaces the listings the claim publishes. */
    async replaceListings(
        input: {
            readonly userId: string;
            readonly preparedById: string;
            readonly listings: readonly {
                readonly vertical: ListingPreviewEntityType;
                readonly listingId: string;
                readonly previewTokenDigest: string;
            }[];
        },
        tx: DrizzleClient
    ): Promise<void> {
        const { userId, preparedById, listings } = input;
        await tx.delete(accountClaimListings).where(eq(accountClaimListings.userId, userId));
        if (listings.length === 0) return;
        await tx
            .insert(accountClaimListings)
            .values(listings.map((listing) => ({ ...listing, userId, preparedById })));
    },

    /** Replaces the preview token of a chosen listing, when its link is replaced. */
    async rekeyListing(
        input: { readonly id: string; readonly previewTokenDigest: string },
        tx: DrizzleClient
    ): Promise<void> {
        await tx
            .update(accountClaimListings)
            .set({ previewTokenDigest: input.previewTokenDigest })
            .where(eq(accountClaimListings.id, input.id));
    },

    /** What the claim of an account publishes, in the order it was chosen. */
    async listListings(
        input: { readonly userId: string; readonly onlyPending?: boolean },
        tx?: DrizzleClient
    ): Promise<readonly ClaimListing[]> {
        return clientOf(tx)
            .select({
                id: accountClaimListings.id,
                vertical: accountClaimListings.vertical,
                listingId: accountClaimListings.listingId,
                preparedById: accountClaimListings.preparedById,
                publishedAt: accountClaimListings.publishedAt,
                failureReason: accountClaimListings.failureReason,
                createdAt: accountClaimListings.createdAt,
                waitingAgreementId: accountClaimListings.waitingAgreementId,
                resumeDisposition: accountClaimListings.resumeDisposition
            })
            .from(accountClaimListings)
            .where(
                and(
                    eq(accountClaimListings.userId, input.userId),
                    input.onlyPending
                        ? and(
                              isNull(accountClaimListings.publishedAt),
                              isNull(accountClaimListings.failureReason)
                          )
                        : undefined
                )
            )
            .orderBy(asc(accountClaimListings.createdAt), asc(accountClaimListings.id));
    },

    /** Stores what the claim may still do with a draft that had to wait for an agreement. */
    async setListingResumption(
        input: {
            readonly id: string;
            readonly waitingAgreementId: string;
            readonly resumeDisposition: ClaimResumeDisposition;
        },
        tx: DrizzleClient
    ): Promise<void> {
        const { id, ...values } = input;
        await tx.update(accountClaimListings).set(values).where(eq(accountClaimListings.id, id));
    },

    /**
     * Whether a claimed account still has listings its claim may publish on its own: one that
     * waits for the customer's Publish press does not count.
     */
    async hasPendingPublication(input: { readonly userId: string }): Promise<boolean> {
        const [row] = await getDb()
            .select({ id: accountClaimListings.id })
            .from(accountClaimListings)
            .innerJoin(users, eq(users.id, accountClaimListings.userId))
            .where(
                and(
                    eq(accountClaimListings.userId, input.userId),
                    isNull(accountClaimListings.publishedAt),
                    isNull(accountClaimListings.failureReason),
                    or(
                        isNull(accountClaimListings.resumeDisposition),
                        ne(accountClaimListings.resumeDisposition, 'EXPLICIT_PUBLICATION_REQUIRED')
                    ),
                    isNotNull(users.claimedAt)
                )
            )
            .limit(1);
        return row !== undefined;
    },

    /** Stores how the publication of one listing ended. */
    async settleListing(input: {
        readonly id: string;
        readonly now: Date;
        /** `null` when it was published. */
        readonly failureReason: string | null;
    }): Promise<void> {
        await getDb()
            .update(accountClaimListings)
            .set(
                input.failureReason === null
                    ? { publishedAt: input.now, failureReason: null }
                    : { failureReason: input.failureReason }
            )
            .where(eq(accountClaimListings.id, input.id));
    },

    /** The listing a preview token of the claim page shows, while its invite lives. */
    async findListingByPreviewDigest(input: {
        readonly digest: string;
        readonly now: Date;
    }): Promise<{
        readonly vertical: ListingPreviewEntityType;
        readonly listingId: string;
    } | null> {
        const db = getDb();
        const [row] = await db
            .select({
                vertical: accountClaimListings.vertical,
                listingId: accountClaimListings.listingId
            })
            .from(accountClaimListings)
            .where(
                and(
                    eq(accountClaimListings.previewTokenDigest, input.digest),
                    exists(
                        db
                            .select({ id: accountClaimInvites.id })
                            .from(accountClaimInvites)
                            .innerJoin(users, eq(users.id, accountClaimInvites.userId))
                            .where(
                                and(
                                    eq(accountClaimInvites.userId, accountClaimListings.userId),
                                    isLiveInvite(input.now),
                                    wentToCurrentEmail
                                )
                            )
                    )
                )
            )
            .limit(1);
        return row ?? null;
    },

    /** The live listings of an account, in the three verticals. */
    async listOwnedListings(
        input: { readonly userId: string },
        tx?: DrizzleClient
    ): Promise<readonly OwnedDraft[]> {
        const db = clientOf(tx);
        const found: OwnedDraft[] = [];
        for (const vertical of VERTICALS) {
            const table = TABLES[vertical];
            const rows = await db
                .select({
                    id: table.id,
                    slug: sql<string>`${table.slug}`,
                    name: sql<string>`coalesce(${table.name}, '')`,
                    publicationStatus: sql<string>`${table.publicationStatus}`
                })
                .from(table)
                .where(and(eq(table.ownerId, input.userId), isNull(table.deletedAt)))
                .orderBy(asc(table.createdAt), asc(table.id));
            found.push(...rows.map((row) => ({ ...row, vertical })));
        }
        return found;
    },

    /**
     * Removes what was prepared in an unclaimed account: its listings, its accesses and the
     * stays in it. The caller closes the account in the same transaction.
     */
    async removePrepared(
        input: { readonly userId: string; readonly emailPseudonym: string; readonly now: Date },
        tx: DrizzleClient
    ): Promise<void> {
        const { userId, now } = input;
        for (const vertical of VERTICALS) {
            const table = TABLES[vertical];
            await tx
                .update(table)
                .set({ deletedAt: now, deletedById: userId, updatedAt: now })
                .where(and(eq(table.ownerId, userId), isNull(table.deletedAt)));
        }
        await tx.delete(accountClaimListings).where(eq(accountClaimListings.userId, userId));
        await tx
            .update(accountAccessSessions)
            .set({ endedAt: now, endReason: 'REVOKED' })
            .where(
                and(
                    eq(accountAccessSessions.subjectUserId, userId),
                    isNull(accountAccessSessions.endedAt)
                )
            );
        await tx
            .update(accountAccessGrants)
            .set({ status: 'REVOKED', revokedAt: now, requestedEmail: input.emailPseudonym })
            .where(
                and(
                    eq(accountAccessGrants.subjectUserId, userId),
                    inArray(accountAccessGrants.status, ['PENDING', 'APPROVED'])
                )
            );
        await tx
            .update(accountAccessGrants)
            .set({ requestedEmail: input.emailPseudonym })
            .where(eq(accountAccessGrants.subjectUserId, userId));
    },

    /**
     * Unclaimed accounts created up to an instant, oldest first, with their invites. An
     * account that holds a binding agreement is excluded once it is past the removal
     * deadline, so it never fills the batch of 200 while it can never be removed
     * (HOS-3347, AC-18.6); it still appears — and is reminded — between the reminder and
     * removal deadlines.
     */
    async listUnclaimed(input: {
        readonly provisionedUntil: Date;
        readonly removalDeadline: Date;
        readonly now: Date;
        readonly limit: number;
    }): Promise<
        readonly {
            readonly userId: string;
            readonly provisionedAt: Date;
            readonly provisionedById: string | null;
            readonly lastInvitedAt: Date | null;
            readonly hasLiveInvite: boolean;
            readonly hasBindingAgreement: boolean;
        }[]
    > {
        const db = getDb();
        const rows = await db
            .select({
                userId: users.id,
                email: users.email,
                provisionedAt: users.provisionedAt,
                provisionedById: users.provisionedById
            })
            .from(users)
            .where(
                and(
                    isUnclaimed,
                    lte(users.provisionedAt, input.provisionedUntil),
                    or(
                        not(lte(users.provisionedAt, input.removalDeadline)),
                        not(
                            exists(
                                db
                                    .select({ id: agreements.id })
                                    .from(agreements)
                                    .where(
                                        and(
                                            eq(agreements.customerUserId, users.id),
                                            inArray(agreements.status, BINDING_AGREEMENT_STATUSES)
                                        )
                                    )
                            )
                        )
                    )
                )
            )
            .orderBy(asc(users.provisionedAt), asc(users.id))
            .limit(input.limit);
        if (rows.length === 0) return [];
        const invites = await db
            .select()
            .from(accountClaimInvites)
            .where(
                inArray(
                    accountClaimInvites.userId,
                    rows.map(({ userId }) => userId)
                )
            )
            .orderBy(desc(accountClaimInvites.createdAt));
        const binding = await db
            .select({ userId: agreements.customerUserId })
            .from(agreements)
            .where(
                and(
                    inArray(
                        agreements.customerUserId,
                        rows.map(({ userId }) => userId)
                    ),
                    inArray(agreements.status, BINDING_AGREEMENT_STATUSES)
                )
            );
        const bindingUserIds = new Set(binding.map(({ userId }) => userId));
        return rows.flatMap(({ provisionedAt, email, ...row }) => {
            if (!provisionedAt) return [];
            // A cancelled invite, or one sent to a corrected email, told this customer nothing.
            const own = invites.filter(
                (invite) =>
                    invite.userId === row.userId &&
                    !invite.cancelledAt &&
                    invite.email.toLowerCase() === email.toLowerCase()
            );
            return [
                {
                    ...row,
                    provisionedAt,
                    lastInvitedAt: own[0]?.createdAt ?? null,
                    hasLiveInvite: own.some(
                        (invite) => !invite.consumedAt && invite.expiresAt > input.now
                    ),
                    hasBindingAgreement: bindingUserIds.has(row.userId)
                }
            ];
        });
    }
} as const;
