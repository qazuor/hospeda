/**
 * The read-only eligibility checks of a temporary courtesy (S9 grant or S34
 * extension), shared by `grantTemporaryCourtesy` and by callers that must pick
 * a subscription the courtesy will accept before calling it (the referral
 * reward engine, HOS-3060). One source for the refusal rules: the service
 * runs this first and then re-checks what can race under its own locks.
 *
 * @module temporary-courtesy-preflight
 */
import type { DrizzleClient } from '@repo/db';
import {
    and,
    billingOptions,
    courtesyGrants,
    eq,
    gt,
    isNull,
    providerLinks,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { hasLivePermanentGrantAnchor } from '../grant/permanent-grant-live-anchors.js';

/** Reasons for refusing a temporary courtesy. */
export type TemporaryCourtesyRefusalReason =
    | 'NOT_PRINCIPAL'
    | 'NOT_MONTHLY'
    | 'MONTHS_INVALID'
    | 'SUBSCRIPTION_PAUSED'
    | 'NOT_ELIGIBLE'
    | 'LIVE_GRANT_ANCHOR'
    | 'NO_PROVIDER_LINK'
    | 'AGREEMENT_COURTESY_NOT_AVAILABLE';

/** The subscription facts the courtesy needs once the preflight passed. */
export interface TemporaryCourtesyTarget {
    readonly userId: string;
    readonly vertical: string;
    /** `true` for an S34 extension of a live courtesy, `false` for a fresh S9 grant. */
    readonly isS34: boolean;
    /** The provider authorization to pause (S9 on a CARD subscription), else `null`. */
    readonly authorizationId: string | null;
}

/** Result of {@link preflightTemporaryCourtesy}. */
export type TemporaryCourtesyPreflight =
    | { readonly ok: true; readonly target: TemporaryCourtesyTarget }
    | { readonly ok: false; readonly reason: TemporaryCourtesyRefusalReason };

/**
 * Checks, without writing anything, whether a temporary courtesy would be
 * accepted on a subscription now: a monthly PRINCIPAL that is either ACTIVE
 * with no open pause (S9) or PAUSED by a COURTESY pause with a live grant
 * (S34); never under a customer pause or a live permanent-grant anchor; and an
 * S9 on a CARD subscription needs its provider link.
 *
 * @param input.db - Database or transaction to read with
 * @param input.subscriptionId - The candidate subscription
 * @param input.now - The caller's clock
 * @returns The target facts, or the refusal reason the courtesy would answer
 */
export async function preflightTemporaryCourtesy(input: {
    readonly db: DrizzleClient;
    readonly subscriptionId: string;
    readonly now: Date;
}): Promise<TemporaryCourtesyPreflight> {
    const { db, subscriptionId, now } = input;
    const [initial] = await db
        .select({
            class: subscriptions.class,
            status: subscriptions.status,
            paymentMethod: subscriptions.paymentMethod,
            billingOptionId: subscriptions.billingOptionId,
            userId: subscriptions.userId,
            vertical: subscriptions.vertical
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1);
    if (initial && (initial.class === 'ACUERDO' || initial.paymentMethod === 'AGREEMENT'))
        return { ok: false, reason: 'AGREEMENT_COURTESY_NOT_AVAILABLE' };
    if (initial?.class !== 'PRINCIPAL') return { ok: false, reason: 'NOT_PRINCIPAL' };
    const [option] = initial.billingOptionId
        ? await db
              .select({ cycle: billingOptions.cycle })
              .from(billingOptions)
              .where(eq(billingOptions.id, initial.billingOptionId))
              .limit(1)
        : [];
    if (option?.cycle !== 'monthly') return { ok: false, reason: 'NOT_MONTHLY' };
    if (!initial.userId || !initial.vertical) return { ok: false, reason: 'NOT_ELIGIBLE' };
    const [openPause] = await db
        .select({ reason: subscriptionPauses.reason })
        .from(subscriptionPauses)
        .where(
            and(
                eq(subscriptionPauses.subscriptionId, subscriptionId),
                isNull(subscriptionPauses.actualEndAt)
            )
        )
        .limit(1);
    if (openPause?.reason === 'CUSTOMER_REQUEST')
        return { ok: false, reason: 'SUBSCRIPTION_PAUSED' };
    const isS9 = initial.status === 'ACTIVE' && !openPause;
    const isS34 = initial.status === 'PAUSED' && openPause?.reason === 'COURTESY';
    if (!isS9 && !isS34) return { ok: false, reason: 'NOT_ELIGIBLE' };
    if (isS34) {
        const [live] = await db
            .select({ id: courtesyGrants.id })
            .from(courtesyGrants)
            .where(
                and(
                    eq(courtesyGrants.subscriptionId, subscriptionId),
                    isNull(courtesyGrants.balanceMonths),
                    gt(courtesyGrants.endsAt, now)
                )
            )
            .limit(1);
        if (!live) return { ok: false, reason: 'NOT_ELIGIBLE' };
    }
    if (
        await hasLivePermanentGrantAnchor({
            userId: initial.userId,
            vertical: initial.vertical,
            tx: db
        })
    )
        return { ok: false, reason: 'LIVE_GRANT_ANCHOR' };
    let authorizationId: string | null = null;
    if (!isS34 && initial.paymentMethod === 'CARD') {
        const [link] = await db
            .select({ authorizationId: providerLinks.providerId })
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, subscriptionId))
            .limit(1);
        if (!link) return { ok: false, reason: 'NO_PROVIDER_LINK' };
        authorizationId = link.authorizationId;
    }
    return {
        ok: true,
        target: { userId: initial.userId, vertical: initial.vertical, isS34, authorizationId }
    };
}
