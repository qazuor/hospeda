/**
 * The hourly consistency check of commercial agreements (HOS-2211, M2; HOS-3596; HOS-3602). It
 * finds the children a payer writer marked or never saw, the add-ons a purchase should have
 * refused and the Tourist VIP a D26/D18 race left duplicated. It never grants nor reactivates
 * coverage: over a LIVE payer it only marks, and the one child write it makes closes a child
 * whose payer already ended. Ordinary subscriptions have no payer, so no read here ever returns
 * one.
 *
 * The writer checks (a) and (d) select their payers without locks and handle each one in its own
 * transaction, which reads again under the payer lock before writing; a payer that fails rolls
 * back alone, is counted and is selected again by the next run. The mark-only checks (b) and (e)
 * live in `agreement-consistency-marks.ts`, and check (c), the one that reads the provider, in
 * `check-stale-applying-versions.ts`.
 */
import { VerticalSchema } from '@repo/billing-verticals-contract';
import {
    type AgreementPayerChildRow,
    and,
    asc,
    type DrizzleClient,
    eq,
    findLiveAgreementPayersWithChildren,
    findLiveChildrenOfTerminalAgreementPayers,
    getDb,
    type SelectSubscription,
    SYSTEM_USER_ID,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ListingVertical, VerticalValue } from '@repo/schemas';
import { recordCoverageLossIfUncovered } from '../coverage/coverage-loss';
import type { CoverageNotices } from '../payment/payment-ports';
import { liftReconciliationMark } from '../reconciliation/lift-reconciliation-mark.service';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import {
    runAddonOnChildCheck,
    runDuplicatedTouristVipCheck
} from './agreement-consistency-marks.ts';
import type { AgreementExitPorts } from './agreement-exit.ts';
import { lockAgreementScopeForPayer } from './agreement-scope-lock.ts';
import {
    type AgreementProviderReadPorts,
    checkStaleApplyingVersions
} from './check-stale-applying-versions.ts';
import { emitAgreementCoverageChanges } from './emit-agreement-coverage-changes.ts';
import {
    type AgreementOfferExpiryResult,
    expireAgreementOffers
} from './expire-agreement-offers.service.ts';
import {
    type AgreementSubscriptionState,
    childDisagrees,
    coverageLostAt,
    isTerminalAgreementStatus,
    terminalTargetFor
} from './map-payer-status.ts';
import type { SubscriptionStatus } from './payer-transition.ts';

const logger = createLogger('agreement-consistency-check');

/** Input of {@link runAgreementConsistencyCheck}. */
export interface AgreementConsistencyCheckInput {
    readonly now: Date;
    /** Reports what the run would touch and writes nothing. */
    readonly dryRun: boolean;
    /** The client; defaults to `getDb()` at call time. */
    readonly db?: DrizzleClient;
    /** The job's budget; check (c) stops before its next version when it aborts. */
    readonly signal?: AbortSignal;
}

/** Which of these listings exist in one vertical, answered by a single read. */
export type AgreementListingReader = (input: {
    readonly vertical: ListingVertical;
    readonly listingIds: readonly string[];
}) => Promise<readonly string[]>;

/** Dependencies of {@link runAgreementConsistencyCheck}. */
export interface AgreementConsistencyCheckPorts {
    readonly coverageNotices?: CoverageNotices;
    /**
     * Reads the `LISTING` add-on targets of check (b). When a live `LISTING` target exists and
     * this port is missing, check (b) fails the whole run instead of skipping.
     */
    readonly listingsInVertical?: AgreementListingReader;
    /** Provider and clock of check (c); without them a stale `APPLYING` version fails the run. */
    readonly providerReads?: AgreementProviderReadPorts;
    /** Closure ports of the offer expiry; the job always wires them, without them it is skipped. */
    readonly offerExit?: AgreementExitPorts;
}

/** What one check did, or would do on a dry run. */
export interface AgreementCheckResult {
    /** The rows it acted on. */
    readonly subscriptionIds: readonly string[];
    /** The subjects whose transaction failed; the next run selects them again. */
    readonly failedPayerIds: readonly string[];
}

/** What a run did, per check. */
export interface AgreementConsistencyCheckResult {
    readonly dryRun: boolean;
    /** Check (a): children marked because they disagree with their live payer. */
    readonly misalignedChildren: AgreementCheckResult;
    /** Check (d): live children closed because their payer already ended. */
    readonly orphanedChildren: AgreementCheckResult;
    /** Check (b): children a live `VERTICAL_SUBSCRIPTION`/`LISTING` add-on targets (MOT:28). */
    readonly addonOnChild: AgreementCheckResult;
    /** Check (e): non-agreement principals duplicating an agreement's Tourist VIP (MOT:29). */
    readonly duplicatedTouristVip: AgreementCheckResult;
    /** Check (c): payers whose stale `APPLYING` version was promoted or marked (MOT:27). */
    readonly staleApplyingVersions: AgreementCheckResult;
    /** Offers closed as expired (HOS-4543); present when `offerExit` is wired. */
    readonly offerExpiry?: AgreementOfferExpiryResult;
}

