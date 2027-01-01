import { describe, expect, it } from 'vitest';
import {
    AdminAgreementDetailResponseSchema,
    AdminAgreementLinkStateSchema,
    AdminAgreementVersionSchema,
    AgreementProblemCodeSchema
} from '../../schemas/src/api/billing/agreement-admin.schema';
import {
    DECLARE_MANUAL_UNPAID_REJECTIONS,
    REGISTER_LATE_MANUAL_PAYMENT_REJECTIONS,
    REGISTER_MANUAL_PAYMENT_REJECTIONS,
    REGISTER_UNALLOCATED_MANUAL_PAYMENT_REJECTIONS
} from '../../schemas/src/api/billing/rejection-codes';
import es from '../src/locales/es/admin-billing.json';

// HOS-2211 API Design / i18n keys: action refusals beyond preview problem codes.
const actionReasons = [
    'ACCOUNT_ALREADY_CLAIMED',
    'ADMINISTRATIVE_ACTION_FORBIDDEN',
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
    'VERTICAL_IN_AGREEMENT',
    'AGREEMENT_RESPONSE_REQUIRED'
] as const;

// Read live source contracts: new enum values must require translations too.
const enumGroups = {
    reasons: [
        ...new Set([
            ...AgreementProblemCodeSchema.options,
            ...actionReasons,
            ...REGISTER_MANUAL_PAYMENT_REJECTIONS,
            ...DECLARE_MANUAL_UNPAID_REJECTIONS,
            ...REGISTER_LATE_MANUAL_PAYMENT_REJECTIONS,
            ...REGISTER_UNALLOCATED_MANUAL_PAYMENT_REJECTIONS
        ])
    ],
    paymentMethod: AdminAgreementVersionSchema.shape.paymentMethod.options,
    status: AdminAgreementDetailResponseSchema.shape.status.options,
    versionStatus: AdminAgreementVersionSchema.shape.status.options,
    endReason: AdminAgreementDetailResponseSchema.shape.endReason.unwrap().options,
    linkState: AdminAgreementLinkStateSchema.shape.state.options,
    revokeReason: AdminAgreementLinkStateSchema.shape.revokeReason.unwrap().options
};

const fieldKeys = [
    'wizard.amountOutOfRange',
    'wizard.partner.suggested',
    'wizard.partner.noProfile',
    'customer.willBeCreated',
    'customer.name',
    'customer.customerAsked',
    'customer.useExisting',
    'customer.notActivated',
    'customer.listingsWait',
    'customer.sendClaimLink',
    'customer.claimLinkSent',
    'missingPermission',
    'privatePlan.changedSinceOpened',
    'decrease.manualDueRule',
    'decrease.manualDueBlocked'
] as const;

function getValue({ source, key }: { source: unknown; key: string }): unknown {
    let value = source;
    for (const segment of key.split('.')) {
        if (typeof value !== 'object' || value === null) return undefined;
        value = (value as Record<string, unknown>)[segment];
    }
    return value;
}

const enumKeys = Object.entries(enumGroups).flatMap(([group, values]) =>
    values.map((value) => `${group}.${value}`)
);
const requiredKeys = [...enumKeys, ...fieldKeys];

describe.each([
    { locale: 'es', messages: es.agreements, withdraw: 'Retirar oferta' }
])('agreement admin translations ($locale)', ({ messages, withdraw }) => {
    it.each(requiredKeys)('provides non-empty copy for %s', (key) => {
        const value = getValue({ source: messages, key });
        expect(typeof value).toBe('string');
        expect(String(value).trim().length).toBeGreaterThan(0);
        expect(value).not.toBe(key);
        expect(value).not.toBe(`admin-billing.agreements.${key}`);
    });

    it.each(Object.entries(enumGroups))('matches the closed %s vocabulary', (group, values) => {
        const labels = getValue({ source: messages, key: group });
        expect(Object.keys(labels as Record<string, unknown>).sort()).toEqual([...values].sort());
    });

    it('includes the required permission and effective date placeholders', () => {
        expect(messages.missingPermission).toContain('{{permission}}');
        expect(messages.decrease.effectiveOn).toContain('{{date}}');
    });

    it('directs staff to withdraw an offer rather than end it', () => {
        expect(messages.reasons.AGREEMENT_END_MODE_NOT_AVAILABLE).toContain(withdraw);
    });
});
