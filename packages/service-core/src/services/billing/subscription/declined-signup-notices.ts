/**
 * @file declined-signup-notices.ts
 * @description The ONE rule that decides when an owner still hears about a declined
 * signup (HOS-2064, HOS-2553). `CHARGE_DECLINED` is terminal and kept forever, so an
 * owner can hold an old declined row next to a live subscription in the same
 * vertical. Every surface that shows a `CHARGE_DECLINED` row reads it through
 * {@link readOwnDeclinedSignupNotices}:
 *
 * - the declined-signup notice on Mi suscripción (`GET /protected/billing-subscription/`);
 * - `readOwnSubscriptions({ includeUnsettled: true })` (host dashboard);
 * - `readAccountPlanSummary` (`/users/me/stats`, the `/mi-cuenta/` card);
 * - `countOverdueForUser` (`/users/me/pending`).
 *
 * Moved here from `apps/api/src/routes/billing-subscription/read-own-declined-signups.ts`
 * so service-core readers can share it. The clock is the caller's (`now`).
 */

import {
    agreements,
    agreementVersions,
    and,
    asc,
    desc,
    eq,
    getDb,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    or,
    plans,
    planVersions,
    sql,
    subscriptionModel,
    subscriptions
} from '@repo/db';

const DAY_MS = 86_400_000;

/** How long a declined signup keeps being shown (owner default, HOS-2064). */
export const DECLINED_SIGNUP_NOTICE_DAYS = 7;

/** One principal row as the declined-signup rule reads it. */
export interface DeclinedSignupCandidateRow {
    readonly id: string;
    readonly vertical: string;
    readonly status: string;
    readonly succeedsId: string | null;
    readonly createdAt: Date;
    readonly updatedAt: Date;
    readonly billingOptionId: string | null;
    readonly declaredPayerEmail: string | null;
    readonly planSlug: string;
    readonly planName: string;
}

/** A declined signup the owner should hear about. */
export interface DeclinedSignupNotice {
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly billingOptionId: string;
    readonly declaredPayerEmail: string | null;
    readonly declinedAt: Date;
    readonly plan: { readonly slug: string; readonly name: string };
}

/**
 * The vertical's LAST signup attempt (a row that does not succeed another), for every vertical
 * that has no live subscription. Verticals with a live row are left out entirely.
 */
function selectLastAttemptsWithoutLiveTitle(
    rows: readonly DeclinedSignupCandidateRow[]
): Array<[string, DeclinedSignupCandidateRow]> {
    const byVertical = new Map<string, DeclinedSignupCandidateRow[]>();
    for (const row of rows) {
        const bucket = byVertical.get(row.vertical) ?? [];
        bucket.push(row);
        byVertical.set(row.vertical, bucket);
    }
    const lastAttempts: Array<[string, DeclinedSignupCandidateRow]> = [];
    for (const [vertical, bucket] of byVertical) {
        if (
            bucket.some((row) => LIVE_SUBSCRIPTION_STATUSES.some((status) => status === row.status))
        )
            continue;
        const [latest] = bucket
            .filter((row) => row.succeedsId === null)
            .sort(
                (left, right) =>
                    right.createdAt.getTime() - left.createdAt.getTime() ||
                    right.id.localeCompare(left.id)
            );
        if (latest) lastAttempts.push([vertical, latest]);
    }
    return lastAttempts;
}

/**
 * Pure rule (one notice per vertical at most), ordered by vertical. A declined row is
 * shown only when it is the vertical's LAST signup attempt, it was declined less than
 * {@link DECLINED_SIGNUP_NOTICE_DAYS} days ago, and the vertical has no live subscription.
 *
 * Known risk: the seven-day window uses `updatedAt`, and the `set_updated_at`
 * trigger rewrites it on every UPDATE. A future writer that updates a
 * `CHARGE_DECLINED` row without changing its status would restart the window.
 *
 * @param input.rows - Every PRINCIPAL row of one owner, any status.
 * @param input.now - The caller's clock instant.
 * @returns The notices, one per vertical at most.
 */
