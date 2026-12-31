import { randomUUID } from 'node:crypto';
import {
    agreementModel,
    agreements,
    and,
    billingDeadlineVersions,
    type DrizzleClient,
    desc,
    eq,
    getDb,
    idempotencyKeys,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    reconciliationInventoryModel,
    type SelectSubscription,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import { recordProviderCancellationDecided } from '../reconciliation/provider-cancellation-decision';
import { newPaidSignupsFrozen } from '../subscription/paid-signups-freeze';
import {
    commitmentTaken,
    previousAttemptInProgress
} from '../subscription/resolve-live-commitment';
import { abandonPendingAgreementPayer } from './abandon-pending-agreement-payer';
import { agreementNotCard, agreementNotFound, agreementNotLive } from './agreement-errors';
import { consumeAgreementLink } from './agreement-link-resolution';
import {
    agreementOfferExpired,
    isAgreementDeadlinePassed,
    isAgreementOfferExpired
} from './agreement-response-window';
import { type AgreementLinkAccess, readLiveAgreementLink } from './authorize-agreement-link';
import { checkAgreementAuthorizable } from './evaluate-agreement-authorize';
import { lockCustomerRow } from './lock-customer-row';
import type { AgreementAttemptToReplace } from './read-agreement-attempt-to-replace';
import { isCheckoutPending, resolveAgreementPayerReuse } from './resolve-agreement-payer-reuse';

/** Provider-free claim; confirmations come from the unlocked pre-pass. */
export interface ClaimAgreementAuthorizationInput {
    readonly agreementId: string;
    readonly versionId: string;
    /** The customer: the signed-in one, or the agreement's on a link, which has no actor. */
    readonly actorUserId: string;
    /** Set on the LINK path: the link is re-checked under the locks and consumed at the end. */
    readonly link?: AgreementLinkAccess;
    readonly payerEmail?: string;
    readonly confirmedDeclinedIds: readonly string[];
    readonly attemptToReplace?: AgreementAttemptToReplace | null;
    readonly now: Date;
    /** Join a transaction, so link validation and consumption share the boundary. */
    readonly tx?: DrizzleClient;
}

/** Only CREATED and RECREATED need a provider call after commit. */
export interface AgreementAuthorizationClaim {
    readonly payer: SelectSubscription;
    readonly idempotencyKey: string;
    readonly decision: 'CREATED' | 'REUSED' | 'RECREATED';
    readonly replacedAttempt?: AgreementAttemptToReplace;
}

function refusal(reason: string, details?: object, validation = false): ServiceError {
    return new ServiceError(
        validation ? ServiceErrorCode.VALIDATION_ERROR : ServiceErrorCode.ALREADY_EXISTS,
        reason,
        details,
        reason
    );
}

/**
 * A raw query error carries its bound parameters, the declared payer email among them, so it is
 * replaced before any logger or caller sees it: only the SQLSTATE travels on.
 */
function claimWriteFailed(sqlstate: string): ServiceError {
    return new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        `Agreement claim query failed (sqlstate: ${sqlstate})`,
        undefined,
        'AGREEMENT_CLAIM_WRITE_FAILED'
    );
}

/**
 * Translate only known unique-index races AFTER the owning transaction rolled back, and strip
 * any other database error of its parameters. Every other error passes through.
 */
export function mapAgreementAuthorizationWriteError(error: unknown): never {
    const cause = extractPostgresErrorCause(error);
    if (cause?.code === '23505') {
        if (cause.constraint === 'uq_subscription_commitment_origin')
            throw refusal('AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION');
        if (cause.constraint === 'uq_subscription_live_payer_per_version')
            throw previousAttemptInProgress();
    }
    if (cause || (error instanceof Error && 'params' in error))
        throw claimWriteFailed(cause?.code ?? 'unknown');
    throw error;
}

