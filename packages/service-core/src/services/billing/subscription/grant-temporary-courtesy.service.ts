import { type Clock, VerticalSchema } from '@repo/billing-verticals-contract';
import {
    and,
    courtesyGrants,
    eq,
    getDb,
    gt,
    isNull,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import { z } from 'zod';
import { hasLivePermanentGrantAnchor } from '../grant/permanent-grant-live-anchors.js';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports.js';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service.js';
import { confirmPrincipalPause } from './pause-subscription-provider.js';
import {
    preflightTemporaryCourtesy,
    type TemporaryCourtesyRefusalReason
} from './temporary-courtesy-preflight.js';
import {
    computeTemporaryCourtesyWindow,
    resolveCourtesyAnchor
} from './temporary-courtesy-window.js';

const logger = createLogger('grant-temporary-courtesy');
const monthsSchema = z.number().int().min(1);
const inputSchema = z.strictObject({
    subscriptionId: z.uuid(),
    months: z.number(),
    grantedBy: z.uuid(),
    reason: z.string().min(1),
    deadlineAt: z.date().optional()
});

/** A write the deadline fenced off: nothing was written. */
const FENCED = 'FENCED' as const;

export type { TemporaryCourtesyRefusalReason } from './temporary-courtesy-preflight.js';

/** Result of granting or extending a temporary courtesy. */
export type GrantTemporaryCourtesyResult =
    | {
          readonly outcome: 'GRANTED' | 'EXTENDED';
          readonly courtesyGrantId: string;
          readonly pauseId: string;
          readonly endsAt: Date;
      }
    | { readonly outcome: 'NOT_APPLIED' | 'LOST_RACE' }
    | { readonly outcome: 'REFUSED'; readonly reason: TemporaryCourtesyRefusalReason };

type CourtesyPorts = {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly coverageNotices?: CoverageNotices;
};

async function notifyCoverage(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly subscriptionId: string;
    readonly ports: CourtesyPorts;
}): Promise<void> {
    try {
        await (input.ports.coverageNotices ?? unwiredCoverageNotices).emitCoverageChanged({
            userId: input.userId,
            vertical: VerticalSchema.parse(input.vertical),
            sourceType: 'SUBSCRIPTION',
            change: 'CHANGED'
        });
    } catch (error) {
        logger.error(
            { subscriptionId: input.subscriptionId, error },
            'Courtesy coverage notice failed after commit'
        );
    }
}

async function markLostRace(input: {
    readonly subscriptionId: string;
}): Promise<GrantTemporaryCourtesyResult> {
    await openReconciliationMark({
        subject: { kind: 'SUBSCRIPTION', subscriptionId: input.subscriptionId },
        reason: 'TRANSICION_NO_DECLARADA',
        actor: { type: 'job' },
        correlationId: crypto.randomUUID()
    });
    return { outcome: 'LOST_RACE' };
}

/**
 * Grants S9 on an active monthly principal or extends its live S34 courtesy.
 *
 * `deadlineAt` (optional) fences the call for a caller that holds a lease on
 * it (the referral engine, HOS-3060): past it, the call neither starts the
 * provider pause (`NOT_APPLIED`) nor commits. The check runs under the
 * subscription row lock right before the writes, so a fenced call never writes
 * after the deadline. A fenced S9 write after MercadoPago already paused is
 * answered like a lost race (`LOST_RACE` plus a reconciliation mark); a fenced
 * S34 extension touched no provider and answers `NOT_APPLIED`.
 */
