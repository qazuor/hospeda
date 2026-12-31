import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import type { AgreementBlockingRow } from './find-agreement-blockers.ts';

/** Closed refusal vocabulary for agreement-managed commercial acts. */
export type AgreementRefusalReason =
    | 'AGREEMENT_NOT_ACTIVE'
    | 'AGREEMENT_END_MODE_NOT_AVAILABLE'
    | 'AGREEMENT_CHILD_ACT_ON_PAYER'
    | 'AGREEMENT_PAUSE_NOT_AVAILABLE'
    | 'AGREEMENT_COURTESY_NOT_AVAILABLE'
    | 'AGREEMENT_MANAGED'
    | 'AGREEMENT_ADDONS_NOT_AVAILABLE'
    | 'AGREEMENT_NOT_CARD'
    | 'AGREEMENT_PAYER_AUTHORIZING'
    | 'AGREEMENT_NOT_LIVE'
    | 'AGREEMENT_VERSION_NOT_OFFERED'
    | 'AGREEMENT_ALREADY_OFFERED'
    | 'AGREEMENT_ALREADY_LIVE'
    | 'AGREEMENT_CUSTOMER_EXISTS'
    | 'AGREEMENT_PREVIOUS_NOT_ENDED'
    | 'VERTICAL_IN_AGREEMENT'
    | 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT'
    | 'AGREEMENT_TOURIST_VIP_REDUNDANT'
    | 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
    | 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
    | 'AGREEMENT_NO_PAYER'
    | 'AGREEMENT_PAYER_STATE_UNSUPPORTED'
    | 'AGREEMENT_PAYER_NOT_ACTIVE'
    | 'AGREEMENT_VERSION_CHANGE_IN_PROGRESS'
    | 'AGREEMENT_VERSION_NOT_APPLYING'
    | 'AGREEMENT_VERSION_ALREADY_APPLIED'
    | 'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED'
    | 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT';

function conflict(
    reason: AgreementRefusalReason,
    details?:
        | { readonly payerSubscriptionId: string }
        | { readonly existingAgreementId: string }
        | { readonly userId: string }
        | { readonly previousAgreementId: string }
        | { readonly offeredVersionId: string | null }
        | { readonly providerAmountMinor: number }
        | { readonly blocking: readonly AgreementBlockingRow[] }
        | { readonly allowedModes: readonly string[] }
): ServiceError {
    return new ServiceError(ServiceErrorCode.ALREADY_EXISTS, reason, details, reason);
}

/** Redirect an act to the aggregate payer, after ownership has been checked. */
export function agreementChildActOnPayer(input: {
    readonly payerSubscriptionId: string;
}): ServiceError {
    return conflict('AGREEMENT_CHILD_ACT_ON_PAYER', input);
}
/** Agreements do not support pause (D15). */
export const agreementPauseNotAvailable = (): ServiceError =>
    conflict('AGREEMENT_PAUSE_NOT_AVAILABLE');
/** Agreements do not support temporary courtesy (D19). */
export const agreementCourtesyNotAvailable = (): ServiceError =>
    conflict('AGREEMENT_COURTESY_NOT_AVAILABLE');
/** Plans and promotions are managed by immutable agreement versions. */
export const agreementManaged = (): ServiceError => conflict('AGREEMENT_MANAGED');
/** Agreement coverage cannot be extended by add-ons (D20). */
export const agreementAddonsNotAvailable = (): ServiceError =>
    conflict('AGREEMENT_ADDONS_NOT_AVAILABLE');
/** Provider authorization is unavailable for a manual agreement. */
export const agreementNotCard = (): ServiceError => conflict('AGREEMENT_NOT_CARD');
/** The payer moved, or is about to: staff reloads and decides again (AC-8.6). */
export const agreementPayerAuthorizing = (): ServiceError =>
    conflict('AGREEMENT_PAYER_AUTHORIZING');
/** The agreement is no longer an open offer. */
export const agreementNotLive = (): ServiceError => conflict('AGREEMENT_NOT_LIVE');
/** The mode is not in the matrix row of this agreement (AC-8.8). */
export const agreementEndModeNotAvailable = (allowedModes: readonly string[]): ServiceError =>
    conflict('AGREEMENT_END_MODE_NOT_AVAILABLE', { allowedModes: [...allowedModes] });
/** The agreement never activated: there is no welcome to acknowledge. */
export const agreementNotActive = (): ServiceError => conflict('AGREEMENT_NOT_ACTIVE');
/** The version is not the first terms of an open offer; `details` names the one that is. */
export const agreementVersionNotOffered = (details?: {
    readonly offeredVersionId: string | null;
}): ServiceError => conflict('AGREEMENT_VERSION_NOT_OFFERED', details);
/**
 * The customer already has an agreement waiting to be accepted (AC-1.4). Without details when the
 * offer that got there first is no longer open to be named.
 */
export const agreementAlreadyOffered = (input?: {
    readonly existingAgreementId: string;
}): ServiceError => conflict('AGREEMENT_ALREADY_OFFERED', input);
/** The customer already has a live agreement that is not ending (AC-1.4). */
export const agreementAlreadyLive = (input: {
    readonly existingAgreementId: string;
}): ServiceError => conflict('AGREEMENT_ALREADY_LIVE', input);
/** A MANUAL offer waits until the ending agreement has ended (D34). */
export const agreementPreviousNotEnded = (input: {
    readonly previousAgreementId: string;
}): ServiceError => conflict('AGREEMENT_PREVIOUS_NOT_ENDED', input);
/**
 * The email of a `NEW` customer already has an account (AC-18.3). The details carry its id and
 * nothing else of it; there is none when the taken row cannot be named.
 */