async function claim(
    input: ClaimAgreementAuthorizationInput,
    tx: DrizzleClient,
    afterStepOneLocks: () => Promise<string | null>
): Promise<AgreementAuthorizationClaim> {
    const [owner] = await tx
        .select({ userId: agreements.customerUserId })
        .from(agreements)
        .where(eq(agreements.id, input.agreementId));
    // Ownership precedes every lifecycle refusal, including after waiting for locks.
    if (!owner || owner.userId !== input.actorUserId) throw agreementNotFound();
    await lockCustomerRow({ tx, userId: owner.userId });
    const agreement = await agreementModel.lockAgreement({ tx, agreementId: input.agreementId });
    if (!agreement || agreement.customerUserId !== input.actorUserId) throw agreementNotFound();
    const versions = await agreementModel.lockVersions({ tx, agreementId: agreement.id });
    // Before any check of step 1, so a link that died meanwhile answers its own 404/410.
    const expectedPayerId = await afterStepOneLocks();
    if (input.attemptToReplace) {
        const [readPayer] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, input.attemptToReplace.payerId))
            .for('update');
        if (readPayer?.status !== input.attemptToReplace.status) throw previousAttemptInProgress();
    }
    if (agreement.status !== 'OFFERED') throw agreementNotLive();
    const version = versions.find(({ id }) => id === input.versionId);
    if (version?.status !== 'OFFERED' || version.changeKind !== 'INITIAL')
        throw refusal('AGREEMENT_VERSION_NOT_OFFERED', {
            offeredVersionId: versions.find(({ status }) => status === 'OFFERED')?.id ?? null
        });
    if (version.paymentMethod !== 'CARD') throw agreementNotCard();
    // The hourly job may be late: an expired offer is not authorizable in the meantime.
    if (await isAgreementOfferExpired({ tx, versionId: version.id, now: input.now }))
        throw agreementOfferExpired();
    const verdict = await checkAgreementAuthorizable({
        tx,
        agreementId: agreement.id,
        versionId: version.id
    });
    if (!verdict.allowed) {
        const { allowed: _, reason, ...details } = verdict;
        if (reason === 'NEW_PAID_SIGNUPS_FROZEN') throw newPaidSignupsFrozen();
        throw refusal(
            reason,
            details,
            reason === 'AGREEMENT_AMOUNT_OUT_OF_RANGE' ||
                reason === 'AGREEMENT_TOURIST_VIP_REDUNDANT'
        );
    }
    const terms = await agreementModel.findVersionWithLines({ tx, versionId: version.id });
    if (!terms) throw agreementNotFound();
    const declined = await subscriptionModel.findDeclinedWithProviderLinks({
        tx,
        userId: owner.userId,
        verticals: terms.lines.map(({ vertical }) => vertical)
    });
    if (declined.some(({ subscription }) => !input.confirmedDeclinedIds.includes(subscription.id)))
        throw refusal('PREVIOUS_ATTEMPT_CLOSING');
    const [existing] = await tx
        .select()
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, version.id),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .for('update');
    // S40 and the window expiry take no agreement lock: the payer the link pointed at may be
    // gone by now, and creating another would outlive a link that is already dead.
    if (expectedPayerId && existing?.id !== expectedPayerId) throw previousAttemptInProgress();
    if (
        input.attemptToReplace &&
        (existing?.id !== input.attemptToReplace.payerId ||
            existing.status !== input.attemptToReplace.status)
    )
        throw previousAttemptInProgress();
    let replacedAttempt: AgreementAttemptToReplace | undefined;
    if (existing) {
        if (existing.status !== 'PENDING_AUTHORIZATION') throw commitmentTaken();
        const locked = await reconciliationInventoryModel.lockSubscriptionForLink({
            tx,
            subscriptionId: existing.id
        });
        if (!locked) throw previousAttemptInProgress();
        const [key] = await tx
            .select()
            .from(idempotencyKeys)
            .where(
                and(
                    eq(idempotencyKeys.subjectId, existing.id),
                    eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
                )
            )
            .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key))
            .limit(1);
        if (
            input.attemptToReplace &&
            (locked.providerLink?.providerId !== input.attemptToReplace.providerId ||
                key?.key !== input.attemptToReplace.newestKey)
        )
            throw previousAttemptInProgress();
        if (
            !input.payerEmail &&
            !isCheckoutPending({ payer: existing, key: key ?? null, now: input.now })
        )
            throw previousAttemptInProgress();
        const decision = resolveAgreementPayerReuse({
            payer: existing,
            newestCreateKey: key ?? null,
            providerLink: locked.providerLink,
            payerEmail: input.payerEmail,
            now: input.now
        });
        if (!key) throw previousAttemptInProgress();
        if (decision.kind === 'REPLACE') {
            // Past the deadline only the existing attempt goes on, inside its own window: a new
            // payer would open a new one and the offer would never expire.
            if (await isAgreementDeadlinePassed({ tx, versionId: version.id, now: input.now }))
                throw agreementOfferExpired();
            if (!input.attemptToReplace) throw previousAttemptInProgress();
            await abandonPendingAgreementPayer({
                tx,
                payer: existing,
                onMismatch: 'MARK',
                now: input.now
            });
            await recordProviderCancellationDecided({
                tx,
                subscriptionId: existing.id,
                transition: 'S39',
                decidedAt: input.now,
                actor: { type: 'owner', id: owner.userId },
                correlationId: randomUUID(),
                changes: [{ field: 'status', old: 'PENDING_AUTHORIZATION', new: 'ABANDONED' }]
            });
            replacedAttempt = input.attemptToReplace;
        } else {
            if (decision.kind === 'REUSE')
                return { payer: existing, idempotencyKey: key.key, decision: 'REUSED' };
            const minted = await subscriptionModel.mintKeyAfterRejectedCreation({
                tx,
                subscriptionId: existing.id,
                rejectedKey: key.key,
                declaredPayerEmail: input.payerEmail,
                createdAt: input.now
            });
            if (!minted) throw previousAttemptInProgress();
            return {
                payer: {
                    ...existing,
                    declaredPayerEmail: input.payerEmail ?? existing.declaredPayerEmail
                },
                idempotencyKey: minted.key,
                decision: 'RECREATED'
            };
        }
    }
    if (!input.payerEmail) throw previousAttemptInProgress();
    const [deadlines] = await tx
        .select()
        .from(billingDeadlineVersions)
        .orderBy(desc(billingDeadlineVersions.version))
        .limit(1);
    if (!deadlines)
        throw new ServiceError(ServiceErrorCode.CONFIGURATION_ERROR, 'Billing deadlines missing');
    const [payer] = await tx
        .insert(subscriptions)
        .values({
            userId: owner.userId,
            class: 'ACUERDO',
            paymentMethod: 'CARD',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: version.id,
            declaredPayerEmail: input.payerEmail,
            authorizationWindowDeadlineVersion: deadlines.version,
            authorizationWindowEndsAt: new Date(
                input.now.getTime() + deadlines.values['10'].cardHours * 3_600_000
            )
        })
        .returning();
    if (!payer) throw new Error('Agreement payer insert returned no row');
    for (const line of terms.lines)
        await tx.insert(subscriptions).values({
            userId: owner.userId,
            class: 'PRINCIPAL',
            paymentMethod: 'AGREEMENT',
            status: 'PENDING_AUTHORIZATION',
            payerSubscriptionId: payer.id,
            vertical: line.vertical,
            planVersionId: line.planVersionId
        });
    const idempotencyKey = randomUUID();
    await tx.insert(idempotencyKeys).values({
        key: idempotencyKey,
        subjectId: payer.id,
        operation: 'PREAPPROVAL_CREATE',
        createdAt: input.now
    });
    return {
        payer,
        idempotencyKey,
        decision: 'CREATED',
        ...(replacedAttempt ? { replacedAttempt } : {})
    };
}

