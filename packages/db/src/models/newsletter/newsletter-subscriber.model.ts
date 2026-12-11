import { and, eq, exists, gt, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { hostTrades } from '../../schemas/host-trade/host_trade.dbschema.ts';
import type {
    InsertNewsletterSubscriber,
    SelectNewsletterSubscriber
} from '../../schemas/newsletter/newsletter_subscribers.dbschema.ts';
import { newsletterSubscribers } from '../../schemas/newsletter/newsletter_subscribers.dbschema.ts';
import { partners } from '../../schemas/partner/partner.dbschema.ts';
import { userRole } from '../../schemas/user/r_user_role.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { buildSoftCapCondition } from './newsletter-soft-cap.ts';

const subscriber = newsletterSubscribers;

function matchingHistory({
    userId,
    email
}: {
    readonly userId: string | typeof users.id;
    readonly email: string | SQL;
}) {
    return or(eq(subscriber.userId, userId), sql`lower(trim(${subscriber.email})) = ${email}`);
}

const refusedOnboarding = sql<boolean>`(${users.newsletterProfileRefused} or coalesce(${users.newsletterSignupConsent}->'newsletterOptIn' = 'false'::jsonb, false))`;
const historicalAccount = isNull(users.newsletterSignupConsent);
const noOnboardingChoice = and(historicalAccount, eq(users.newsletterProfileRefused, false));
const signupMailbox = sql`lower(trim(${users.email})) = ${users.newsletterSignupConsent}->>'email'`;
const partnerOwner = sql`(${users.newsletterSignupConsent}->>'partnerId' is null or exists (${getPartnerClaim()}))`;

function getPartnerClaim() {
    return sql`select 1 from ${partners} where ${partners.id}::text = ${users.newsletterSignupConsent}->>'partnerId' and ${partners.ownerUserId} = ${users.id}`;
}

function lockEmail({ tx, email }: { tx: DrizzleClient; email: string }) {
    return tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('newsletter:' || ${email}, 0))`
    );
}

function liveAccount({ userId, email }: { readonly userId: string; readonly email: string }) {
    return and(
        eq(users.id, userId),
        sql`lower(trim(${users.email})) = ${email}`,
        isNull(users.deletedAt)
    );
}

/**
 * Result of an atomic initial account consent write.
 * `created`: inserted a row; `skipped_existing`: history exists or the insert lost a race.
 * `skipped_ineligible`: the account failed the locked eligibility check; this does not imply history.
 */
export type InsertNewsletterAccountConsentResult =
    | { readonly status: 'created'; readonly id: string }
    | { readonly status: 'skipped_existing' | 'skipped_ineligible' };

/** Persistence for newsletter subscribers, account consent and campaign eligibility. */
export class NewsletterSubscriberModel extends BaseModelImpl<SelectNewsletterSubscriber> {
    protected table = newsletterSubscribers;
    readonly entityName = 'newsletterSubscriber';

    protected getTableName(): string {
        return 'newsletterSubscribers';
    }

    /** Read campaign eligibility inside the caller's reservation transaction, when provided. */
    async findEligibleForCampaign({
        audience,
        tx
    }: {
        readonly audience: {
            readonly localeFilter: 'all' | 'es' | 'en' | 'pt';
            readonly contentType?: string;
            readonly weeklyCap?: number;
            readonly excludeOptedOutOfScheduleId?: string;
            readonly excludeRunId?: string;
            readonly deliveredReferenceAt?: Date;
            readonly recipientIds?: readonly string[];
        };
        readonly tx?: DrizzleClient;
    }) {
        const db = tx ?? getDb();
        const locale =
            audience.localeFilter === 'all' ? sql`TRUE` : sql`ns.locale = ${audience.localeFilter}`;
        const preference = audience.contentType
            ? sql`COALESCE((ns.preferences->>${audience.contentType})::boolean, TRUE)`
            : sql`TRUE`;
        const unreserved = audience.excludeRunId
            ? sql`NOT EXISTS (
            SELECT 1 FROM newsletter_campaign_deliveries d
            JOIN newsletter_campaigns c ON c.id = d.campaign_id
            WHERE d.subscriber_id = ns.id AND c.run_id = ${audience.excludeRunId}::uuid
        )`
            : sql`TRUE`;
        const notOptedOut = audience.excludeOptedOutOfScheduleId
            ? sql`NOT EXISTS (
            SELECT 1 FROM newsletter_schedule_optouts o
            WHERE o.subscriber_id = ns.id AND o.schedule_id = ${audience.excludeOptedOutOfScheduleId}::uuid
        )`
            : sql`TRUE`;
        // Same-run reservations and template opt-outs are not counted as soft-capped.
        const subset = audience.recipientIds
            ? sql`ns.id = ANY(${`{${audience.recipientIds.join(',')}}`}::uuid[])`
            : sql`TRUE`;
        const candidates = sql`FROM newsletter_subscribers ns
            WHERE ns.status = 'active' AND ns.deleted_at IS NULL
              AND ${locale} AND ${preference} AND ${unreserved} AND ${notOptedOut} AND ${subset}`;
        const softCap = buildSoftCapCondition({
            weeklyCap: audience.weeklyCap,
            deliveredReferenceAt: audience.deliveredReferenceAt,
            pendingLookbackHours: 24
        });
        // Aggregate in one statement so a concurrent revert cannot split the snapshots.
        const result = await db.execute<{ total: number; eligible_ids: string[] | null }>(
            sql`SELECT COUNT(*)::int AS total,
                       ARRAY_AGG(ns.id) FILTER (WHERE ${softCap}) AS eligible_ids
                ${candidates}`
        );
        const totalCandidates = result.rows[0]?.total ?? 0;
        const eligibleIds = result.rows[0]?.eligible_ids ?? [];
        return {
            eligibleIds,
            softCappedCount: totalCandidates - eligibleIds.length,
            totalCandidates
        };
    }

    /** Fetch audience roles for the whole subscriber batch; guest rows have no roles. */
    async findAudienceRoles({ recipientIds }: { readonly recipientIds: readonly string[] }) {
        if (!recipientIds.length) return [];
        return getDb()
            .select({ subscriberId: subscriber.id, role: userRole.role })
            .from(subscriber)
            .innerJoin(users, and(eq(users.id, subscriber.userId), isNull(users.deletedAt)))
            .innerJoin(userRole, eq(userRole.userId, users.id))
            .where(sql`${subscriber.id} = ANY(${`{${recipientIds.join(',')}}`}::uuid[])`);
    }

    /**
     * Subscribers whose account owns a live provider listing (HOS-2985).
     *
     * One query for the whole batch, same shape as {@link findAudienceRoles}: a
     * provider has no role, so the What's New audience adds a synthetic marker
     * for these ids. "Live" means the `host_trades` row is neither soft-deleted
     * nor revoked.
     *
     * TODO(HOS-2986): temporary exception to "roles decides visibility, section only groups". HOS-2986 replaces it with a provider role or marker, or computed audiences.
     * This lookup exists only to feed that exception.
     */
    async findProviderSubscriberIds({
        recipientIds
    }: {
        readonly recipientIds: readonly string[];
    }): Promise<string[]> {
        if (!recipientIds.length) return [];
        const rows = await getDb()
            .selectDistinct({ subscriberId: subscriber.id })
            .from(subscriber)
            .innerJoin(users, and(eq(users.id, subscriber.userId), isNull(users.deletedAt)))
            .innerJoin(
                hostTrades,
                and(
                    eq(hostTrades.ownerUserId, users.id),
                    isNull(hostTrades.deletedAt),
                    isNull(hostTrades.revokedAt)
                )
            )
            .where(sql`${subscriber.id} = ANY(${`{${recipientIds.join(',')}}`}::uuid[])`);
        return rows.map(({ subscriberId }) => subscriberId);
    }

    /** Whether a live account has neither saved onboarding consent nor subscriber history. */
    async canChooseProfileNewsletter({ userId }: { readonly userId: string }): Promise<boolean> {
        const db = getDb();
        const [account] = await db
            .select({ id: users.id })
            .from(users)
            .where(
                and(
                    eq(users.id, userId),
                    isNull(users.deletedAt),
                    noOnboardingChoice,
                    sql`not exists (${db
                        .select({ id: subscriber.id })
                        .from(subscriber)
                        .where(
                            matchingHistory({
                                userId: users.id,
                                email: sql`lower(trim(${users.email}))`
                            })
                        )})`
                )
            );
        return account !== undefined;
    }

    /** Insert only without history. Profile opt-in also requires no saved onboarding choice. */
    async insertAccountConsent({
        row,
        explicitProfile = false
    }: {
        readonly row: InsertNewsletterSubscriber & { readonly userId: string };
        readonly explicitProfile?: boolean;
    }): Promise<InsertNewsletterAccountConsentResult> {
        const email = row.email.trim().toLowerCase();
        return getDb().transaction(
            async (tx) => {
                // Acquire the mailbox lock before the eligibility statement, so its READ
                // COMMITTED snapshot sees guest rows from the preceding lock holder.
                await lockEmail({ tx, email });
                const [preflight] = await tx
                    .select({
                        hasHistory: exists(
                            tx
                                .select({ id: subscriber.id })
                                .from(subscriber)
                                .where(matchingHistory({ ...row, email }))
                        )
                    })
                    .from(users)
                    .where(
                        and(
                            liveAccount({ userId: row.userId, email }),
                            row.source === 'migration' ? historicalAccount : undefined,
                            row.status === 'active'
                                ? and(
                                      eq(users.emailVerified, true),
                                      explicitProfile
                                          ? noOnboardingChoice
                                          : sql`not ${refusedOnboarding}`
                                  )
                                : undefined
                        )
                    )
                    // Prevent email, verification, deletion and refusal changes until insert commits.
                    .for('no key update');
                if (!preflight) return { status: 'skipped_ineligible' };
                if (preflight.hasHistory) return { status: 'skipped_existing' };

                // Retain the live (user_id, channel) constraint as a backstop for other writers.
                const [inserted] = await tx
                    .insert(subscriber)
                    .values({ ...row, email })
                    .onConflictDoNothing({
                        target: [subscriber.userId, subscriber.channel],
                        where: isNull(subscriber.deletedAt)
                    })
                    .returning({ id: subscriber.id });
                return inserted
                    ? { status: 'created', id: inserted.id }
                    : { status: 'skipped_existing' };
            },
            { isolationLevel: 'read committed' }
        );
    }

    /** Read the footer-safe projection; linked status and row details stay private. */
    async findFooterSubscription({
        email,
        channel,
        tx = getDb()
    }: {
        readonly email: string;
        readonly channel: string;
        readonly tx?: DrizzleClient;
    }) {
        const [existing] = await tx
            .select({
                id: sql<
                    string | null
                >`case when ${subscriber.userId} is null then ${subscriber.id} end`,
                locale: sql<
                    string | null
                >`case when ${subscriber.userId} is null then ${subscriber.locale} end`,
                status: sql<string>`case when ${subscriber.userId} is not null then 'already_pending' else ${subscriber.status}::text end`
            })
            .from(subscriber)
            .where(
                and(
                    sql`lower(trim(${subscriber.email})) = ${email.trim().toLowerCase()}`,
                    eq(subscriber.channel, channel),
                    isNull(subscriber.deletedAt)
                )
            )
            .orderBy(sql`${subscriber.userId} is null`, subscriber.id)
            .limit(1);
        return existing;
    }

    /** Refresh only the same live, still-anonymous state observed by the footer. */
    async refreshGuestSubscription({
        id,
        status,
        now
    }: {
        readonly id: string;
        readonly status: 'pending_verification' | 'unsubscribed';
        readonly now: Date;
    }) {
        const [updated] = await getDb()
            .update(subscriber)
            .set({
                ...(status === 'unsubscribed'
                    ? { status: 'pending_verification', unsubscribedAt: null }
                    : {}),
                subscribedAt: now,
                updatedAt: now
            })
            .where(
                and(
                    eq(subscriber.id, id),
                    isNull(subscriber.userId),
                    eq(subscriber.status, status),
                    isNull(subscriber.deletedAt)
                )
            )
            .returning({ id: subscriber.id, email: subscriber.email, locale: subscriber.locale });
        return updated;
    }

    /** A token can only win against the same live, still-pending owner and channel. */
    async activateVerification({
        id,
        userId,
        channel,
        now
    }: {
        readonly id: string;
        readonly userId: string | null;
        readonly channel: string;
        readonly now: Date;
    }) {
        const [updated] = await getDb()
            .update(subscriber)
            .set({ status: 'active', verifiedAt: now, updatedAt: now })
            .where(
                and(
                    eq(subscriber.id, id),
                    userId === null ? isNull(subscriber.userId) : eq(subscriber.userId, userId),
                    eq(subscriber.channel, channel),
                    eq(subscriber.status, 'pending_verification'),
                    isNull(subscriber.deletedAt)
                )
            )
            .returning({
                email: subscriber.email,
                locale: subscriber.locale,
                userId: subscriber.userId
            });
        return updated;
    }

    /** Serialize footer inserts with account consent and recheck live email/channel state. */
    async insertGuestIfMissing({
        row
    }: {
        readonly row: Omit<InsertNewsletterSubscriber, 'userId'>;
    }) {
        const email = row.email.trim().toLowerCase();
        return getDb().transaction(
            async (tx) => {
                await lockEmail({ tx, email });
                const existing = await this.findFooterSubscription({
                    email,
                    channel: row.channel ?? 'email',
                    tx
                });
                if (existing) return { id: null, status: existing.status };
                const [inserted] = await tx
                    .insert(subscriber)
                    .values({ ...row, email, userId: null })
                    .returning({ id: subscriber.id });
                if (!inserted) throw new Error('Guest subscriber insert returned no row');
                return { id: inserted.id, status: 'pending_verification' as const };
            },
            { isolationLevel: 'read committed' }
        );
    }

    /** Keyset page over verified, live accounts, classifying any newsletter history. */
    async listBulkAccounts({ after, limit }: { readonly after?: string; readonly limit: number }) {
        const db = getDb();
        return db
            .select({
                userId: users.id,
                email: users.email,
                locale: sql<
                    string | null
                >`coalesce(${users.settings}->>'languageWeb', ${users.settings}->>'language')`,
                hasHistory: exists(
                    db
                        .select({ id: subscriber.id })
                        .from(subscriber)
                        .where(
                            matchingHistory({
                                userId: users.id,
                                email: sql`lower(trim(${users.email}))`
                            })
                        )
                ),
                refusedAtSignup: users.newsletterProfileRefused
            })
            .from(users)
            .where(
                and(
                    eq(users.emailVerified, true),
                    isNull(users.deletedAt),
                    historicalAccount,
                    after ? gt(users.id, after) : undefined
                )
            )
            .orderBy(users.id)
            .limit(limit);
    }

    /** Find durable signup work ready for consent reconciliation, without scanning settled rows. */
    async listPendingSignupConsent({
        after,
        limit
    }: {
        readonly after?: string;
        readonly limit: number;
    }) {
        return getDb()
            .select({
                id: users.id,
                email: users.email,
                emailVerified: users.emailVerified,
                newsletterSignupConsent: users.newsletterSignupConsent
            })
            .from(users)
            .where(
                and(
                    isNull(users.deletedAt),
                    isNotNull(users.newsletterSignupConsent),
                    sql`${users.newsletterSignupConsent}->>'reconciled' is null`,
                    signupMailbox,
                    partnerOwner,
                    eq(users.emailVerified, true),
                    or(
                        and(
                            eq(users.newsletterProfileRefused, false),
                            sql`${users.newsletterSignupConsent}->'newsletterOptIn' = 'true'::jsonb`
                        ),
                        sql`${users.newsletterSignupConsent}->'newsletterOptIn' = 'false'::jsonb`
                    ),
                    after ? gt(users.id, after) : undefined
                )
            )
            .orderBy(users.id)
            .limit(limit);
    }

    /** Acknowledge successful or deliberately skipped signup work while preserving its audit snapshot. */
    async markSignupConsentReconciled({
        userId,
        email
    }: {
        readonly userId: string;
        readonly email: string;
    }) {
        await getDb()
            .update(users)
            .set({
                newsletterSignupConsent: sql`${users.newsletterSignupConsent} || '{"reconciled":true}'::jsonb`
            })
            .where(
                and(
                    liveAccount({ userId, email: email.trim().toLowerCase() }),
                    signupMailbox,
                    sql`${users.newsletterSignupConsent}->>'reconciled' is null`
                )
            );
    }
}
