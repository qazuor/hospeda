import type { Clock } from '@repo/billing-verticals-contract';
import {
    creationSweepModel,
    getDb,
    partnerApplicationModel,
    reconciliationInventoryModel
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    ApprovalUrlRejectedError,
    actStartInstant,
    assertFreshForAct,
    type PaymentProvider,
    PaymentProviderError,
    sanitizeApprovalUrl
} from '@repo/payments';
import { extractPostgresErrorCause } from '../../../../utils/postgres-error-cause.js';
import { buildProviderReason } from '../../plan-display-name.js';
import { buildAgreementReturnUrl } from '../../subscription/authorization-return-url.js';
import {
    type AppliedAuthorizationResult,
    appliedAuthorizationResult,
    isRejectedCreationResult
} from '../../subscription/resolve-live-commitment.js';
import { authorizePendingSubscription } from '../../subscription/start-subscription.service.js';
import {
    creationLookupEmails,
    type SearchesByEmail,
    searchCreationCandidates
} from './creation-lookup.js';

/** One row's backoff write, recorded only once its action succeeded (HOS-1999). */
type CreationSweepAttemptWrite = Parameters<typeof creationSweepModel.upsertAttempt>[0];

export const CREATION_GRACE_MS = 5 * 60_000;
export const CREATION_RECREATE_AFTER_MS = 15 * 60_000;
const CREATION_FIRST_SEARCH_MS = 15 * 60_000;
const CREATION_REPEAT_SEARCH_MS = 60 * 60_000;
// The provider identity matches start-subscription.service.ts and handle-unknown-authorization.service.ts.
const PROVIDER = 'MERCADO_PAGO' as const;
const logger = createLogger('billing-creations-sweep');

export interface CreationsSweepSummary {
    readonly rowsExamined: number;
    readonly stoppedOnBudget: boolean;
    readonly linked: number;
    /** Creation keys completed with the recovered checkout, on link or on a later heal (HOS-1725). */
    readonly keysCompleted: number;
    readonly duplicatesCancelled: number;
    readonly alreadyCancelled: number;
    readonly recreated: number;
    readonly skippedTooFresh: number;
    readonly skippedNotDue: number;
    readonly skippedNoEmail: number;
    readonly skippedLiveElsewhere: number;
    readonly skippedRaced: number;
    /** Unlinked rows not recreated because their newest creation was rejected (HOS-2726). */
    readonly skippedRejected: number;
    readonly rowsFailed: number;
    readonly failures: readonly { subscriptionId: string; message: string }[];
    readonly startedAt: Date;
    readonly finishedAt: Date;
}

