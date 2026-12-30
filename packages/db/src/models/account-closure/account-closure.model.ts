import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import type { ListingVertical } from '../listing/listing-publication.model.ts';
import { notificationLogModel } from '../notification-log/notificationLog.model.ts';
import {
    ACCOUNT_CLOSURE_CONTACT_KEYS,
    APPLICATION_EMAIL_PSEUDONYM_PREFIX,
    buildAccountEmailPseudonym,
    buildApplicationEmailPseudonym,
    CLOSED_ACCOUNT_DISPLAY_NAME,
    PSEUDONYM_EMAIL_DOMAIN,
    partnerPresenceHasContent
} from './account-closure.pure.ts';

/** The account row as action 24 reads it, locked until commit. */
export interface LockedClosureAccount {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly deletedAt: Date | null;
    readonly isSystemAccount: boolean;
}

/** A listing of the account outside `PURGED`, which blocks action 24 (H9). */
export interface ClosureBlockingListing {
    readonly vertical: ListingVertical;
    readonly id: string;
}

/** The partner presence of the account, locked until commit. */
export interface LockedPartnerPresence {
    readonly partnerId: string;
    readonly hasContent: boolean;
}

/** A partner application as action 24 reads it, locked until commit. */
export interface LockedClosureApplication {
    readonly id: string;
    readonly email: string;
    readonly status: string;
    readonly createdAt: Date;
}

/** What {@link accountClosureModel.closeAccount} wrote. It never returns the old mailbox. */
export interface CloseAccountResult {
    readonly replacedApplicationIds: readonly string[];
    readonly deletedAccounts: number;
    readonly deletedSessions: number;
    readonly deletedVerifications: number;
    /** Provider assets of the owner's guides, to delete after the commit. */
    readonly guidePhotoPublicIds: readonly string[];
    /** Experiences whose public seat count changed: their pages need revalidation. */
    readonly releasedExperienceIds: readonly string[];
}

/** Thrown when the closure write does not find exactly one live account row to pseudonymise. */
export class AccountClosureWriteError extends Error {
    /** Id of the account the write was aimed at. */
    readonly userId: string;

    constructor(input: { readonly userId: string; readonly reason: string }) {
        super(`Account closure write failed for ${input.userId}: ${input.reason}`);
        this.name = 'AccountClosureWriteError';
        this.userId = input.userId;
    }
}

/** Fixed lock order across the three listing tables: accommodation, venue, experience. */
const LISTING_LOCK_ORDER = ['accommodation', 'venue', 'experience'] as const;

const LISTING_TABLES: Record<(typeof LISTING_LOCK_ORDER)[number], string> = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
};

function toDate(value: unknown): Date {
    return value instanceof Date ? value : new Date(String(value));
}

function toNullableDate(value: unknown): Date | null {
    return value === null || value === undefined ? null : toDate(value);
}

function toNullableString(value: unknown): string | null {
    return value === null || value === undefined ? null : String(value);
}

function toNullableRecord(value: unknown): Readonly<Record<string, unknown>> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

/**
 * HOS-1040: cancels the closed account's live departure reservations on outings
 * still to come, frees their seats, and blanks the name, phone and note of every
 * reservation it ever made. Outings that already started keep their status.
 *
 * Takes the traveller lock and then the departure locks, in id order, so it
 * queues with requests and confirmations.
 *
 * @returns The experiences whose confirmed seats may have changed.
 */
