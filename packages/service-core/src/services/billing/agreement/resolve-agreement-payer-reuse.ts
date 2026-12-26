/**
 * The agreement payer reuse decision (HOS-3353, AC-3.3, AC-3.17, AC-3.18).
 *
 * Keyed by the payer id (not by user + vertical, as S1 is): a second press on a
 * pending agreement payer decides, without writing or calling the provider, whether
 * the stored checkout is reused, the attempt is replaced, or a rejected creation is
 * re-minted. The order matches S1 (`resolve-live-commitment.ts`).
 */

import type { SelectIdempotencyKey, SelectProviderLink, SelectSubscription } from '@repo/db';
import {
    AppliedAuthorizationResultSchema,
    commitmentTaken,
    isRecreatableCreationResult,
    NotAppliedAuthorizationResultSchema,
    previousAttemptInProgress
} from '../subscription/resolve-live-commitment';

/** The payer columns the decision reads. */
export type AgreementPayerRow = Pick<
    SelectSubscription,
    'id' | 'status' | 'paymentMethod' | 'declaredPayerEmail' | 'authorizationWindowEndsAt'
>;

/** The newest `PREAPPROVAL_CREATE` key of the payer, with its result. */
export type AgreementCreateKey = Pick<SelectIdempotencyKey, 'key' | 'completedAt' | 'result'>;

/** A provider mandate, needed to distinguish a not-applied creation from a rejection. */
export type AgreementProviderLink = Pick<SelectProviderLink, 'providerId'>;

/** The decision: reuse the stored checkout, replace the attempt, or re-mint after a refusal. */
export type AgreementPayerReuseDecision =
    | { readonly kind: 'REUSE'; readonly checkoutUrl: string }
    | { readonly kind: 'REPLACE'; readonly cause: 'PAYER_EMAIL_CHANGED' | 'CREATION_NOT_APPLIED' }
    | { readonly kind: 'RECREATE' };

/**
 * Decides what a second press does with a live agreement payer, in S1's order and
 * stopping at the first hit:
 *
 * 1. an unfinished creation key refuses with `PREVIOUS_ATTEMPT_IN_PROGRESS`;
 * 2. an expired authorization window refuses with `COMMITMENT_TAKEN` (S3 owns it and
 *    reads the provider first, so the press must not abandon inline);
 * 3. an applied creation reuses the stored checkout when the email is absent or equal
 *    (trimmed, lowercased), and replaces (`PAYER_EMAIL_CHANGED`) when it differs;
 * 4. a not-applied creation with a provider link replaces (`CREATION_NOT_APPLIED`);
 * 5. a rejected or throttled creation re-mints on the same payer (`RECREATE`).
 *
 * @throws ServiceError `PREVIOUS_ATTEMPT_IN_PROGRESS` or `COMMITMENT_TAKEN`.
 */
export function resolveAgreementPayerReuse(input: {
    readonly payer: AgreementPayerRow;
    readonly newestCreateKey: AgreementCreateKey | null;
    readonly providerLink: AgreementProviderLink | null;
    readonly payerEmail?: string;
    readonly now: Date;
}): AgreementPayerReuseDecision {
    const { payer, newestCreateKey, providerLink, payerEmail, now } = input;
    const key = newestCreateKey;
    if (!key || key.completedAt === null) throw previousAttemptInProgress();
    const windowEndsAt = payer.authorizationWindowEndsAt;
    if (!windowEndsAt) throw commitmentTaken();
    if (now.getTime() >= windowEndsAt.getTime()) throw commitmentTaken();
    const applied = AppliedAuthorizationResultSchema.safeParse(key.result);
    if (applied.success) {
        const declared = payer.declaredPayerEmail?.trim().toLowerCase();
        const requested = payerEmail?.trim().toLowerCase();
        if (declared && requested && declared !== requested) {
            return { kind: 'REPLACE', cause: 'PAYER_EMAIL_CHANGED' };
        }
        return { kind: 'REUSE', checkoutUrl: applied.data.checkoutUrl };
    }
    const notApplied = NotAppliedAuthorizationResultSchema.safeParse(key.result);
    if (notApplied.success && providerLink) {
        return { kind: 'REPLACE', cause: 'CREATION_NOT_APPLIED' };
    }
    if (isRecreatableCreationResult(key.result)) {
        return { kind: 'RECREATE' };
    }
    throw commitmentTaken();
}

/**
 * Whether the payer email may NOT be omitted (AC-3.18): it can be omitted only with an
 * applied creation and an open window ("Continue to MercadoPago"). In any other state the
 * caller answers 422 `VALIDATION_ERROR` with reason `PAYER_EMAIL_REQUIRED`.
 */
export function requiresPayerEmail(input: {
    readonly payer: AgreementPayerRow;
    readonly key: AgreementCreateKey | null;
    readonly now: Date;
}): boolean {
    const applied =
        input.key !== null &&
        input.key.completedAt !== null &&
        AppliedAuthorizationResultSchema.safeParse(input.key.result).success;
    const windowOpen =
        input.payer.authorizationWindowEndsAt !== null &&
        input.now.getTime() < input.payer.authorizationWindowEndsAt.getTime();
    return !(applied && windowOpen);
}

/** Whether the payer's checkout can still be continued (CARD, pending, applied, window open). */
export function isCheckoutPending(input: {
    readonly payer: AgreementPayerRow;
    readonly key: AgreementCreateKey | null;
    readonly now: Date;
}): boolean {
    return (
        input.payer.status === 'PENDING_AUTHORIZATION' &&
        input.payer.paymentMethod === 'CARD' &&
        input.key !== null &&
        input.key.completedAt !== null &&
        AppliedAuthorizationResultSchema.safeParse(input.key.result).success &&
        input.payer.authorizationWindowEndsAt !== null &&
        input.now.getTime() < input.payer.authorizationWindowEndsAt.getTime()
    );
}

/**
 * Masks a declared payer email for protected responses (AC-4.5, AC-3.18): the first
 * character of the local part and of the domain survive, everything else is `***`
 * (for example `j***@g***.com`).
 */
export function maskPayerEmail(value: string): string {
    const at = value.lastIndexOf('@');
    if (at <= 0) return '***';
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    const dot = domain.indexOf('.');
    const maskedDomain = dot <= 0 ? '***' : `${domain.slice(0, 1)}***${domain.slice(dot)}`;
    return `${local.slice(0, 1)}***@${maskedDomain}`;
}