export const agreementCustomerExists = (input: { readonly userId: string | null }): ServiceError =>
    conflict(
        'AGREEMENT_CUSTOMER_EXISTS',
        input.userId === null ? undefined : { userId: input.userId }
    );
/** The chosen account is closed, banned or a system account (AC-18.9). */
export const agreementCustomerUnavailable = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'AGREEMENT_CUSTOMER_UNAVAILABLE',
        undefined,
        'AGREEMENT_CUSTOMER_UNAVAILABLE'
    );
/** An ordinary commitment cannot overlap an agreement vertical. */
export const verticalInAgreement = (): ServiceError => conflict('VERTICAL_IN_AGREEMENT');
/** Permanent grants cannot overlap an agreement vertical (D8). */
export const permanentGrantVerticalInAgreement = (): ServiceError =>
    conflict('PERMANENT_GRANT_VERTICAL_IN_AGREEMENT');
/**
 * An explicit tourist line cannot duplicate inherited VIP benefits. `details` names the plan the
 * customer already holds when it is that plan that makes the line redundant (AC-1.9).
 */
export const agreementTouristVipRedundant = (details?: {
    readonly inheritingSubscriptionId: string;
}): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'AGREEMENT_TOURIST_VIP_REDUNDANT',
        details,
        'AGREEMENT_TOURIST_VIP_REDUNDANT'
    );

/**
 * The customer already covers a vertical of the agreement by other means (AC-1.7). The rows name
 * what blocks; a permanent grant names the reason only when nothing else blocks.
 */
export const agreementVerticalBlocked = (blocking: readonly AgreementBlockingRow[]): ServiceError =>
    conflict(
        blocking.some((row) => row.kind === 'SUBSCRIPTION')
            ? 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
            : 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
        { blocking }
    );

/** A decrease needs a payer that is charging normally (AC-8.2). */
export const agreementPayerNotActive = (): ServiceError => conflict('AGREEMENT_PAYER_NOT_ACTIVE');
/** One price change at a time (AC-8.2). */
export const agreementVersionChangeInProgress = (): ServiceError =>
    conflict('AGREEMENT_VERSION_CHANGE_IN_PROGRESS');
/** Another act closed or settled the version while the provider was answering (AC-8.18). */
export const agreementVersionNotApplying = (): ServiceError =>
    conflict('AGREEMENT_VERSION_NOT_APPLYING');
/** `abandon` found the new amount at the provider and promoted the version instead (AC-8.12). */
export const agreementVersionAlreadyApplied = (): ServiceError =>
    conflict('AGREEMENT_VERSION_ALREADY_APPLIED');
/** `apply` read a third amount and staff has not confirmed re-sending over it (AC-8.17). */
export const agreementProviderAmountUnexpected = (input: {
    readonly providerAmountMinor: number;
}): ServiceError => conflict('AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED', input);
/** The provider could not be read: nothing was written. */
export const agreementProviderReadFailed = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.SERVICE_UNAVAILABLE,
        'AGREEMENT_PROVIDER_READ_FAILED',
        undefined,
        'AGREEMENT_PROVIDER_READ_FAILED'
    );
/** Only a lower amount may change an active agreement (AC-8.3). */
export const agreementChangeRequiresNewAgreement = (): ServiceError =>
    conflict('AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT');
/** The published terms are the ones in force (AC-8.10). */
export const agreementVersionNoChange = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'AGREEMENT_VERSION_NO_CHANGE',
        undefined,
        'AGREEMENT_VERSION_NO_CHANGE'
    );
/** The provider refused the new amount for good (AC-8.13). */
export const agreementProviderRejectedAmount = (input: {
    readonly versionId: string;
}): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
        input,
        'AGREEMENT_PROVIDER_REJECTED_AMOUNT'
    );

/** No agreement has that id: an unknown `:id` answers 404. */
export const agreementNotFound = (): ServiceError =>
    new ServiceError(ServiceErrorCode.NOT_FOUND, 'Agreement does not exist');

/** The realign act ran on an agreement that never had a payer (AC-6.12). */
export const agreementNoPayer = (): ServiceError => conflict('AGREEMENT_NO_PAYER');

/** The realign act cannot map the payer's status (PAUSED, unreachable in V1) (AC-6.12). */
export const agreementPayerStateUnsupported = (): ServiceError =>
    conflict('AGREEMENT_PAYER_STATE_UNSUPPORTED');

/** The version is not one of that agreement's: `:versionId` answers 404. */
export const agreementVersionNotFound = (): ServiceError =>
    new ServiceError(ServiceErrorCode.NOT_FOUND, 'Agreement version does not exist');

/** A staff act on an agreement row without the agreements permission (D25). No details. */
export const agreementStaffForbidden = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'Administrative action forbidden',
        undefined,
        'ADMINISTRATIVE_ACTION_FORBIDDEN'
    );

/** Identify children through their dedicated payment method, never their class. */
export function isAgreementChildRow(row: { readonly paymentMethod: string | null }): boolean {
    return row.paymentMethod === 'AGREEMENT';
}

/** Reject an act on a child when the same act is available on its payer. */
export function assertNotAgreementChild(row: {
    readonly paymentMethod: string | null;
    readonly payerSubscriptionId: string | null;
}): void {
    if (!isAgreementChildRow(row)) return;
    if (!row.payerSubscriptionId) throw new Error('Agreement child has no payer');
    throw agreementChildActOnPayer({ payerSubscriptionId: row.payerSubscriptionId });
}