async function closeDepartureReservations({
    tx,
    userId,
    actorId,
    at
}: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly actorId: string;
    readonly at: Date;
}): Promise<string[]> {
    await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`experience-reservation:${userId}`}, 0))`
    );
    const departures = await tx.execute(sql`
        SELECT id, experience_id FROM experience_departures
        WHERE starts_at > ${at} AND id IN (
            SELECT departure_id FROM experience_departure_reservation
            WHERE user_id = ${userId} AND status IN ('REQUESTED', 'CONFIRMED'))
        ORDER BY id
        FOR UPDATE`);
    const ids = sql.join(
        departures.rows.map((row) => sql`${String(row.id)}`),
        sql`, `
    );
    if (departures.rows.length > 0) {
        await tx.execute(sql`
            UPDATE experience_departure_reservation
            SET status = 'CANCELLED_BY_GUEST', cancelled_at = ${at}, updated_at = ${at},
                updated_by_id = ${actorId}
            WHERE user_id = ${userId} AND status IN ('REQUESTED', 'CONFIRMED')
              AND departure_id IN (${ids})`);
        await tx.execute(sql`
            UPDATE experience_departures d
            SET status = (CASE
                    WHEN d.manually_full OR d.capacity <= (
                        SELECT COALESCE(SUM(r.party_size), 0)
                        FROM experience_departure_reservation r
                        WHERE r.departure_id = d.id AND r.status = 'CONFIRMED'
                          AND r.deleted_at IS NULL
                    ) THEN 'FULL'
                    ELSE 'SCHEDULED'
                END)::experience_departure_status,
                updated_at = ${at}
            WHERE d.id IN (${ids}) AND d.status <> 'CANCELLED'`);
    }
    await tx.execute(sql`
        UPDATE experience_departure_reservation
        SET contact_name = NULL, contact_phone = NULL, note = NULL,
            anonymized_at = COALESCE(anonymized_at, ${at}), updated_at = ${at}
        WHERE user_id = ${userId}`);
    return [...new Set(departures.rows.map((row) => String(row.experience_id)))];
}

/**
 * Transaction-bound persistence of administrative action 24, «dar de baja una cuenta a pedido de
 * su dueño» (ACC:24, `NUCLEO/08` §3; AC:V8a:10, AC:V8a:11, AC:V8a:12).
 *
 * The model decides nothing. Every method takes the caller's `tx`: the service opens ONE
 * transaction, takes the locks with the `lock*` reads, asks billing, and only then calls the
 * writes. A read outside that transaction would be a TOCTOU (Coord-182). The audit event is
 * written by the service with `domainEventModel.insert({ ..., tx })`, not here.
 */
export const accountClosureModel = {
    /**
     * Reads and locks the account row (`FOR UPDATE`). Does NOT filter `deleted_at`: the service
     * answers 404 for an account already closed.
     */
    async lockAccount(args: {
        readonly tx: DrizzleClient;
        readonly userId: string;
    }): Promise<LockedClosureAccount | null> {
        const result = await args.tx.execute(sql`
            SELECT id, email, display_name, first_name, last_name, deleted_at, is_system_account
            FROM users WHERE id = ${args.userId}
            FOR UPDATE`);
        const row = result.rows[0];
        if (!row) return null;
        return {
            id: String(row.id),
            email: String(row.email),
            displayName: toNullableString(row.display_name),
            firstName: toNullableString(row.first_name),
            lastName: toNullableString(row.last_name),
            deletedAt: toNullableDate(row.deleted_at),
            isSystemAccount: row.is_system_account === true
        };
    },

    /**
     * Tells whether the account was closed, by what the closure itself wrote: the append-only
     * `account.closed_on_request` event of action 24, or the pseudonym of THIS account (derived
     * from its id) in the mailbox. The second covers the removal of an account nobody claimed,
     * which writes no event; the first one still answers if the mailbox was replaced later. The
     * event keeps the id as text, so it is compared with the row's own id, in any case.
     */
    async isClosed(args: {
        readonly userId: string;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        const result = await (args.tx ?? getDb()).execute(sql`
            SELECT 1 FROM users
            WHERE id = ${args.userId}
              AND (lower(email) = ${buildAccountEmailPseudonym({ userId: args.userId }).email}
                OR EXISTS (
                    SELECT 1 FROM domain_event
                    WHERE event_type = 'account.closed_on_request'
                      AND entity_type = 'user' AND lower(entity_id) = users.id::text))`);
        return result.rows.length > 0;
    },

    /**
     * Reads and locks the owner's listings outside `PURGED` (H9): `deleted_at IS NULL` and
     * `publication_status <> 'PURGED'`, across the three tables in a fixed order (accommodation,
     * venue, experience) so two closures never lock them crosswise. A row with `deleted_at`
     * does not count: PB12 cannot see it, and it would block the account forever.
     */
    async lockListingsNotPurged(args: {
        readonly tx: DrizzleClient;
        readonly ownerId: string;
    }): Promise<readonly ClosureBlockingListing[]> {
        const listings: ClosureBlockingListing[] = [];
        for (const vertical of LISTING_LOCK_ORDER) {
            const result = await args.tx.execute(sql`
                SELECT id FROM ${sql.identifier(LISTING_TABLES[vertical])}
                WHERE owner_id = ${args.ownerId} AND deleted_at IS NULL
                  AND publication_status <> 'PURGED'
                ORDER BY id
                FOR UPDATE`);
            for (const row of result.rows) {
                listings.push({ vertical: vertical as ListingVertical, id: String(row.id) });
            }
        }
        return listings;
    },

    /**
     * Reads and locks the account's live partner presence (`owner_user_id`, `deleted_at IS NULL`;
     * at most one by `uq_partners_owner_user_id`) and tells whether it still holds content.
     */
    async lockPartnerPresence(args: {
        readonly tx: DrizzleClient;
        readonly ownerUserId: string;
    }): Promise<LockedPartnerPresence | null> {
        const result = await args.tx.execute(sql`
            SELECT id, logo_url, description, website_url, pending_logo_url,
                   pending_description, pending_website_url, social_networks, contact_info
            FROM partners
            WHERE owner_user_id = ${args.ownerUserId} AND deleted_at IS NULL
            FOR UPDATE`);
        const row = result.rows[0];
        if (!row) return null;
        return {
            partnerId: String(row.id),
            hasContent: partnerPresenceHasContent({
                logoUrl: toNullableString(row.logo_url),
                description: toNullableString(row.description),
                websiteUrl: toNullableString(row.website_url),
                pendingLogoUrl: toNullableString(row.pending_logo_url),
                pendingDescription: toNullableString(row.pending_description),
                pendingWebsiteUrl: toNullableString(row.pending_website_url),
                socialNetworks: toNullableRecord(row.social_networks),
                contactInfo: toNullableRecord(row.contact_info)
            })
        };
    },

    /** Reads and locks one partner application (`FOR UPDATE`), for action 24 without an account. */
    async lockApplication(args: {
        readonly tx: DrizzleClient;
        readonly applicationId: string;
    }): Promise<LockedClosureApplication | null> {
        const result = await args.tx.execute(sql`
            SELECT id, email, status, created_at FROM partner_application
            WHERE id = ${args.applicationId}
            FOR UPDATE`);
        const row = result.rows[0];
        if (!row) return null;
        return {
            id: String(row.id),
            email: String(row.email),
            status: String(row.status),
            createdAt: toDate(row.created_at)
        };
    },

    /** Finds the live account (no `deleted_at`) whose mailbox matches, ignoring case (H15). */
    async findLiveAccountIdByEmail(args: {
        readonly tx: DrizzleClient;
        readonly email: string;
    }): Promise<string | null> {
        const result = await args.tx.execute(sql`
            SELECT id FROM users
            WHERE lower(email) = lower(${args.email}) AND deleted_at IS NULL
            LIMIT 1`);
        const row = result.rows[0];
        return row ? String(row.id) : null;
    },

    /**
     * Writes action 24 over an account (AC:V8a:11), in this order and inside the caller's `tx`:
     * (a) reads the current mailbox (the row is already locked by {@link lockAccount});
     * (b) replaces the mailbox of every partner application carrying it, ignoring case, each
     *     with its own pseudonym;
     * (c) deletes the `verification` rows bound to the account (by `value`) or to its mailbox
     *     (by `identifier`), so a live reset token cannot mint a new credential (H6);
     * (d) deletes its sessions, with the same criterion as `revokeUserSessions`
     *     (`packages/service-core/src/services/user/user.session-revocation.ts:42-55`);
     * (e) deletes its `account` rows: the password and every external provider link (AUT-015);
     * (f) clears its declared payer emails from subscription authorization attempts;
     * (f2) soft-closes its venue follows and event subscriptions (HOS-2266);
     * (f3) cancels its upcoming departure reservations and blanks their contact data (HOS-1040);
     * (g) pseudonymises the `users` row: mailbox, display, first and last name, slug (a copy of
     *     the name), and every phone and mailbox in `contact_info`; writes `deleted_at` and
     *     `deleted_by_id`. Writing `deleted_at` fires `trg_softdelete_bookmarks_on_users`
     *     (`extras/003`), which deletes the bookmarks OTHER accounts saved on this one;
     * (h) replaces the address in its bounced mails by a fingerprint, also for a bounce still to
     *     come (HOS-4494). It lives here, and `fingerprintAddress` is required, so that no way of
     *     closing an account can leave it out; the key of the fingerprint belongs to the API.
     *
     * It does NOT touch, by DEC-DATA-005📌5: the audit log (`domain_event`, actor and subject by
     * id), payments, the payer name and mailbox copied on each `receipt` (the law requires
     * keeping receipts), nor the `trial` row with its pseudonym (FK `RESTRICT`, the lock against
     * repeating the trial). Also left as residue for the owner (H4, H6): `user_role`,
     * `r_user_permission`, `user_bookmarks` saved BY the account, `user_auth_identities`,
     * `user_push_tokens`, `image`, `birth_date`, `location`, `social_networks`, `profile`,
     * `settings`. It re-checks no precondition: the service decides before calling it.
     *
     * @throws {AccountClosureWriteError} when no live account row is updated.
     */
    async closeAccount(args: {
        readonly tx: DrizzleClient;
        readonly userId: string;
        readonly actorId: string;
        readonly at: Date;
        readonly fingerprintAddress: (input: { readonly address: string }) => string;
    }): Promise<CloseAccountResult> {
        const { tx, userId, actorId, at, fingerprintAddress } = args;
        const current = await tx.execute(sql`SELECT email FROM users WHERE id = ${userId}`);
        const currentRow = current.rows[0];
        if (!currentRow) {
            throw new AccountClosureWriteError({ userId, reason: 'account not found' });
        }
        const oldEmail = String(currentRow.email);

        const applications = await tx.execute(sql`
            UPDATE partner_application
            SET email = ${APPLICATION_EMAIL_PSEUDONYM_PREFIX} || id::text || ${`@${PSEUDONYM_EMAIL_DOMAIN}`},
                updated_at = ${at}
            WHERE lower(email) = lower(${oldEmail})
            RETURNING id`);

        const verifications = await tx.execute(sql`
            DELETE FROM verification
            WHERE value = ${userId} OR lower(identifier) = lower(${oldEmail})
            RETURNING id`);
        const sessions = await tx.execute(
            sql`DELETE FROM session WHERE user_id = ${userId} RETURNING id`
        );
        const accounts = await tx.execute(
            sql`DELETE FROM account WHERE user_id = ${userId} RETURNING id`
        );
        await tx.execute(sql`
            UPDATE subscription
            SET declared_payer_email = NULL
            WHERE user_id = ${userId} AND declared_payer_email IS NOT NULL`);

        // HOS-354: the accesses to the account outlive it, without its mailbox; its claim links do
        // not. A request may name the mailbox before anybody has an account with it.
        await tx.execute(sql`
            UPDATE account_access_grant
            SET requested_email = ${buildAccountEmailPseudonym({ userId }).email}
            WHERE subject_user_id = ${userId}`);
        await tx.execute(sql`DELETE FROM account_claim_invite WHERE user_id = ${userId}`);
        // Adjustment messages can contain personal data; retain the identity, erase the text.
        await tx.execute(sql`
            UPDATE agreement_adjustment_request SET message = '-'
            WHERE customer_user_id = ${userId}`);

        // HOS-2266: the account is closed, so its follows and "Avisame" rows are closed with it
        // (soft: `deleted_at`). A notice to a pseudonymised mailbox would only bounce.
        await tx.execute(sql`
            UPDATE venue_follow
            SET deleted_at = ${at}, deleted_by_id = ${actorId}, updated_at = ${at}
            WHERE user_id = ${userId} AND deleted_at IS NULL`);
        await tx.execute(sql`
            UPDATE venue_event_subscription
            SET deleted_at = ${at}, deleted_by_id = ${actorId}, updated_at = ${at}
            WHERE user_id = ${userId} AND deleted_at IS NULL`);

        // HOS-1040: the guide team is personal data of third parties held by the owner. The
        // photo ids are returned so the assets can be deleted once this commits.
        const guidePhotos = await tx.execute(sql`
            SELECT photo_public_id FROM experience_guide
            WHERE owner_id = ${userId} AND photo_public_id IS NOT NULL`);
        await tx.execute(sql`
            UPDATE experience_departures SET guide_id = NULL
            WHERE guide_id IN (SELECT id FROM experience_guide WHERE owner_id = ${userId})`);
        await tx.execute(sql`
            UPDATE experience_guide
            SET name = '-', photo_url = NULL, photo_public_id = NULL, languages = '{}',
                deleted_at = COALESCE(deleted_at, ${at}), deleted_by_id = ${actorId},
                updated_at = ${at}
            WHERE owner_id = ${userId}`);

        const releasedExperienceIds = await closeDepartureReservations({
            tx,
            userId,
            actorId,
            at
        });

        const nulledContactKeys = sql.join(
            ACCOUNT_CLOSURE_CONTACT_KEYS.map((key) => sql`${key}::text, NULL`),
            sql`, `
        );
        const updated = await tx.execute(sql`
            UPDATE users SET
                email = ${buildAccountEmailPseudonym({ userId }).email},
                display_name = ${CLOSED_ACCOUNT_DISPLAY_NAME},
                first_name = NULL,
                last_name = NULL,
                slug = ${`user-${randomBytes(4).toString('hex')}`},
                contact_info = CASE
                    WHEN contact_info IS NULL OR jsonb_typeof(contact_info) <> 'object'
                        THEN contact_info
                    ELSE contact_info || jsonb_build_object(${nulledContactKeys})
                END,
                deleted_at = ${at},
                deleted_by_id = ${actorId},
                updated_at = ${at},
                updated_by_id = ${actorId}
            WHERE id = ${userId} AND deleted_at IS NULL
            RETURNING id`);
        if (updated.rows.length !== 1) {
            throw new AccountClosureWriteError({
                userId,
                reason: `expected 1 live account row, updated ${updated.rows.length}`
            });
        }

        await notificationLogModel.forgetClosedAccountAddress({
            tx,
            recipient: oldEmail,
            recipientFingerprint: fingerprintAddress({ address: oldEmail }),
            at
        });

        return {
            replacedApplicationIds: applications.rows.map((row) => String(row.id)),
            deletedAccounts: accounts.rows.length,
            deletedSessions: sessions.rows.length,
            deletedVerifications: verifications.rows.length,
            guidePhotoPublicIds: guidePhotos.rows.map((row) => String(row.photo_public_id)),
            releasedExperienceIds
        };
    },

    /**
     * Writes action 24 over a partner application made without an account (AC:V8a:12): replaces
     * its mailbox with its own pseudonym. Leaves status, `resolved_at`, `partner_id` and the wait
     * untouched.
     */
    async replaceApplicationEmail(args: {
        readonly tx: DrizzleClient;
        readonly applicationId: string;
        readonly at: Date;
    }): Promise<{ readonly replaced: boolean }> {
        const result = await args.tx.execute(sql`
            UPDATE partner_application
            SET email = ${buildApplicationEmailPseudonym({ applicationId: args.applicationId }).email},
                updated_at = ${args.at}
            WHERE id = ${args.applicationId}
            RETURNING id`);
        return { replaced: result.rows.length > 0 };
    }
};
