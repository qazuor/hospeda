import { describe, expect, it } from 'vitest';
import { resolveAgreedPlanView } from '../../../src/lib/billing/agreed-plan-view';
import { agreementEntry, agreementPayer, openInstallment } from './agreed-plan-fixture';

describe('resolveAgreedPlanView', () => {
    it('distinguishes offered, blocked and resumable CARD offers', () => {
        expect(resolveAgreedPlanView(agreementEntry())).toBe('OFFERED');
        expect(
            resolveAgreedPlanView(
                agreementEntry({
                    authorize: { allowed: false, reason: 'AGREEMENT_PREVIOUS_NOT_ENDED' }
                })
            )
        ).toBe('OFFERED_BLOCKED');
        expect(
            resolveAgreedPlanView(
                agreementEntry({
                    payer: { ...agreementPayer('PENDING_AUTHORIZATION'), checkoutPending: true }
                })
            )
        ).toBe('CHECKOUT_PENDING');
    });
    it.each([
        'ACTIVE',
        'GRACE_PERIOD',
        'SUSPENDED',
        'CANCEL_SCHEDULED'
    ] as const)('preserves CARD %s even with a pending price', (status) => {
        expect(
            resolveAgreedPlanView(
                agreementEntry({
                    status: 'ACTIVE',
                    payer: agreementPayer(status),
                    pendingVersion: { status: 'APPLYING', amountMinor: 99000 }
                })
            )
        ).toBe(status);
    });
    it.each([
        'ACTIVE',
        'GRACE_PERIOD'
    ] as const)('treats MANUAL %s as a normal month, with or without an installment', (status) => {
        const entry = agreementEntry({ status: 'ACTIVE', payer: agreementPayer(status) });
        entry.version.paymentMethod = 'MANUAL';
        expect(resolveAgreedPlanView(entry)).toBe('ACTIVE');
        expect(resolveAgreedPlanView({ ...entry, openInstallment })).toBe('MANUAL_PAYMENT_DUE');
    });
    it('distinguishes an expired manual offer from the first installment', () => {
        const entry = agreementEntry();
        entry.version.paymentMethod = 'MANUAL';
        expect(resolveAgreedPlanView(entry)).toBe('MANUAL_OFFER_EXPIRED');
        expect(
            resolveAgreedPlanView({
                ...entry,
                openInstallment: { ...openInstallment, first: true }
            })
        ).toBe('MANUAL_PAYMENT_DUE');
    });
    it.each([
        'SUSPENDED',
        'CANCEL_SCHEDULED'
    ] as const)('keeps MANUAL %s ahead of an open installment', (status) => {
        const entry = agreementEntry({
            status: 'ACTIVE',
            payer: agreementPayer(status),
            openInstallment
        });
        entry.version.paymentMethod = 'MANUAL';
        expect(resolveAgreedPlanView(entry)).toBe(status);
    });

    it('tells a waiting manual offer apart from a lapsed installment, and shows a closing one', () => {
        const manual = agreementEntry().version;
        const version = { ...manual, paymentMethod: 'MANUAL' as const };
        const waiting = agreementEntry({ version, responseState: 'WAITING_FOR_TITLES' });

        expect(resolveAgreedPlanView(waiting)).toBe('WAITING_FOR_TITLES');
        expect(resolveAgreedPlanView({ ...waiting, installmentLapsed: true })).toBe(
            'MANUAL_OFFER_EXPIRED'
        );
        expect(
            resolveAgreedPlanView(agreementEntry({ status: 'WITHDRAWN', responseState: 'CLOSING' }))
        ).toBe('CLOSING');
    });

    it('closes the payment door of a blocked manual offer and of an expired card offer', () => {
        const version = { ...agreementEntry().version, paymentMethod: 'MANUAL' as const };
        const blocked = agreementEntry({
            version,
            openInstallment: { ...openInstallment, first: true },
            responseState: 'WAITING_FOR_TITLES'
        });

        expect(resolveAgreedPlanView(blocked)).toBe('WAITING_FOR_TITLES');
        expect(resolveAgreedPlanView(agreementEntry({ responseState: 'EXPIRED' }))).toBe(
            'OFFER_EXPIRED'
        );
    });
});