export function selectDeclinedSignupNotices(input: {
    readonly rows: readonly DeclinedSignupCandidateRow[];
    readonly now: Date;
}): DeclinedSignupNotice[] {
    const notices: DeclinedSignupNotice[] = [];
    for (const [vertical, latest] of selectLastAttemptsWithoutLiveTitle(input.rows)) {
        if (
            latest.status !== 'CHARGE_DECLINED' ||
            !latest.billingOptionId ||
            input.now.getTime() - latest.updatedAt.getTime() >= DECLINED_SIGNUP_NOTICE_DAYS * DAY_MS
        )
            continue;
        notices.push({
            subscriptionId: latest.id,
            vertical,
            billingOptionId: latest.billingOptionId,
            declaredPayerEmail: latest.declaredPayerEmail,
            declinedAt: latest.updatedAt,
            plan: { slug: latest.planSlug, name: latest.planName }
        });
    }
    return notices.sort((left, right) => left.vertical.localeCompare(right.vertical));
}

/** A declined signup whose seven-day retry window has passed (HOS-2193): a restart path only. */
export interface ExpiredDeclinedSignupNotice {
    readonly subscriptionId: string;
    readonly vertical: string;
    readonly declinedAt: Date;
    readonly plan: { readonly slug: string; readonly name: string };
}

/**
 * Pure rule for the notice that follows {@link selectDeclinedSignupNotices} (one per vertical at
 * most, ordered by vertical). A declined row is listed when it is the vertical's LAST signup
 * attempt, the vertical has no live subscription, and at least
 * {@link DECLINED_SIGNUP_NOTICE_DAYS} days have passed since the decline. It deliberately does
 * not look at `billingOptionId`, unlike the retry notice: it offers a fresh start, which needs
 * no billing option, so a declined row without one still gets the restart path. It is the exact
 * complement of the retry notice, so a vertical never shows both.
 *
 * @param input.rows - Every PRINCIPAL row of one owner, any status.
 * @param input.now - The caller's clock instant.
 * @returns The expired declined signups.
 */
export function selectExpiredDeclinedSignups(input: {
    readonly rows: readonly DeclinedSignupCandidateRow[];
    readonly now: Date;
}): ExpiredDeclinedSignupNotice[] {
    const expired: ExpiredDeclinedSignupNotice[] = [];
    for (const [vertical, latest] of selectLastAttemptsWithoutLiveTitle(input.rows)) {
        if (
            latest.status !== 'CHARGE_DECLINED' ||
            input.now.getTime() - latest.updatedAt.getTime() < DECLINED_SIGNUP_NOTICE_DAYS * DAY_MS
        )
            continue;
        expired.push({
            subscriptionId: latest.id,
            vertical,
            declinedAt: latest.updatedAt,
            plan: { slug: latest.planSlug, name: latest.planName }
        });
    }
    return expired.sort((left, right) => left.vertical.localeCompare(right.vertical));
}

/**
 * Reads the owner's PRINCIPAL rows and applies {@link selectDeclinedSignupNotices}.
 *
 * @param input.userId - The owner; only their own rows are read.
 * @param input.now - The caller's clock instant.
 * @returns The declined signups the owner should still hear about.
 */
export async function readOwnDeclinedSignupNotices(input: {
    readonly userId: string;
    readonly now: Date;
}): Promise<DeclinedSignupNotice[]> {
    const candidates = await readOwnPrincipalCandidates(input.userId);
    return selectDeclinedSignupNotices({ rows: candidates, now: input.now });
}

/** An agreement whose first charge was declined, named by its trade name and no vertical. */
export interface DeclinedAgreementNotice {
    /** The payer of the LAST declined attempt. */
    readonly subscriptionId: string;
    readonly tradeName: string;
    readonly declinedAt: Date;
}

/**
 * The owner's agreement whose first charge was declined and that still waits for them (`OFFERED`),
 * or `null`. It answers for the agreement, not per attempt nor per vertical: an owner has at most
 * one offered agreement, and each retry leaves its own declined payer behind. The seven-day window
 * of the signup notices does not apply: it lasts while the agreement is offered (AC-3.21). It
 * carries no billing option and no checkout: an agreement is not retried through the plan signup.
 */
async function readDeclinedOfferedAgreement(
    userId: string
): Promise<DeclinedAgreementNotice | null> {
    const [declined] = await getDb()
        .select({
            subscriptionId: subscriptions.id,
            tradeName: agreements.tradeName,
            declinedAt: subscriptions.updatedAt
        })
        .from(agreements)
        .innerJoin(agreementVersions, eq(agreementVersions.agreementId, agreements.id))
        .innerJoin(subscriptions, eq(subscriptions.agreementVersionId, agreementVersions.id))
        .where(
            and(
                eq(agreements.customerUserId, userId),
                eq(agreements.status, 'OFFERED'),
                eq(subscriptions.class, 'ACUERDO'),
                eq(subscriptions.paymentMethod, 'CARD'),
                eq(subscriptions.status, 'CHARGE_DECLINED')
            )
        )
        .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
        .limit(1);
    return declined ?? null;
}

