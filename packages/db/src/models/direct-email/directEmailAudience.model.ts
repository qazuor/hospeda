import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError } from '../../utils/logger.ts';

const DAY_MS = 86_400_000;

/** A person who got a group email within this many days is left out of the next one. */
export const DIRECT_EMAIL_GROUP_COOLDOWN_DAYS = 7;

/** What decides whether a person of a group can be written to. */
export interface DirectEmailAudienceCandidate {
    readonly userId: string;
    /** Address, trimmed and lowercased. */
    readonly email: string;
    readonly deleted: boolean;
    /** Under a ban that has not expired. */
    readonly banned: boolean;
    /** A team, demo or service account: none of them is a customer. */
    readonly internal: boolean;
    readonly verified: boolean;
    /** On the direct email suppression list. The newsletter list is never read. */
    readonly optedOut: boolean;
    /** The mail log has a hard bounce of this address. */
    readonly bounced: boolean;
    /** Got a group email, or may have, within the cooldown. */
    readonly recentlyMailed: boolean;
}

/** Input of {@link DirectEmailAudienceModel.findCandidates}. */
export interface FindDirectEmailAudienceCandidatesInput {
    readonly userIds: readonly string[];
    /** The moment of the send. Never read from the database clock. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** The values as a subquery: one bound parameter whatever the size of the list. */
const listed = (values: readonly string[], type: 'uuid' | 'text') =>
    sql`(SELECT value::${sql.raw(type)} FROM jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

/** Reads what leaves a person out of a group send (HOS-3820). It decides nothing. */
export class DirectEmailAudienceModel {
    /**
     * The people with those ids, in id order.
     *
     * An attempt counts for the cooldown when the provider accepted it, when nobody knows what
     * happened (`uncertain`, or no outcome yet) and not when it surely did not arrive.
     *
     * @param input.userIds - Ids of the people of the group
     * @param input.now - The moment of the send
     * @param input.tx - Optional transaction
     * @returns One candidate per existing user
     */
    async findCandidates(
        input: FindDirectEmailAudienceCandidatesInput
    ): Promise<readonly DirectEmailAudienceCandidate[]> {
        if (input.userIds.length === 0) return [];
        const cooldownStart = new Date(
            input.now.getTime() - DIRECT_EMAIL_GROUP_COOLDOWN_DAYS * DAY_MS
        );
        return this.run('findCandidates', { users: input.userIds.length }, async () => {
            const result = await (input.tx ?? getDb()).execute(sql`
                WITH candidate AS (
                    SELECT u.*, lower(trim(u.email)) AS address
                    FROM users u
                    WHERE u.id IN ${listed(input.userIds, 'uuid')}
                ),
                recent AS (
                    SELECT r.user_id, lower(r.email) AS address
                    FROM direct_email_group_attempt a
                    INNER JOIN direct_email_recipient r ON r.id = a.recipient_id
                    WHERE a.attempted_at >= ${cooldownStart}
                        AND (a.outcome IS NULL OR a.outcome IN ('accepted', 'uncertain'))
                )
                SELECT
                    c.id AS user_id,
                    c.address,
                    c.deleted_at IS NOT NULL AS deleted,
                    COALESCE(c.banned, false)
                        AND (c.ban_expires IS NULL OR c.ban_expires > ${input.now}) AS banned,
                    c.is_internal_account OR c.is_sandbox_account OR c.is_system_account AS internal,
                    c.email_verified AS verified,
                    EXISTS (
                        SELECT 1 FROM direct_email_suppression s WHERE lower(s.email) = c.address
                    ) AS opted_out,
                    EXISTS (
                        SELECT 1 FROM notification_log n
                        WHERE n.status = 'bounced' AND lower(n.recipient) = c.address
                    ) AS bounced,
                    EXISTS (
                        SELECT 1 FROM recent
                        WHERE recent.user_id = c.id OR recent.address = c.address
                    ) AS recently_mailed
                FROM candidate c
                ORDER BY c.id`);
            return result.rows.map((row) => ({
                userId: String(row.user_id),
                email: String(row.address),
                deleted: row.deleted === true,
                banned: row.banned === true,
                internal: row.internal === true,
                verified: row.verified === true,
                optedOut: row.opted_out === true,
                bounced: row.bounced === true,
                recentlyMailed: row.recently_mailed === true
            }));
        });
    }

    /**
     * Which fingerprints belong to an address that hard-bounced on an account that later closed:
     * its row in the mail log keeps the fingerprint instead of the address (HOS-4494).
     *
     * @param input.fingerprints - Keyed fingerprints of the addresses to check
     * @param input.tx - Optional transaction
     * @returns The bounced subset
     */
    async findBouncedFingerprints(input: {
        readonly fingerprints: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlySet<string>> {
        const { fingerprints } = input;
        if (fingerprints.length === 0) return new Set();
        return this.run('findBouncedFingerprints', { count: fingerprints.length }, async () => {
            const result = await (input.tx ?? getDb()).execute(sql`
                SELECT DISTINCT recipient_fingerprint AS fingerprint FROM notification_log
                WHERE status = 'bounced' AND recipient_fingerprint IN ${listed(fingerprints, 'text')}`);
            return new Set(result.rows.map((row) => String(row.fingerprint)));
        });
    }

    /**
     * Names of a few people, for the sample of a preview.
     *
     * @param input.userIds - Ids of the people
     * @param input.tx - Optional transaction
     * @returns Name by user id; `null` for an account without one
     */
    async findNames(input: {
        readonly userIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyMap<string, string | null>> {
        if (input.userIds.length === 0) return new Map();
        return this.run('findNames', { users: input.userIds.length }, async () => {
            const result = await (input.tx ?? getDb()).execute(sql`
                SELECT id, COALESCE(
                    NULLIF(trim(display_name), ''),
                    NULLIF(trim(concat_ws(' ', first_name, last_name)), '')
                ) AS name
                FROM users WHERE id IN ${listed(input.userIds, 'uuid')}`);
            return new Map(
                result.rows.map((row) => [
                    String(row.id),
                    row.name === null ? null : String(row.name)
                ])
            );
        });
    }

    /** Runs a read. The driver's error quotes the bound values, addresses included: it is cleaned. */
    private async run<T>(
        operation: string,
        context: Readonly<Record<string, unknown>>,
        read: () => Promise<T>
    ): Promise<T> {
        try {
            return await read();
        } catch (error) {
            const safe = toSafeDbError(error);
            logError('directEmailAudience', operation, context, safe);
            throw new DbError('directEmailAudience', operation, context, safe.message);
        }
    }
}

/** Shared instance of {@link DirectEmailAudienceModel}. */
export const directEmailAudienceModel = new DirectEmailAudienceModel();