export async function runCreationsSweep(
    input: { pageSize?: number; correlationId?: string; signal?: AbortSignal } = {},
    ports: { provider: PaymentProvider; clock: Clock; returnUrl: string; random?: () => number }
): Promise<CreationsSweepSummary> {
    const pageSize = input.pageSize ?? 100;
    const startedAt = ports.clock.now();
    const failures: { subscriptionId: string; message: string }[] = [];
    let rowsExamined = 0,
        linked = 0,
        keysCompleted = 0,
        duplicatesCancelled = 0,
        alreadyCancelled = 0,
        recreated = 0;
    let skippedTooFresh = 0,
        skippedNotDue = 0,
        skippedNoEmail = 0,
        skippedLiveElsewhere = 0,
        skippedRaced = 0,
        skippedRejected = 0,
        rowsFailed = 0;
    let afterSubscriptionId: string | undefined;
    let stoppedOnBudget = false;
    const searchesByEmail: SearchesByEmail = new Map();
    for (;;) {
        const page = await creationSweepModel.listPendingCreationPage({
            now: ports.clock.now(),
            afterSubscriptionId,
            limit: pageSize
        });
        const attempts = await creationSweepModel.listAttempts({
            subscriptionIds: page.map((row) => row.subscription.id)
        });
        const attemptsById = new Map(attempts.map((attempt) => [attempt.subscriptionId, attempt]));
        for (const row of page) {
            if (input.signal?.aborted) {
                stoppedOnBudget = true;
                break;
            }
            rowsExamined++;
            const { subscription, providerLink, newestCreateKey, payerEmail, planName, planSlug } =
                row;
            // HOS-1999: the backoff advances only once the row's action succeeded.
            // A failed link, cancel or recreate leaves the row due on the next tick.
            let attemptToRecord: CreationSweepAttemptWrite | undefined;
            let rowActionFailed = false;
            let cancellationFailure: unknown;
            // The key this row's recreation minted, while that recreation is in flight.
            let recreationKey: string | undefined;
            try {
                const cancelAndCount = async (authorizationId: string) => {
                    try {
                        const result = await cancelDuplicate(
                            authorizationId,
                            subscription.id,
                            ports
                        );
                        if (result === 'CANCELLED') duplicatesCancelled++;
                        if (result === 'ALREADY_CANCELLED') alreadyCancelled++;
                        if (result === 'MISMATCH') skippedRaced++;
                    } catch (error) {
                        if (cancellationFailure === undefined) {
                            cancellationFailure = error;
                            rowsFailed++;
                            const message = error instanceof Error ? error.message : String(error);
                            failures.push({ subscriptionId: subscription.id, message });
                            logger.error(
                                { subscriptionId: subscription.id, error: message },
                                'Creation duplicate cancellation failed'
                            );
                        }
                    }
                };
                const rowStartedAt = ports.clock.now();
                if (!payerEmail?.trim()) {
                    skippedNoEmail++;
                    continue;
                }
                const age =
                    rowStartedAt.getTime() -
                    (newestCreateKey?.createdAt ?? subscription.createdAt).getTime();
                if (!providerLink && age < CREATION_GRACE_MS) {
                    skippedTooFresh++;
                    continue;
                }
                const previous = attemptsById.get(subscription.id);
                const resetMarker = newestCreateKey?.key ?? null;
                if (
                    previous &&
                    previous.resetMarker === resetMarker &&
                    previous.nextSearchAt > rowStartedAt
                ) {
                    skippedNotDue++;
                    continue;
                }
                // Searches are shared across rows with the same payer email for this run. HOS-2728:
                // every unresolved creation's own email is searched too, not only the current one.
                const found = await searchCreationCandidates({
                    emails: await creationLookupEmails({
                        subscriptionId: subscription.id,
                        declaredPayerEmail: payerEmail
                    }),
                    searches: searchesByEmail,
                    provider: ports.provider
                });
                const count = previous?.resetMarker === resetMarker ? previous.attempts : 0;
                const step = count === 0 ? CREATION_FIRST_SEARCH_MS : CREATION_REPEAT_SEARCH_MS;
                const jitter =
                    Math.max(0, Math.min(1, (ports.random ?? Math.random)())) * step * 0.1;
                attemptToRecord = {
                    subscriptionId: subscription.id,
                    attempts: count + 1,
                    nextSearchAt: new Date(ports.clock.now().getTime() + step + jitter),
                    resetMarker
                };
                const named = found.authorizations.filter(
                    (candidate) => candidate.reference === subscription.id
                );
                const pending = named.filter((candidate) => candidate.status === 'pending');
                if (providerLink) {
                    for (const candidate of pending) {
                        if (candidate.authorizationId === providerLink.providerId) continue;
                        await cancelAndCount(candidate.authorizationId);
                    }
                    // HOS-1725: a row linked before the sweep completed keys stays a 409
                    // for S1 until its window closes. Heal it from the linked creation.
                    if (newestCreateKey && newestCreateKey.completedAt === null) {
                        const healed = await healLinkedCreateKey({
                            subscriptionId: subscription.id,
                            authorizationId: providerLink.providerId,
                            ports
                        });
                        if (healed) keysCompleted++;
                    }
                    continue;
                }
                if (pending.length) {
                    const ordered = [...pending].sort(
                        (a, b) =>
                            Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
                            b.authorizationId.localeCompare(a.authorizationId)
                    );
                    let winner: string | undefined;
                    let winnerRead: CreationRead | undefined;
                    for (const candidate of ordered) {
                        const read = await readById(candidate.authorizationId, ports);
                        if (read.reference !== subscription.id || read.status === 'cancelled')
                            continue;
                        winner = candidate.authorizationId;
                        winnerRead = read;
                        break;
                    }
                    if (!winner || !winnerRead) {
                        // HOS-2728: a stale hit is no answer while another search failed.
                        if (found.failures.length > 0) throw found.failures[0];
                        skippedRaced++;
                        continue;
                    }
                    const checkoutUrl = checkoutUrlOf({
                        creation: winnerRead,
                        subscriptionId: subscription.id
                    });
                    const outcome = await linkWinner({
                        subscriptionId: subscription.id,
                        providerId: winner,
                        completion: checkoutUrl
                            ? appliedAuthorizationResult({ authorizationId: winner, checkoutUrl })
                            : null,
                        completedAt: ports.clock.now()
                    });
                    if (outcome.status === 'RACED') {
                        skippedRaced++;
                        continue;
                    }
                    linked++;
                    if (outcome.keyCompleted) keysCompleted++;
                    for (const candidate of ordered) {
                        if (candidate.authorizationId === winner) continue;
                        await cancelAndCount(candidate.authorizationId);
                    }
                    continue;
                }
                // HOS-2728: no verified winner while a search failed is not absence. Fail the row
                // so it stays due (HOS-1999) instead of recreating or recording a clean attempt.
                if (found.failures.length > 0) throw found.failures[0];
                if (named.some((candidate) => candidate.status !== 'cancelled')) {
                    skippedLiveElsewhere++;
                    continue;
                }
                if (named.length === 0 && age >= CREATION_RECREATE_AFTER_MS) {
                    // HOS-2726: a rejection is deterministic; resending it unattended only
                    // repeats the 4xx. The person's own S1 retry still recreates it. The
                    // attempt is recorded in `finally`, so the backoff keeps escalating.
                    if (
                        newestCreateKey &&
                        newestCreateKey.completedAt !== null &&
                        isRejectedCreationResult(newestCreateKey.result)
                    ) {
                        skippedRejected++;
                        continue;
                    }
                    const minted = await creationSweepModel.mintCreateKeyIfUnlinked({
                        subscriptionId: subscription.id,
                        createdAt: ports.clock.now(),
                        // HOS-2726: refuse when S1 minted a newer key after this page was read.
                        expectedNewestKey: newestCreateKey?.key ?? null
                    });
                    if (!minted) {
                        skippedRaced++;
                        continue;
                    }
                    recreationKey = minted.key;
                    if (subscription.class === 'ACUERDO') {
                        // An agreement payer's terms and reason come from its immutable version,
                        // and its return URL points at the agreement result screen in the account
                        // locale (the sweep cannot know whether the payer came from a link).
                        const lang = await partnerApplicationModel.readAccountLocaleByUserId({
                            tx: getDb(),
                            userId: subscription.userId ?? ''
                        });
                        await authorizePendingSubscription({
                            pending: { subscription, idempotencyKey: minted.key },
                            provider: ports.provider,
                            clock: ports.clock,
                            returnUrl: ports.returnUrl,
                            returnUrlBuilder: ({ siteUrl }) =>
                                buildAgreementReturnUrl({ siteUrl, lang }),
                            payerEmail,
                            firstChargeAt: subscription.firstChargeAt?.toISOString()
                        });
                    } else {
                        await authorizePendingSubscription({
                            pending: { subscription, idempotencyKey: minted.key },
                            provider: ports.provider,
                            clock: ports.clock,
                            reason: await buildProviderReason({
                                vertical: subscription.vertical ?? '',
                                plan: { slug: planSlug ?? '', name: planName ?? '' }
                            }),
                            returnUrl: ports.returnUrl,
                            payerEmail,
                            firstChargeAt: subscription.firstChargeAt?.toISOString()
                        });
                    }
                    recreated++;
                }
            } catch (error) {
                // HOS-2726: a recreation the provider rejected still failed, but it is no reason
                // to retry on the next tick. Record its attempt under the key it minted, so the
                // backoff continues instead of restarting for a key the sweep made itself.
                if (recreationKey && attemptToRecord && isCreationRejection(error)) {
                    attemptToRecord = { ...attemptToRecord, resetMarker: recreationKey };
                } else {
                    rowActionFailed = true;
                }
                rowsFailed++;
                const message = error instanceof Error ? error.message : String(error);
                failures.push({ subscriptionId: subscription.id, message });
                logger.error(
                    { subscriptionId: subscription.id, error: message },
                    'Creation sweep row failed'
                );
            } finally {
                // `finally` also runs on every `continue` above, so each successful
                // exit after the search records its attempt here.
                if (attemptToRecord && !rowActionFailed && cancellationFailure === undefined) {
                    try {
                        await creationSweepModel.upsertAttempt(attemptToRecord);
                    } catch (error) {
                        rowsFailed++;
                        const message = error instanceof Error ? error.message : String(error);
                        failures.push({ subscriptionId: subscription.id, message });
                        logger.error(
                            { subscriptionId: subscription.id, error: message },
                            'Creation sweep attempt could not be recorded'
                        );
                    }
                }
            }
        }
        if (stoppedOnBudget || input.signal?.aborted) {
            stoppedOnBudget = true;
            break;
        }
        if (page.length < pageSize) break;
        afterSubscriptionId = page.at(-1)?.subscription.id;
    }
    return {
        rowsExamined,
        stoppedOnBudget,
        linked,
        keysCompleted,
        duplicatesCancelled,
        alreadyCancelled,
        recreated,
        skippedTooFresh,
        skippedNotDue,
        skippedNoEmail,
        skippedLiveElsewhere,
        skippedRaced,
        skippedRejected,
        rowsFailed,
        failures,
        startedAt,
        finishedAt: ports.clock.now()
    };
}