/**
 * Counts grace-period subscriptions and declined signups the owner can still act on. An agreement
 * counts once at most, through its CARD payer (in grace, or declined while still offered): its
 * children never count and a MANUAL payer has its own pending item (AC-3.21, D42).
 *
 * @param input.userId - The owner; only their own rows are read.
 * @param input.now - The caller's clock instant.
 * @returns How many overdue plan payments the owner has.
 */
export async function countOverdueForUser(input: {
    readonly userId: string;
    readonly now: Date;
}): Promise<number> {
    const [gracePeriodCount, declinedNotices, declinedAgreement] = await Promise.all([
        subscriptionModel.countGracePeriodForUser({ userId: input.userId }),
        readOwnDeclinedSignupNotices(input),
        readDeclinedOfferedAgreement(input.userId)
    ]);
    return gracePeriodCount + declinedNotices.length + (declinedAgreement ? 1 : 0);
}

/** Both declined-signup notices of one owner, derived from one snapshot and one instant. */
export interface OwnDeclinedSignupsForPage {
    /** Declined signups still inside the retry window. */
    readonly retry: DeclinedSignupNotice[];
    /** Declined signups whose retry window has passed (restart path only). */
    readonly expired: ExpiredDeclinedSignupNotice[];
    /** The agreement whose first charge was declined, once whatever its lines. */
    readonly agreement: DeclinedAgreementNotice | null;
}

/**
 * Reads the owner's PRINCIPAL rows ONCE and derives both the retry notices and the expired
 * notices from those rows and the same instant, so a row can never be in both lists. A declined
 * agreement comes apart, from its payer: it has no plan or vertical to group by.
 *
 * @param input.userId - The owner; only their own rows are read.
 * @param input.now - The caller's clock instant, used for both rules.
 * @returns The retry notices and the expired notices.
 */
export async function readOwnDeclinedSignupsForPage(input: {
    readonly userId: string;
    readonly now: Date;
}): Promise<OwnDeclinedSignupsForPage> {
    const [rows, agreement] = await Promise.all([
        readOwnPrincipalCandidates(input.userId),
        readDeclinedOfferedAgreement(input.userId)
    ]);
    return { ...deriveDeclinedSignupsForPage({ rows, now: input.now }), agreement };
}

/**
 * Pure core of {@link readOwnDeclinedSignupsForPage}: both lists come from the same rows and the
 * same instant, which is what makes them disjoint by construction.
 *
 * @param input.rows - Every PRINCIPAL row of one owner, any status.
 * @param input.now - The single instant both rules use.
 * @returns The retry notices and the expired notices.
 */
export function deriveDeclinedSignupsForPage(input: {
    readonly rows: readonly DeclinedSignupCandidateRow[];
    readonly now: Date;
}): Pick<OwnDeclinedSignupsForPage, 'retry' | 'expired'> {
    return {
        retry: selectDeclinedSignupNotices(input),
        expired: selectExpiredDeclinedSignups(input)
    };
}

/**
 * Every PRINCIPAL row of the owner that the declined-signup rules look at. A child of an agreement
 * is never a signup attempt, so its ended rows are left out and raise no notice. A LIVE child stays
 * in: it is the vertical's title, and it must keep silencing an older declined signup there.
 */
async function readOwnPrincipalCandidates(userId: string): Promise<DeclinedSignupCandidateRow[]> {
    const rows = await getDb()
        .select({
            id: subscriptions.id,
            vertical: subscriptions.vertical,
            status: subscriptions.status,
            succeedsId: subscriptions.succeedsId,
            createdAt: subscriptions.createdAt,
            updatedAt: subscriptions.updatedAt,
            billingOptionId: subscriptions.billingOptionId,
            declaredPayerEmail: subscriptions.declaredPayerEmail,
            planSlug: plans.slug,
            planName: plans.name
        })
        .from(subscriptions)
        .innerJoin(planVersions, eq(planVersions.id, subscriptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(
                eq(subscriptions.userId, userId),
                eq(subscriptions.class, 'PRINCIPAL'),
                or(
                    sql`${subscriptions.paymentMethod} IS DISTINCT FROM 'AGREEMENT'`,
                    inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
                )
            )
        )
        .orderBy(asc(subscriptions.createdAt), asc(subscriptions.id));
    return rows.flatMap((row) =>
        row.vertical === null ? [] : [{ ...row, vertical: row.vertical }]
    );
}
