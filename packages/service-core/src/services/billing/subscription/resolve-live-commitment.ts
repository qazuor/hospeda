import type { Clock } from '@repo/billing-verticals-contract';
import { type LiveCommitment, listCreationResults } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { AuthorizationRefusal, PaymentProviderError } from '@repo/payments';
import { type CommitmentTakenBy, ServiceErrorCode, type SignupRejectionCause } from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import { isAgreementChildRow, verticalInAgreement } from '../agreement/agreement-errors';
import type { StartSubscriptionResult } from './start-subscription.service';

/**
 * The persisted, application-owned result of a completed `PREAPPROVAL_CREATE`.
 *
 * Parsed with zod instead of cast: the idempotency key's `result` is JSONB, so
 * it is runtime data, not a type. A missing `checkoutUrl` or an `applied: false`
 * (creation that did not apply, C3 of B3.1) is NOT a reusable commitment.
 *
 * Exported (HOS-3353) so the agreement reuse decision parses the same shape
 * instead of copying it.
 */
export const AppliedAuthorizationResultSchema = z.object({
    authorizationId: z.string().min(1),
    applied: z.literal(true),
    checkoutUrl: z.url()
});

export const NotAppliedAuthorizationResultSchema = z.object({
    authorizationId: z.string().min(1),
    applied: z.literal(false)
});

/** Whether a completed provider creation explicitly did not apply. */
export function isNotAppliedCreationResult(result: unknown): boolean {
    return NotAppliedAuthorizationResultSchema.safeParse(result).success;
}

const RejectedCreationResultSchema = z.object({
    outcome: z.literal('REJECTED_BY_PROVIDER'),
    code: z.literal('REJECTED'),
    /**
     * HOS-2728: the meaning of a MEASURED refusal answer (RP21): `PAYER_EMAIL_NOT_ACCEPTED` or
     * `PAYER_SITE_MISMATCH` where the answer says it, else `NOT_CREATED`. Either one is a definitive "nothing
     * was created". Absent on rows written before HOS-2728 and on every unmeasured refusal (a
     * 409, any other 4xx), whose outcome at the provider is not known.
     */
    refusal: z
        .enum([
            'PAYER_EMAIL_NOT_ACCEPTED',
            'PAYER_SITE_MISMATCH',
            'NOT_CREATED'
        ] as const satisfies readonly AuthorizationRefusal[])
        .optional(),
    /**
     * HOS-2728: an EARLIER creation on this same row was refused ambiguously (an unmeasured 4xx
     * such as a 409, or a 429), so something may still exist at the provider under our reference
     * even though this creation's own refusal is measured. Carried forward on every later
     * refusal, so it is never forgotten by the newest key.
     */
    ambiguousEarlier: z.literal(true).optional(),
    /**
     * HOS-2728: the payer email this creation was SENT with. A lookup input for reconciliation
     * only (the creations sweep searches it, and verifies any hit by id): a correction on a later
     * retry overwrites the row's declared email, so an unresolved creation keeps its own here.
     * Never read as the payer's identity.
     */
    payerEmail: z.string().min(1).optional()
});

/** A throttled creation (HOS-1976): refused before processing, not a rejection of the payer. */
const ThrottledCreationResultSchema = z.object({
    outcome: z.literal('THROTTLED_BY_PROVIDER'),
    code: z.literal('RATE_LIMITED'),
    /**
     * HOS-2728: the payer email this creation was SENT with. A lookup input for reconciliation
     * only (the creations sweep searches it, and verifies any hit by id): a correction on a later
     * retry overwrites the row's declared email, so an unresolved creation keeps its own here.
     * Never read as the payer's identity.
     */
    payerEmail: z.string().min(1).optional()
});

/**
 * Flag the creations sweep adds to a stored result once it looked the creation up at the
 * provider (HOS-4546); the rest of the result stays as it was.
 */
const SettledBySweepResultSchema = z.object({ settledBySweep: z.literal(true) });

const logger = createLogger('resolve-live-commitment');

/** The result persisted when the provider rejects a creation before returning an authorization. */
export type RejectedCreationResult = z.infer<typeof RejectedCreationResultSchema>;

/** The result persisted when the provider throttles (429) a creation before processing it. */
export type ThrottledCreationResult = z.infer<typeof ThrottledCreationResultSchema>;