/**
 * Runs the claim and, for a link, records on it the payer the act ends at, in the same
 * transaction. The link row is the last lock of the order. A refusal throws and consumes nothing.
 */
async function claimAndConsume(
    input: ClaimAgreementAuthorizationInput,
    tx: DrizzleClient
): Promise<AgreementAuthorizationClaim> {
    const { link } = input;
    let linkId: string | undefined;
    const result = await claim(input, tx, async () => {
        if (!link) return null;
        const target = await readLiveAgreementLink({ tx, link });
        linkId = target.linkId;
        return target.livePayerId;
    });
    if (linkId)
        await consumeAgreementLink({
            tx,
            linkId,
            payerSubscriptionId: result.payer.id,
            now: input.now
        });
    return result;
}

/**
 * Claim atomically without a provider call. With `tx`, the caller owns commit and rollback and
 * MUST map unique errors with mapAgreementAuthorizationWriteError OUTSIDE that boundary.
 * With `link`, the link is validated and consumed in that same transaction.
 */
export async function claimAgreementAuthorization(
    input: ClaimAgreementAuthorizationInput
): Promise<AgreementAuthorizationClaim> {
    if (input.tx) return claimAndConsume(input, input.tx);
    try {
        return await getDb().transaction((tx) => claimAndConsume(input, tx));
    } catch (error) {
        return mapAgreementAuthorizationWriteError(error);
    }
}
