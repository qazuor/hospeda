import type { TranslationKey } from '@repo/i18n';
import {
    AgreementProblemCodeSchema,
    COMMERCIAL_PROPOSAL_REASONS,
    DECLARE_MANUAL_UNPAID_REJECTIONS,
    PRIVATE_PLAN_COMPLEMENT_REFUSALS,
    REGISTER_LATE_MANUAL_PAYMENT_REJECTIONS,
    REGISTER_MANUAL_PAYMENT_REJECTIONS,
    REGISTER_UNALLOCATED_MANUAL_PAYMENT_REJECTIONS
} from '@repo/schemas';
import { z } from 'zod';
import { getProposalErrorKey } from '@/features/billing-proposals/lib/proposal-errors';
import { isApiError } from '@/lib/errors';

const reasons = new Set<string>([
    ...AgreementProblemCodeSchema.options,
    ...REGISTER_MANUAL_PAYMENT_REJECTIONS,
    ...DECLARE_MANUAL_UNPAID_REJECTIONS,
    ...REGISTER_LATE_MANUAL_PAYMENT_REJECTIONS,
    ...REGISTER_UNALLOCATED_MANUAL_PAYMENT_REJECTIONS,
    'ACCOUNT_ALREADY_CLAIMED',
    'ADMINISTRATIVE_ACTION_FORBIDDEN',
    'AGREEMENT_RESPONSE_REQUIRED',
    'AGREEMENT_NOT_LIVE',
    'AGREEMENT_VERSION_NOT_OFFERED',
    'AGREEMENT_VERSION_NOT_APPLYING',
    'AGREEMENT_VERSION_ALREADY_APPLIED',
    'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
    'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
    'AGREEMENT_PROVIDER_READ_FAILED',
    'AGREEMENT_LINK_CONCURRENT_ISSUE',
    'AGREEMENT_PAYER_NOT_ACTIVE',
    'AGREEMENT_VERSION_CHANGE_IN_PROGRESS',
    'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT',
    'AGREEMENT_VERSION_NO_CHANGE',
    'AGREEMENT_END_MODE_NOT_AVAILABLE',
    'AGREEMENT_PAYER_AUTHORIZING',
    'AGREEMENT_NO_PAYER',
    'AGREEMENT_PAYER_STATE_UNSUPPORTED',
    'AGREEMENT_CHILD_ACT_ON_PAYER',
    'AGREEMENT_COURTESY_NOT_AVAILABLE',
    'AGREEMENT_PAUSE_NOT_AVAILABLE',
    'AGREEMENT_MANAGED',
    'PREVIOUS_ATTEMPT_IN_PROGRESS',
    'PREVIOUS_ATTEMPT_CLOSING',
    'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
    'PRIVATE_PLAN_SLUG_TAKEN',
    'PRIVATE_PLAN_CONCURRENT_PUBLISH',
    'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH',
    'PRIVATE_PLAN_BASE_HAS_ROLE',
    'PRIVATE_PLAN_VERSION_NOT_ALLOWED',
    'PRIVATE_PLAN_NOT_FOUND',
    'PRIVATE_PLAN_BASE_NOT_FOUND',
    'PRIVATE_PLAN_INVALID_VALUES',
    'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT',
    'VERTICAL_IN_AGREEMENT'
]);
const errorBody = z.object({
    error: z.object({
        reason: z.string().optional(),
        code: z.string().optional(),
        details: z.record(z.string(), z.unknown()).optional()
    })
});

/** Translates known reasons and scalar details; never exposes raw server messages. */
export function agreementErrorMessage({
    error,
    t
}: {
    readonly error: unknown;
    readonly t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}): string {
    const parsed = isApiError(error) ? errorBody.safeParse(error.body) : undefined;
    const details = parsed?.success ? parsed.data.error.details : undefined;
    if (
        parsed?.success &&
        (parsed.data.error.reason === 'ADMINISTRATIVE_ACTION_FORBIDDEN' ||
            parsed.data.error.code === 'ADMINISTRATIVE_ACTION_FORBIDDEN')
    ) {
        return t('admin-billing.agreements.reasons.ADMINISTRATIVE_ACTION_FORBIDDEN', {});
    }
    if (isApiError(error) && error.status === 403) {
        return t('admin-billing.agreements.missingPermission', {
            permission:
                typeof details?.permission === 'string'
                    ? details.permission
                    : 'billing.manageAgreements'
        });
    }
    const reason = parsed?.success ? parsed.data.error.reason : undefined;
    // An offer that converts a proposal is refused with the proposal's own reasons.
    if (reason && Object.hasOwn(COMMERCIAL_PROPOSAL_REASONS, reason))
        return t(getProposalErrorKey({ error }));
    if (
        reason === 'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE' &&
        PRIVATE_PLAN_COMPLEMENT_REFUSALS.some((why) => why === details?.why)
    ) {
        return t(`admin-billing.agreements.privatePlan.refusals.${details?.why}` as TranslationKey);
    }
    if (!reason || !reasons.has(reason)) return t('admin-billing.agreements.genericError');
    const params: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(details ?? {})) {
        if (typeof value === 'string' || typeof value === 'number') params[key] = value;
    }
    return t(`admin-billing.agreements.reasons.${reason}` as TranslationKey, params);
}