/**
 * Builds the stored result for a throttled preapproval creation (HOS-1976). Distinct from
 * `rejectedCreationResult` so a 429 does not inflate rejection metrics or audits, yet S1
 * treats both the same way: recreate on the same row with a fresh key. Stored in the JSON
 * `result` column, so no schema change is needed.
 */
export function throttledCreationResult(
    input: { readonly payerEmail?: string } = {}
): ThrottledCreationResult {
    return {
        outcome: 'THROTTLED_BY_PROVIDER',
        code: 'RATE_LIMITED',
        ...(input.payerEmail ? { payerEmail: input.payerEmail } : {})
    };
}

/**
 * How one stored creation stands for reconciliation (HOS-2728): `unresolved` when its outcome at
 * the provider is unknown (still open, an unmeasured rejection or a throttle), with the payer
 * email it was sent with when that was stored. A measured refusal and an applied creation are
 * resolved.
 *
 * @param input.result - The key's `result` JSON (null while open)
 * @param input.completedAt - The key's completion time (null while open)
 * @returns `unresolved` and the stored lookup email, or null when none was stored
 */
export function readCreationLookup(input: {
    readonly result: unknown;
    readonly completedAt: Date | null;
}): { readonly unresolved: boolean; readonly payerEmail: string | null } {
    if (input.completedAt === null) return { unresolved: true, payerEmail: null };
    if (SettledBySweepResultSchema.safeParse(input.result).success)
        return { unresolved: false, payerEmail: null };
    const rejected = RejectedCreationResultSchema.safeParse(input.result);
    if (rejected.success)
        return {
            unresolved: rejected.data.refusal === undefined,
            payerEmail: rejected.data.payerEmail ?? null
        };
    const throttled = ThrottledCreationResultSchema.safeParse(input.result);
    if (throttled.success)
        return { unresolved: true, payerEmail: throttled.data.payerEmail ?? null };
    return { unresolved: false, payerEmail: null };
}

/**
 * Whether a stored creation result was refused by the provider before anything existed
 * there (a rejection or a throttle), so a retry may mint a new key on the same row.
 */
export function isRecreatableCreationResult(result: unknown): boolean {
    return (
        RejectedCreationResultSchema.safeParse(result).success ||
        ThrottledCreationResultSchema.safeParse(result).success
    );
}

/**
 * Whether a stored creation result is a provider REJECTION only (HOS-2726), never a throttle.
 *
 * Narrower than `isRecreatableCreationResult` on purpose: S1 recreates after either one because
 * a person is retrying, possibly with another email, while the creations sweep must not
 * resend a deterministic 4xx unattended. An unparsable or unknown result answers `false`.
 *
 * @param result - The `result` JSON of a `PREAPPROVAL_CREATE` idempotency key
 * @returns `true` only for the stored `REJECTED_BY_PROVIDER` result
 */
export function isRejectedCreationResult(result: unknown): boolean {
    return RejectedCreationResultSchema.safeParse(result).success;
}

/**
 * Builds the stored result for a rejected preapproval creation.
 *
 * @param input.refusal - The measured reason the provider gave (HOS-2728), when it gave one;
 * omitted, the result is the bare rejection every pre-HOS-2728 row carries
 * @param input.ambiguousEarlier - An earlier creation on the row was refused ambiguously
 * @param input.payerEmail - The email the creation was sent with (a reconciliation lookup input)
 * @returns The result to persist on the creation key
 */
export function rejectedCreationResult(
    input: {
        readonly refusal?: AuthorizationRefusal;
        readonly ambiguousEarlier?: boolean;
        readonly payerEmail?: string;
    } = {}
): RejectedCreationResult {
    return {
        outcome: 'REJECTED_BY_PROVIDER',
        code: 'REJECTED',
        ...(input.refusal === undefined ? {} : { refusal: input.refusal }),
        ...(input.ambiguousEarlier ? { ambiguousEarlier: true as const } : {}),
        ...(input.payerEmail ? { payerEmail: input.payerEmail } : {})
    };
}

/**
 * Why a stored creation was refused, as the person is told (HOS-2728).
 *
 * Only the measured refusals read as `PAYER_EMAIL_NOT_ACCEPTED` (RP21, RP22) or
 * `PAYER_SITE_MISMATCH` (RP23, HOS-3021). A bare rejection, an old
 * row and a throttle read as `CREATION_FAILED`, so nothing claims a cause the provider did not
 * state. Anything that is not a refusal (applied, unapplied, unparsable) answers `null`.
 *
 * @param input.result - The `result` JSON of a `PREAPPROVAL_CREATE` idempotency key
 * @returns The cause to show, or `null` when the creation was not refused
 */
