import { describe, expect, it } from 'vitest';
import { agreementDraftToRequest } from '@/features/billing-agreements/lib/agreement-wizard-draft';
import { parseAgreementPrefill } from '@/features/billing-agreements/lib/agreement-wizard-prefill';
import { BASE, VERSION } from './private-plan-fixture';

describe('agreement prefill boundary', () => {
    const complete = {
        customer: { kind: 'EXISTING', userId: BASE },
        tradeName: 'Business',
        internalNotes: 'Note',
        lines: [{ vertical: 'partner', planVersionId: VERSION }],
        items: ['Photos'],
        paymentMethod: 'CARD',
        cycle: 'annual',
        amountMinor: 100000,
        graceDays: 5
    };
    it('preserves complete terms and applies the offer validation', () => {
        const draft = parseAgreementPrefill({ initialDraft: complete });
        expect(draft).toEqual(complete);
        expect(agreementDraftToRequest({ draft })).toEqual(complete);
    });
    it('recovers partial and malformed fields independently', () => {
        const draft = parseAgreementPrefill({
            initialDraft: { tradeName: 'Valid', amountMinor: 'oops', customer: false }
        });
        expect(draft).toMatchObject({
            tradeName: 'Valid',
            amountMinor: null,
            customer: null,
            lines: []
        });
        expect(agreementDraftToRequest({ draft })).toBeNull();
        expect(parseAgreementPrefill({ initialDraft: null }).tradeName).toBe('');
    });
    it('preserves a new customer without creating an account', () => {
        const customer = {
            kind: 'NEW',
            email: 'guest@example.com',
            name: 'Guest Name',
            customerAsked: true
        };
        expect(parseAgreementPrefill({ initialDraft: { ...complete, customer } }).customer).toEqual(
            customer
        );
    });
    it('retains new-customer fields independently and never invents consent', () => {
        expect(
            parseAgreementPrefill({
                initialDraft: { customer: { kind: 'NEW', email: 'guest@example.com', name: 42 } }
            }).customer
        ).toEqual({ kind: 'NEW', email: 'guest@example.com', name: '', customerAsked: false });
    });
});
