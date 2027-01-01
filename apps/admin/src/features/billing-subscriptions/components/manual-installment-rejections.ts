import type { TranslationKey } from '@repo/i18n';

const REJECTIONS = {
    SUBSCRIPTION_NOT_FOUND:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.SUBSCRIPTION_NOT_FOUND',
    MANUAL_PAYMENT_NOT_FOUND:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_NOT_FOUND',
    ADMINISTRATIVE_ACTION_FORBIDDEN:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.FORBIDDEN',
    MANUAL_PAYMENT_NOT_MANUAL:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_NOT_MANUAL',
    MANUAL_PAYMENT_NOT_AWAITING:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_NOT_AWAITING',
    MANUAL_PAYMENT_NOT_IN_GRACE:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_NOT_IN_GRACE',
    SUCCESSION_IN_PROGRESS:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.SUCCESSION_IN_PROGRESS',
    RETAINED_PAYMENT:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.RETAINED_PAYMENT',
    MANUAL_PAYMENT_STATE_NOT_ALLOWED:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_STATE_NOT_ALLOWED',
    MANUAL_PAYMENT_CONDITION_FAILED:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_CONDITION_FAILED',
    MANUAL_PAYMENT_COVERAGE_CONFLICT:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_COVERAGE_CONFLICT',
    LOST_RACE: 'admin-billing.subscriptionAdmin.manualInstallments.rejections.LOST_RACE',
    RETAINED_PAYMENT_NOT_FOUND:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.RETAINED_PAYMENT_NOT_FOUND',
    MANUAL_PAYMENT_NO_PERIOD:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_NO_PERIOD',
    MANUAL_PAYMENT_OPEN_INSTALLMENT:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_OPEN_INSTALLMENT',
    MANUAL_PAYMENT_PERIOD_NOT_COVERED:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_PERIOD_NOT_COVERED',
    MANUAL_PAYMENT_NOT_ALLOCATABLE:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MANUAL_PAYMENT_NOT_ALLOCATABLE',
    MARK_INPUT_INVALID:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MARK_INPUT_INVALID',
    MARK_REASON_NOT_IN_CATALOG:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MARK_REASON_NOT_IN_CATALOG',
    MARK_SUBJECT_REASON_MISMATCH:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MARK_SUBJECT_REASON_MISMATCH',
    MARK_SUBJECT_NOT_FOUND:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MARK_SUBJECT_NOT_FOUND',
    MARK_OPEN_CONTENDED:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MARK_OPEN_CONTENDED',
    MARK_PAYMENT_ALREADY_HUNG:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.MARK_PAYMENT_ALREADY_HUNG',
    UNAUTHORIZED: 'admin-billing.subscriptionAdmin.manualInstallments.rejections.UNAUTHORIZED',
    FORBIDDEN: 'admin-billing.subscriptionAdmin.manualInstallments.rejections.FORBIDDEN',
    EMAIL_NOT_VERIFIED:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.EMAIL_NOT_VERIFIED',
    NOT_FOUND: 'admin-billing.subscriptionAdmin.manualInstallments.rejections.NOT_FOUND',
    VALIDATION_ERROR:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.VALIDATION_ERROR',
    ALREADY_EXISTS: 'admin-billing.subscriptionAdmin.manualInstallments.rejections.ALREADY_EXISTS',
    QUOTA_EXCEEDED: 'admin-billing.subscriptionAdmin.manualInstallments.rejections.QUOTA_EXCEEDED',
    RATE_LIMIT_EXCEEDED:
        'admin-billing.subscriptionAdmin.manualInstallments.rejections.QUOTA_EXCEEDED'
} as const satisfies Readonly<Record<string, TranslationKey>>;

/** Returns localized copy without surfacing the raw error or its details. */
export function manualInstallmentRejectionKey(reason: unknown): TranslationKey | undefined {
    return typeof reason === 'string' && Object.hasOwn(REJECTIONS, reason)
        ? REJECTIONS[reason as keyof typeof REJECTIONS]
        : undefined;
}
