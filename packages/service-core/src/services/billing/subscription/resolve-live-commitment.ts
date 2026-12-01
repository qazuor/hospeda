import type { Clock } from '@repo/billing-verticals-contract';
import type { LiveCommitment } from '@repo/db';
import { createLogger } from '@repo/logger';
import { type CommitmentTakenBy, ServiceErrorCode } from '@repo/schemas';
import { z } from 'zod';
import { ServiceError } from '../../../types';
import type { StartSubscriptionResult } from './start-subscription.service';

/**
 * The persisted, application-owned result of a completed `PREAPPROVAL_CREATE`.
 *
 * Parsed with zod instead of cast: the idempotency key's `result` is JSONB, so
 * it is runtime data, not a type. A missing `checkoutUrl` or an `applied: false`
 * (creation that did not apply, C3 of B3.1) is NOT a reusable commitment.
 */
const AppliedAuthorizationResultSchema = z.object({
    authorizationId: z.string().min(1),
    applied: z.literal(true),
    checkoutUrl: z.url()
});

const NotAppliedAuthorizationResultSchema = z.object({
    authorizationId: z.string().min(1),
    applied: z.literal(false)
});

/** Whether a completed provider creation explicitly did not apply. */
export function isNotAppliedCreationResult(result: unknown): boolean {
    return NotAppliedAuthorizationResultSchema.safeParse(result).success;
}

const RejectedCreationResultSchema = z.object({
    outcome: z.literal('REJECTED_BY_PROVIDER'),
    code: z.literal('REJECTED')
});

/** A throttled creation (HOS-1976): refused before processing, not a rejection of the payer. */
const ThrottledCreationResultSchema = z.object({
    outcome: z.literal('THROTTLED_BY_PROVIDER'),
    code: z.literal('RATE_LIMITED')
});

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
export function throttledCreationResult(): ThrottledCreationResult {
    return { outcome: 'THROTTLED_BY_PROVIDER', code: 'RATE_LIMITED' };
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

/** Builds the stored result for a rejected preapproval creation. */
export function rejectedCreationResult(): RejectedCreationResult {
    return { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' };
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
 * provider: a `PENDING_AUTHORIZATION` PRINCIPAL row (otherwise `COMMITMENT_TAKEN`) that has a
 * provider link and a COMPLETED creation key (otherwise `PREVIOUS_ATTEMPT_IN_PROGRESS`).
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
          readonly providerLink: NonNullable<LiveCommitment['providerLink']>;
      }
    | { readonly cancellable: false; readonly refusal: PendingAttemptCancellationRefusal } {
    const { subscription, providerLink, idempotencyKey } = input.commitment;
    if (subscription.status !== 'PENDING_AUTHORIZATION' || subscription.class !== 'PRINCIPAL')
        return { cancellable: false, refusal: 'COMMITMENT_TAKEN' };
    if (!providerLink || !idempotencyKey || idempotencyKey.completedAt === null)
        return { cancellable: false, refusal: 'PREVIOUS_ATTEMPT_IN_PROGRESS' };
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