export function readCreationRejectionCause(input: {
    readonly result: unknown;
}): SignupRejectionCause | null {
    const rejected = RejectedCreationResultSchema.safeParse(input.result);
    if (rejected.success)
        return rejected.data.refusal === 'PAYER_EMAIL_NOT_ACCEPTED' ||
            rejected.data.refusal === 'PAYER_SITE_MISMATCH'
            ? rejected.data.refusal
            : 'CREATION_FAILED';
    return ThrottledCreationResultSchema.safeParse(input.result).success ? 'CREATION_FAILED' : null;
}

/**
 * Whether a stored creation was refused with a MEASURED answer AND no earlier creation on the
 * row was refused ambiguously (HOS-2728): a definitive "the provider holds nothing for this row",
 * the only refusal that lets S40 abandon the row without the provider.
 *
 * @param result - The `result` JSON of a `PREAPPROVAL_CREATE` idempotency key
 * @returns `true` only for a measured rejection without `ambiguousEarlier`
 */
export function isDefinitiveCreationRefusal(result: unknown): boolean {
    const rejected = RejectedCreationResultSchema.safeParse(result);
    return (
        rejected.success &&
        rejected.data.refusal !== undefined &&
        rejected.data.ambiguousEarlier !== true
    );
}

/**
 * Whether any creation on the row OTHER than `currentKey` left an unknown outcome at the
 * provider (HOS-2728): its stored result is not a definitive measured refusal (a 409, a 429,
 * a bare rejection, or a refusal that already carried `ambiguousEarlier`). Such an outcome is
 * kept until reconciliation settles the row, so a later measured refusal cannot erase it.
 *
 * @param input.subscriptionId - The pending row
 * @param input.currentKey - The creation being recorded now, excluded from the scan
 * @returns `true` when an earlier creation's outcome at the provider is unknown
 */
export async function hasEarlierAmbiguousCreation(input: {
    readonly subscriptionId: string;
    readonly currentKey: string;
}): Promise<boolean> {
    const results = await listCreationResults({ subscriptionId: input.subscriptionId });
    return results.some(
        (entry) => entry.key !== input.currentKey && !isDefinitiveCreationRefusal(entry.result)
    );
}

/**
 * The result to store for a creation the provider refused before processing (HOS-2728): a
 * throttle, or a rejection that keeps its measured meaning and carries forward any earlier
 * ambiguous creation on the same row.
 *
 * @param input.error - The provider's refusal (a `REJECTED` or a `RATE_LIMITED`)
 * @param input.pending - The row and the open creation key being completed
 * @returns The JSON to store as the key's `result`
 */
export async function storedCreationRefusal(input: {
    readonly error: PaymentProviderError;
    readonly pending: {
        readonly subscription: { readonly id: string };
        readonly idempotencyKey: string;
    };
    /** The email the creation was sent with, kept for the creations sweep's lookup. */
    readonly payerEmail?: string;
}): Promise<RejectedCreationResult | ThrottledCreationResult> {
    const { error, pending, payerEmail } = input;
    if (error.transient?.kind === 'RATE_LIMITED') return throttledCreationResult({ payerEmail });
    const ambiguousEarlier =
        error.authorizationRefusal !== undefined &&
        (await hasEarlierAmbiguousCreation({
            subscriptionId: pending.subscription.id,
            currentKey: pending.idempotencyKey
        }));
    return rejectedCreationResult({
        refusal: error.authorizationRefusal,
        ambiguousEarlier,
        payerEmail
    });
}

/** The stored result of an applied creation, the one shape S1's reuse accepts. */
export type AppliedAuthorizationResult = z.infer<typeof AppliedAuthorizationResultSchema>;

/**
 * Builds the result every writer of an applied `PREAPPROVAL_CREATE` stores: S1's own success
 * path and the creations sweep's recovery (HOS-1725). One builder next to the schema that reads
 * it back, so the writers cannot drift from what the reuse decision accepts.
 *
 * @param input.authorizationId - The provider authorization the key created
 * @param input.checkoutUrl - The SANITIZED approval link
 * @returns The result to persist on the key
 */
