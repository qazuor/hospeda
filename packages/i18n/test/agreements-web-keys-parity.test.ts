import { AgreementAuthorizeBlockReasonSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import en from '../src/locales/en/billing.json';
import es from '../src/locales/es/billing.json';
import pt from '../src/locales/pt/billing.json';

const groups = {
    card: [
        'OFFERED',
        'OFFERED_BLOCKED',
        'CHECKOUT_PENDING',
        'MANUAL_PAYMENT_DUE',
        'MANUAL_OFFER_EXPIRED',
        'OFFER_EXPIRED',
        'WAITING_FOR_TITLES',
        'CLOSING',
        'ACTIVE',
        'GRACE_PERIOD',
        'SUSPENDED',
        'CANCEL_SCHEDULED',
        'PENDING_PRICE'
    ],
    blocked: [...AgreementAuthorizeBlockReasonSchema.options, 'AGREEMENT_NOT_AVAILABLE'],
    link: [
        'loading',
        'valid',
        'manualPaymentDue',
        'noLongerValid',
        'blocked',
        'expires',
        'readFailed'
    ],
    checkout: ['authorize', 'continue', 'useAnotherEmail'],
    manual: [
        'startsOnPayment',
        'resumesOnPayment',
        'howToPayTitle',
        'howToPayDefault',
        'lastDay',
        'firstPayment',
        'nextPayment'
    ],
    terms: ['complements', 'items'],
    result: ['confirming'],
    pricingSituation: ['included', 'pending', 'pendingManual'],
    processing: ['title', 'retry'],
    errors: [
        'AGREEMENT_VERSION_NOT_OFFERED',
        'AGREEMENT_NOT_LIVE',
        'AGREEMENT_NOT_CARD',
        'AGREEMENT_PAYMENT_UNRESOLVED',
        'AGREEMENT_PAYER_AUTHORIZING',
        'PREVIOUS_ATTEMPT_IN_PROGRESS',
        'PREVIOUS_ATTEMPT_CLOSING',
        'COMMITMENT_TAKEN',
        'PAYER_EMAIL_REQUIRED',
        'AGREEMENT_CHILD_ACT_ON_PAYER',
        'AGREEMENT_MANAGED',
        'AGREEMENT_ADDONS_NOT_AVAILABLE',
        'VERTICAL_IN_AGREEMENT',
        'AGREEMENT_PAUSE_NOT_AVAILABLE'
    ]
};

describe('agreement customer translation contract', () => {
    for (const [locale, translations] of Object.entries({ es, en, pt })) {
        it(`${locale} covers every client state, block reason and error`, () => {
            const agreement: Record<string, Record<string, string>> = translations.agreements;
            for (const [group, keys] of Object.entries(groups)) {
                expect(Object.keys(agreement[group] ?? {}).sort()).toEqual([...keys].sort());
                for (const key of keys)
                    expect(
                        agreement[group]?.[key]?.trim(),
                        `${locale}.${group}.${key}`
                    ).toBeTruthy();
            }
        });
    }
});
