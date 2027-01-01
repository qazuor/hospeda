import { describe, expect, it } from 'vitest';
import {
    agreementDraftToRequest,
    createAgreementWizardDraft
} from '@/features/billing-agreements/lib/agreement-wizard-draft';

const userId = '11111111-1111-4111-8111-111111111111';
describe('agreement draft boundary', () => {
    it('starts with no customer, no method and an empty public trade name', () => {
        expect(createAgreementWizardDraft()).toMatchObject({
            customer: null,
            paymentMethod: null,
            tradeName: ''
        });
        expect(agreementDraftToRequest({ draft: createAgreementWizardDraft() })).toBeNull();
    });
    it.each([
        { kind: 'EXISTING' as const, userId },
        {
            kind: 'NEW' as const,
            email: 'guest@example.com',
            name: 'Guest Name',
            customerAsked: true as const
        }
    ])('converts $kind customers without writing accounts', (customer) => {
        const draft = {
            ...createAgreementWizardDraft(),
            customer,
            tradeName: ' Business ',
            paymentMethod: 'MANUAL' as const,
            amountMinor: 100,
            graceDays: 12,
            items: ['First', 'Second']
        };
        expect(agreementDraftToRequest({ draft })).toEqual({
            ...draft,
            tradeName: 'Business',
            graceDays: null
        });
    });
    it('preserves card grace and rejects invalid names or notes', () => {
        const draft = {
            ...createAgreementWizardDraft(),
            customer: { kind: 'EXISTING' as const, userId },
            tradeName: 'Business',
            paymentMethod: 'CARD' as const,
            amountMinor: 10000,
            graceDays: 10
        };
        expect(agreementDraftToRequest({ draft })?.graceDays).toBe(10);
        expect(agreementDraftToRequest({ draft: { ...draft, tradeName: '' } })).toBeNull();
        expect(
            agreementDraftToRequest({ draft: { ...draft, internalNotes: 'x'.repeat(2001) } })
        ).toBeNull();
    });
});