/** What handling one payer produced, for the after-commit half. */
interface PayerOutcome {
    readonly childIds: readonly string[];
    readonly userId: string | null;
    readonly changedVerticals: readonly VerticalValue[];
}

/** One check: its unlocked selection and what it does with one payer under the locks. */
interface AgreementCheck {
    readonly select: (db: DrizzleClient) => Promise<readonly AgreementPayerChildRow[]>;
    readonly handlePayer: (input: {
        readonly tx: DrizzleClient;
        readonly payerId: string;
        readonly now: Date;
    }) => Promise<PayerOutcome>;
    readonly alert: string;
}

const NOTHING: PayerOutcome = { childIds: [], userId: null, changedVerticals: [] };

function stateOf(row: SelectSubscription): AgreementSubscriptionState {
    return { ...row, status: row.status as SubscriptionStatus };
}

/** Locks the payer and then its children by id: the tail of the global lock order. */
async function lockPayerAndChildren({
    tx,
    payerId
}: {
    readonly tx: DrizzleClient;
    readonly payerId: string;
}) {
    const [payer] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, payerId))
        .for('update');
    if (!payer) throw new Error('Agreement payer disappeared');
    const children = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.payerSubscriptionId, payerId))
        .orderBy(asc(subscriptions.id))
        .for('update');
    return { payer: { row: payer, state: stateOf(payer) }, children };
}

/** S14 on a child that disagrees with its payer; an open mark accumulates. */
async function markChild(input: {
    readonly tx: DrizzleClient;
    readonly child: SelectSubscription;
    readonly expectedStatus: string;
}) {
    const { mark } = await openReconciliationMark({
        tx: input.tx,
        subject: { kind: 'SUBSCRIPTION', subscriptionId: input.child.id },
        reason: 'HIJA_DE_ACUERDO_DESALINEADA',
        actor: { type: 'job' },
        correlationId: crypto.randomUUID(),
        detail: [{ field: 'status', old: input.child.status, new: input.expectedStatus }]
    });
    return mark;
}

/** Check (a), AC-6.4: marks each child that disagrees with its live payer. Writes no child. */
const misalignedChildren: AgreementCheck = {
    alert: 'Agreement child disagrees with its payer',
    select: async (db) =>
        (await findLiveAgreementPayersWithChildren({ db })).filter(({ payer, child }) =>
            childDisagrees({ payer: stateOf(payer), child: stateOf(child) })
        ),
    handlePayer: async ({ tx, payerId }) => {
        const { payer, children } = await lockPayerAndChildren({ tx, payerId });
        // It ended meanwhile: check (d) owns the children it may have left alive.
        if (isTerminalAgreementStatus(payer.state.status)) return NOTHING;
        const drifted = children.filter((child) =>
            childDisagrees({ payer: payer.state, child: stateOf(child) })
        );
        for (const child of drifted)
            await markChild({ tx, child, expectedStatus: payer.state.status });
        return { ...NOTHING, childIds: drifted.map((child) => child.id) };
    }
};

/** Closes one live child of a terminal payer; answers the vertical that lost coverage, if any. */
async function closeOrphanedChild({
    tx,
    payer,
    child,
    now
}: {
    readonly tx: DrizzleClient;
    readonly payer: AgreementSubscriptionState;
    readonly child: SelectSubscription;
    readonly now: Date;
}): Promise<VerticalValue | null> {
    const state = stateOf(child);
    const target = terminalTargetFor(payer, state);
    const written = await tx
        .update(subscriptions)
        .set({ status: target, updatedAt: now })
        .where(and(eq(subscriptions.id, child.id), eq(subscriptions.status, child.status)))
        .returning({ id: subscriptions.id });
    if (written.length === 0) throw new Error('Agreement child changed under its lock');
    const mark = await markChild({ tx, child, expectedStatus: target });
    await liftReconciliationMark(
        { tx, markId: mark.id, expectedVersion: mark.version, liftedBy: SYSTEM_USER_ID },
        { clock: { now: () => now } }
    );
    // A child that was never activated covered nothing.
    if (state.status === 'PENDING_AUTHORIZATION') return null;
    if (!child.userId) throw new Error('Agreement child has no user');
    const vertical = VerticalSchema.parse(child.vertical);
    await recordCoverageLossIfUncovered({
        tx,
        userId: child.userId,
        vertical,
        lostAt: coverageLostAt({ child, now }),
        clock: { now: () => now }
    });
    return vertical;
}