/**
 * Whether a recreation failed the way S1 records as `REJECTED_BY_PROVIDER` (HOS-2726): a 4xx
 * from `authorize`. The sweep never sends a payment token, so this is exactly the error whose
 * key `authorizePendingSubscription` completed as rejected.
 */
function isCreationRejection(error: unknown): boolean {
    return (
        error instanceof PaymentProviderError &&
        error.capability === 'authorize' &&
        error.code === 'REJECTED' &&
        error.transient?.kind !== 'RATE_LIMITED'
    );
}

async function readById(
    authorizationId: string,
    ports: { provider: PaymentProvider; clock: Clock }
) {
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readAuthorization({ authorizationId });
    return assertFreshForAct({ read, act }).snapshot;
}

async function cancelDuplicate(
    authorizationId: string,
    subscriptionId: string,
    ports: { provider: PaymentProvider; clock: Clock }
): Promise<'CANCELLED' | 'ALREADY_CANCELLED' | 'MISMATCH'> {
    const snapshot = await readById(authorizationId, ports);
    if (snapshot.reference !== subscriptionId) {
        logger.warn(
            { authorizationId, subscriptionId },
            'Search result reference changed before cancellation'
        );
        return 'MISMATCH';
    }
    if (snapshot.status === 'cancelled') return 'ALREADY_CANCELLED';
    await ports.provider.cancel({ authorizationId });
    return 'CANCELLED';
}