export function appliedAuthorizationResult(input: {
    readonly authorizationId: string;
    readonly checkoutUrl: string;
}): AppliedAuthorizationResult {
    return {
        authorizationId: input.authorizationId,
        applied: true,
        checkoutUrl: input.checkoutUrl
    };
}

/** Reads a resumable checkout URL from a live commitment's completed creation key. */
export function readResumableCheckoutUrl(input: {
    readonly commitment: LiveCommitment;
}): string | null {
    const key = input.commitment.idempotencyKey;
    if (!key || key.completedAt === null || !input.commitment.providerLink) return null;
    const parsed = AppliedAuthorizationResultSchema.safeParse(key.result);
    return parsed.success ? parsed.data.checkoutUrl : null;
}

/** Why S40 cannot cancel a pending attempt, as the 409 `reason` it answers. */
export type PendingAttemptCancellationRefusal = 'COMMITMENT_TAKEN' | 'PREVIOUS_ATTEMPT_IN_PROGRESS';

/**
 * The preconditions S40 (`cancelPendingAttempt`) checks on the row itself, before it reads the
 * provider: a `PENDING_AUTHORIZATION` PRINCIPAL or agreement payer (HOS-3556; otherwise
 * `COMMITMENT_TAKEN`) that has a provider link and a COMPLETED creation key (otherwise `PREVIOUS_ATTEMPT_IN_PROGRESS`).
 *
 * HOS-2728: a row with no provider link is cancellable only when its newest creation was refused
 * with a MEASURED answer (RP21, `refusal` stored): that answer is a definitive "nothing was
 * created", so there is nothing to read or cancel at the provider (`providerLink: null`). Any
 * other refusal (an unmeasured 4xx such as a 409, or a 429) is ambiguous: something may exist at
 * the provider under our reference, so S40 refuses with `PREVIOUS_ATTEMPT_IN_PROGRESS` and the
 * person retries (S1 recreates on the same row) instead.
 *
 * One predicate for S40 and for the own-subscriptions read (HOS-2714), so the page never offers
 * a cancellation S40 would refuse on these grounds. It cannot see the one refusal that needs the
 * provider (an authorization that is no longer `pending`/`cancelled`, e.g. a payment already
 * being processed); that stays a 409 the client must handle.
 *
 * @param input.commitment - The row with its newest creation key and provider link.
 * @returns The provider link when cancellable, else the refusal S40 answers.
 */
export function resolvePendingAttemptCancellability(input: { readonly commitment: LiveCommitment }):
    | {
          readonly cancellable: true;
          /** `null` only for a refused creation, which left nothing at the provider. */
          readonly providerLink: NonNullable<LiveCommitment['providerLink']> | null;
      }
    | { readonly cancellable: false; readonly refusal: PendingAttemptCancellationRefusal } {
    const { subscription, providerLink, idempotencyKey } = input.commitment;
    if (
        subscription.status !== 'PENDING_AUTHORIZATION' ||
        (subscription.class !== 'PRINCIPAL' && subscription.class !== 'ACUERDO')
    )
        return { cancellable: false, refusal: 'COMMITMENT_TAKEN' };
    if (!idempotencyKey || idempotencyKey.completedAt === null)
        return { cancellable: false, refusal: 'PREVIOUS_ATTEMPT_IN_PROGRESS' };
    if (!providerLink)
        return isDefinitiveCreationRefusal(idempotencyKey.result)
            ? { cancellable: true, providerLink: null }
            : { cancellable: false, refusal: 'PREVIOUS_ATTEMPT_IN_PROGRESS' };
    return { cancellable: true, providerLink };
}

/** The today's 409 for an occupied commitment slot (H11). */
export function commitmentTaken(commitment?: LiveCommitment): ServiceError {
    const takenBy: CommitmentTakenBy | undefined = commitment
        ? commitment.subscription.succeedsId === null
            ? 'LIVE_PRINCIPAL'
            : 'SUCCESSOR_PENDING'
        : undefined;
    return new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'A subscription commitment already exists',
        takenBy === undefined ? undefined : { takenBy },
        'COMMITMENT_TAKEN'
    );
}

/** The same-option creation key is still unfinished, so the caller may retry later. */
export function previousAttemptInProgress(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'The previous signup attempt is still being prepared; try again in a few minutes',
        undefined,
        'PREVIOUS_ATTEMPT_IN_PROGRESS'
    );
}