/** Check (d), AC-6.14: closes each live child of a terminal payer, marked and lifted at once. */
const orphanedChildren: AgreementCheck = {
    alert: 'Agreement child outlived its payer and was closed',
    select: async (db) => findLiveChildrenOfTerminalAgreementPayers({ db }),
    handlePayer: async ({ tx, payerId, now }) => {
        await lockAgreementScopeForPayer({ tx, payerSubscriptionId: payerId });
        const { payer, children } = await lockPayerAndChildren({ tx, payerId });
        if (!isTerminalAgreementStatus(payer.state.status)) return NOTHING;
        const live = children.filter((child) =>
            childDisagrees({ payer: payer.state, child: stateOf(child) })
        );
        const changedVerticals: VerticalValue[] = [];
        for (const child of live) {
            const vertical = await closeOrphanedChild({ tx, payer: payer.state, child, now });
            if (vertical) changedVerticals.push(vertical);
        }
        return {
            childIds: live.map((child) => child.id),
            userId: payer.row.userId,
            changedVerticals
        };
    }
};

/** Every check of the run, in order: (a) hands to (d) a payer that ended in between. */
const CHECKS = { misalignedChildren, orphanedChildren } as const;

async function runCheck(input: {
    readonly check: AgreementCheck;
    readonly db: DrizzleClient;
    readonly now: Date;
    readonly dryRun: boolean;
    readonly ports: AgreementConsistencyCheckPorts;
}): Promise<AgreementCheckResult> {
    const { check, db, now, dryRun, ports } = input;
    const selected = await check.select(db);
    if (dryRun)
        return { subscriptionIds: selected.map(({ child }) => child.id), failedPayerIds: [] };
    const subscriptionIds: string[] = [];
    const failedPayerIds: string[] = [];
    for (const payerId of new Set(selected.map(({ payer }) => payer.id))) {
        try {
            const outcome = await db.transaction((tx) => check.handlePayer({ tx, payerId, now }));
            subscriptionIds.push(...outcome.childIds);
            for (const childId of outcome.childIds)
                logger.error(
                    { error: new Error(check.alert), childId, payerSubscriptionId: payerId },
                    check.alert,
                    { capture: true }
                );
            if (outcome.userId)
                await emitAgreementCoverageChanges(
                    { userId: outcome.userId, verticals: outcome.changedVerticals },
                    ports.coverageNotices
                );
        } catch (error) {
            failedPayerIds.push(payerId);
            logger.error(
                { error, payerSubscriptionId: payerId },
                'Agreement consistency check failed on a payer; retried next run',
                { capture: true }
            );
        }
    }
    return { subscriptionIds, failedPayerIds };
}

/**
 * Compares every agreement child with its payer. Two overlapping runs are harmless: the row locks
 * serialize them, a repeated mark accumulates on the open one and a closed child is not selected
 * again. It emits no analytics fact.
 *
 * @param input.now - The instant of the run
 * @param input.dryRun - Report only
 * @param input.db - The client; defaults to `getDb()`
 * @param ports - The listing reader of check (b) and the coverage notices sent after each commit
 * @returns What each check did, or would do
 */
export async function runAgreementConsistencyCheck(
    input: AgreementConsistencyCheckInput,
    ports: AgreementConsistencyCheckPorts = {}
): Promise<AgreementConsistencyCheckResult> {
    const { now, dryRun } = input;
    const common = { db: input.db ?? getDb(), now, dryRun, ports };
    const offerExpiry = ports.offerExit
        ? await expireAgreementOffers({ dryRun, signal: input.signal }, ports.offerExit)
        : undefined;
    const result = {
        dryRun,
        ...(offerExpiry ? { offerExpiry } : {}),
        misalignedChildren: await runCheck({ ...common, check: CHECKS.misalignedChildren }),
        orphanedChildren: await runCheck({ ...common, check: CHECKS.orphanedChildren }),
        addonOnChild: await runAddonOnChildCheck({
            db: common.db,
            dryRun,
            ports
        }),
        duplicatedTouristVip: await runDuplicatedTouristVipCheck({ db: common.db, dryRun }),
        // Last: it is the only one that waits for the provider.
        staleApplyingVersions: await checkStaleApplyingVersions({
            db: common.db,
            now,
            dryRun,
            signal: input.signal,
            ports: ports.providerReads
        })
    };
    logger.info(result, 'Agreement consistency check finished');
    return result;
}