/** A creation as `readById` returns it: always through `assertFreshForAct` (GUARD:G17). */
type CreationRead = Awaited<ReturnType<typeof readById>>;

/**
 * The sanitized checkout of a creation read back by id, or `null` when the provider reported
 * no usable link. Fails closed (HOS-1725): without a link the key stays incomplete and S1 keeps
 * answering 409, which is better than storing a checkout that does not work.
 */
function checkoutUrlOf(input: {
    readonly creation: CreationRead;
    readonly subscriptionId: string;
}): string | null {
    try {
        return sanitizeApprovalUrl({ approvalUrl: input.creation.approvalUrl ?? '' }).url;
    } catch (error) {
        if (!(error instanceof ApprovalUrlRejectedError)) throw error;
        logger.warn(
            {
                subscriptionId: input.subscriptionId,
                authorizationId: input.creation.authorizationId,
                reason: error.reason
            },
            'Recovered creation has no usable checkout link; its creation key stays incomplete'
        );
        return null;
    }
}

/**
 * Links the winner and, in the SAME transaction, completes the creation key S1's reuse reads
 * (HOS-1725), so a recovered row never commits linked with a key that still answers 409.
 */
async function linkWinner(input: {
    readonly subscriptionId: string;
    readonly providerId: string;
    readonly completion: AppliedAuthorizationResult | null;
    readonly completedAt: Date;
}): Promise<{ readonly status: 'LINKED' | 'RACED'; readonly keyCompleted: boolean }> {
    const raced = { status: 'RACED', keyCompleted: false } as const;
    return getDb().transaction(async (tx) => {
        const { subscriptionId, providerId } = input;
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            subscriptionId,
            tx
        });
        if (locked?.subscription.status !== 'PENDING_AUTHORIZATION' || locked.providerLink)
            return raced;
        try {
            await tx.transaction((sp) =>
                reconciliationInventoryModel.insertProviderLink({
                    subscriptionId,
                    provider: PROVIDER,
                    providerId,
                    tx: sp
                })
            );
        } catch (error) {
            const cause = extractPostgresErrorCause(error);
            if (cause?.code === '23505') return raced;
            throw error;
        }
        const keyCompleted = input.completion
            ? await creationSweepModel.completeNewestCreateKey({
                  subscriptionId,
                  result: input.completion,
                  completedAt: input.completedAt,
                  tx
              })
            : false;
        return { status: 'LINKED', keyCompleted };
    });
}

/**
 * Completes the creation key of a row that is ALREADY linked but whose key never completed
 * (HOS-1725): the rows linked before the sweep completed keys. Only from the linked creation,
 * only while it is still `pending` and still names the row, and only while the row is still
 * pending and linked to that same creation under the lock.
 *
 * @returns `true` when the key was completed
 */
async function healLinkedCreateKey(input: {
    readonly subscriptionId: string;
    readonly authorizationId: string;
    readonly ports: { provider: PaymentProvider; clock: Clock };
}): Promise<boolean> {
    const { subscriptionId, authorizationId, ports } = input;
    const creation = await readById(authorizationId, ports);
    if (creation.reference !== subscriptionId || creation.status !== 'pending') return false;
    const checkoutUrl = checkoutUrlOf({ creation, subscriptionId });
    if (!checkoutUrl) return false;
    return getDb().transaction(async (tx) => {
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            subscriptionId,
            tx
        });
        if (
            locked?.subscription.status !== 'PENDING_AUTHORIZATION' ||
            locked.providerLink?.providerId !== authorizationId
        )
            return false;
        return creationSweepModel.completeNewestCreateKey({
            subscriptionId,
            result: appliedAuthorizationResult({ authorizationId, checkoutUrl }),
            completedAt: ports.clock.now(),
            tx
        });
    });
}