/**
 * The S1 decision for a live commitment: reuse an authorization, replace an
 * attempt, or recreate after a rejected creation. The authorization window
 * must remain open for every decision that calls the provider.
 *
 * - the row is `PENDING_AUTHORIZATION` (H6, H8);
 * - it is anchored to the very same `billingOptionId` the person asked for
 *   (another cycle or plan is another amount — §3.3.1, H3);
 * - the clock is before the instant stored when its authorization window opened;
 * - for an applied creation, the declared payer email is absent or matches the
 *   requested email after trimming and lowercasing.
 *
 * When it does, the stored `{ subscriptionId, authorizationId, checkoutUrl }`
 * is returned WITHOUT calling the provider and WITHOUT writing anything. A
 * changed payer email or completed unapplied creation asks S1 to replace the
 * row; an unlinked rejected creation asks S1 to mint a new key on that row.
 */
export function resolveLiveCommitmentReuse(input: {
    readonly commitment: LiveCommitment;
    readonly billingOptionId: string;
    readonly clock: Clock;
}): Promise<StartSubscriptionResult>;
export function resolveLiveCommitmentReuse(input: {
    readonly commitment: LiveCommitment;
    readonly billingOptionId: string;
    readonly clock: Clock;
    readonly payerEmail?: string;
}): Promise<
    | { readonly kind: 'REUSE'; readonly result: StartSubscriptionResult }
    | { readonly kind: 'REPLACE'; readonly cause: 'PAYER_EMAIL_CHANGED' | 'CREATION_NOT_APPLIED' }
    | { readonly kind: 'RECREATE'; readonly rejectedKey: string }
>;
export async function resolveLiveCommitmentReuse(input: {
    readonly commitment: LiveCommitment;
    readonly billingOptionId: string;
    readonly clock: Clock;
    readonly payerEmail?: string;
}): Promise<
    | StartSubscriptionResult
    | { readonly kind: 'REUSE'; readonly result: StartSubscriptionResult }
    | { readonly kind: 'REPLACE'; readonly cause: 'PAYER_EMAIL_CHANGED' | 'CREATION_NOT_APPLIED' }
    | { readonly kind: 'RECREATE'; readonly rejectedKey: string }
> {
    const { subscription } = input.commitment;
    // AC-7.6: the loser of a race against an agreement reads its child here, whatever its status.
    if (isAgreementChildRow(subscription)) throw verticalInAgreement();
    if (subscription.status !== 'PENDING_AUTHORIZATION') throw commitmentTaken(input.commitment);
    if (subscription.billingOptionId !== input.billingOptionId)
        throw commitmentTaken(input.commitment);
    // A live manual commitment occupies the slot; it is not a card creation in progress.
    if (subscription.paymentMethod === 'MANUAL') throw commitmentTaken(input.commitment);
    const key = input.commitment.idempotencyKey;
    if (!key || key.completedAt === null) throw previousAttemptInProgress();
    const windowEndsAt = subscription.authorizationWindowEndsAt;
    if (!windowEndsAt) throw commitmentTaken(input.commitment);
    if (input.clock.now().getTime() >= windowEndsAt.getTime())
        throw commitmentTaken(input.commitment);
    const parsed = AppliedAuthorizationResultSchema.safeParse(key.result);
    if (parsed.success) {
        const declared = subscription.declaredPayerEmail?.trim().toLowerCase();
        const requested = input.payerEmail?.trim().toLowerCase();
        if (declared && requested && declared !== requested)
            return { kind: 'REPLACE', cause: 'PAYER_EMAIL_CHANGED' };
        const result = {
            kind: 'REUSE' as const,
            result: {
                subscriptionId: subscription.id,
                authorizationId: parsed.data.authorizationId,
                checkoutUrl: parsed.data.checkoutUrl
            }
        };
        return Object.hasOwn(input, 'payerEmail') ? result : result.result;
    }
    const notApplied = NotAppliedAuthorizationResultSchema.safeParse(key.result);
    if (notApplied.success && input.commitment.providerLink)
        return { kind: 'REPLACE', cause: 'CREATION_NOT_APPLIED' };
    if (isRecreatableCreationResult(key.result)) {
        if (input.commitment.providerLink) {
            logger.error(
                { subscriptionId: subscription.id, idempotencyKey: key.key },
                'Rejected creation unexpectedly has a provider link'
            );
            throw commitmentTaken(input.commitment);
        }
        return { kind: 'RECREATE', rejectedKey: key.key };
    }
    throw commitmentTaken(input.commitment);
}