export async function grantTemporaryCourtesy(
    input: {
        readonly subscriptionId: string;
        readonly months: number;
        readonly grantedBy: string;
        readonly reason: string;
        readonly deadlineAt?: Date;
    },
    ports: CourtesyPorts
): Promise<GrantTemporaryCourtesyResult> {
    const value = inputSchema.parse(input);
    if (!monthsSchema.safeParse(value.months).success)
        return { outcome: 'REFUSED', reason: 'MONTHS_INVALID' };
    const db = getDb();
    const now = ports.clock.now();
    const preflight = await preflightTemporaryCourtesy({
        db,
        subscriptionId: value.subscriptionId,
        now
    });
    if (!preflight.ok) return { outcome: 'REFUSED', reason: preflight.reason };
    const { target: initial } = preflight;
    const { isS34 } = initial;
    const pastDeadline = (): boolean =>
        value.deadlineAt !== undefined && ports.clock.now().getTime() > value.deadlineAt.getTime();
    if (pastDeadline()) return { outcome: 'NOT_APPLIED' };
    if (isS34) {
        const written = await db.transaction(async (tx) => {
            const [locked] = await tx
                .select({
                    status: subscriptions.status,
                    userId: subscriptions.userId,
                    vertical: subscriptions.vertical
                })
                .from(subscriptions)
                .where(eq(subscriptions.id, value.subscriptionId))
                .for('update')
                .limit(1);
            if (
                locked?.status !== 'PAUSED' ||
                locked.userId !== initial.userId ||
                locked.vertical !== initial.vertical ||
                !locked.userId ||
                !locked.vertical
            )
                return null;
            if (pastDeadline()) return FENCED;
            if (
                await hasLivePermanentGrantAnchor({
                    userId: locked.userId,
                    vertical: locked.vertical,
                    tx
                })
            )
                return null;
            const [pause] = await tx
                .select({
                    id: subscriptionPauses.id,
                    reason: subscriptionPauses.reason,
                    expectedEndAt: subscriptionPauses.expectedEndAt
                })
                .from(subscriptionPauses)
                .where(
                    and(
                        eq(subscriptionPauses.subscriptionId, value.subscriptionId),
                        isNull(subscriptionPauses.actualEndAt)
                    )
                )
                .limit(1);
            const [grant] = await tx
                .select({
                    id: courtesyGrants.id,
                    startsAt: courtesyGrants.startsAt,
                    months: courtesyGrants.months
                })
                .from(courtesyGrants)
                .where(
                    and(
                        eq(courtesyGrants.subscriptionId, value.subscriptionId),
                        isNull(courtesyGrants.balanceMonths),
                        gt(courtesyGrants.endsAt, now)
                    )
                )
                .limit(1);
            if (pause?.reason !== 'COURTESY' || !pause.expectedEndAt || !grant) return null;
            const { endsAt } = computeTemporaryCourtesyWindow({
                anchor: grant.startsAt,
                months: grant.months + value.months
            });
            await tx
                .update(courtesyGrants)
                .set({ endsAt, months: grant.months + value.months })
                .where(eq(courtesyGrants.id, grant.id));
            await tx
                .update(subscriptionPauses)
                .set({ expectedEndAt: endsAt })
                .where(eq(subscriptionPauses.id, pause.id));
            return { courtesyGrantId: grant.id, pauseId: pause.id, endsAt };
        });
        if (written === FENCED) return { outcome: 'NOT_APPLIED' };
        if (!written) return markLostRace({ subscriptionId: value.subscriptionId });
        await notifyCoverage({
            userId: initial.userId,
            vertical: initial.vertical,
            subscriptionId: value.subscriptionId,
            ports
        });
        return { outcome: 'EXTENDED', ...written };
    }

    if (initial.authorizationId) {
        const confirmed = await confirmPrincipalPause({
            subscriptionId: value.subscriptionId,
            authorizationId: initial.authorizationId,
            provider: ports.provider,
            clock: ports.clock
        });
        if (confirmed === 'NOT_APPLIED') return { outcome: 'NOT_APPLIED' };
    }
    const written = await db.transaction(async (tx) => {
        const [locked] = await tx
            .select({
                status: subscriptions.status,
                class: subscriptions.class,
                userId: subscriptions.userId,
                vertical: subscriptions.vertical,
                nextChargeAt: subscriptions.nextChargeAt
            })
            .from(subscriptions)
            .where(eq(subscriptions.id, value.subscriptionId))
            .for('update')
            .limit(1);
        if (
            locked?.status !== 'ACTIVE' ||
            locked.class !== 'PRINCIPAL' ||
            locked.userId !== initial.userId ||
            locked.vertical !== initial.vertical ||
            !locked.userId ||
            !locked.vertical
        )
            return null;
        if (pastDeadline()) return FENCED;
        if (!locked.nextChargeAt)
            logger.warn(
                { subscriptionId: value.subscriptionId },
                'Courtesy grant has no next charge date; anchoring at now'
            );
        const anchor = resolveCourtesyAnchor({
            nextChargeAt: locked.nextChargeAt,
            now,
            cycleMonths: 1
        });
        const window = computeTemporaryCourtesyWindow({ anchor, months: value.months });
        const [existingPause] = await tx
            .select({ id: subscriptionPauses.id })
            .from(subscriptionPauses)
            .where(
                and(
                    eq(subscriptionPauses.subscriptionId, value.subscriptionId),
                    isNull(subscriptionPauses.actualEndAt)
                )
            )
            .limit(1);
        if (existingPause) return null;
        if (
            await hasLivePermanentGrantAnchor({
                userId: locked.userId,
                vertical: locked.vertical,
                tx
            })
        )
            return null;
        const [paused] = await tx
            .update(subscriptions)
            .set({ status: 'PAUSED' })
            .where(
                and(eq(subscriptions.id, value.subscriptionId), eq(subscriptions.status, 'ACTIVE'))
            )
            .returning({ id: subscriptions.id });
        if (!paused) return null;
        const [grant] = await tx
            .insert(courtesyGrants)
            .values({
                beneficiaryUserId: locked.userId,
                months: value.months,
                startsAt: window.startsAt,
                endsAt: window.endsAt,
                grantedBy: value.grantedBy,
                reason: value.reason,
                subscriptionId: value.subscriptionId,
                balanceMonths: null
            })
            .returning({ id: courtesyGrants.id });
        if (!grant) throw new Error('Temporary courtesy grant insert returned no row');
        const [pause] = await tx
            .insert(subscriptionPauses)
            .values({
                subscriptionId: value.subscriptionId,
                reason: 'COURTESY',
                requestedMonths: value.months,
                startsAt: now,
                expectedEndAt: window.endsAt
            })
            .returning({ id: subscriptionPauses.id });
        if (!pause) throw new Error('Temporary courtesy pause insert returned no row');
        return { courtesyGrantId: grant.id, pauseId: pause.id, endsAt: window.endsAt };
    });
    if (written === FENCED) {
        logger.warn(
            { subscriptionId: value.subscriptionId, deadlineAt: value.deadlineAt },
            'Courtesy write fenced by its deadline after the provider pause; left unrecorded'
        );
        return markLostRace({ subscriptionId: value.subscriptionId });
    }
    if (!written) return markLostRace({ subscriptionId: value.subscriptionId });
    await notifyCoverage({
        userId: initial.userId,
        vertical: initial.vertical,
        subscriptionId: value.subscriptionId,
        ports
    });
    return { outcome: 'GRANTED', ...written };
}
