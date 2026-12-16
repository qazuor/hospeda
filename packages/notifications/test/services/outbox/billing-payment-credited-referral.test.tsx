import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
    createBillingSignupRenderers,
    type ReferralProgramReader
} from '../../../src/services/outbox/billing-signup-renderers.js';
import { row } from './outbox-batch.harness.js';

/** HOS-3101: the credited-payment receipt carries the referral program's call to action. */
const SITE = 'https://hospeda.test/';
const CTA_HREF = 'href="https://hospeda.test/es/mi-cuenta/referidos/"';

const subscriptionPayload = {
    paymentId: 'payment-3101',
    subscriptionId: 'sub-3101',
    amountMinor: 1800000,
    currency: 'ARS',
    receiptId: 'receipt-3101',
    receiptNumber: 42
};
const addonPayload = {
    paymentId: 'payment-3101',
    addonInstanceId: 'addon-3101',
    amountMinor: 1800000,
    currency: 'ARS',
    receiptId: 'receipt-3101',
    receiptNumber: 42
};

async function renderCredited({
    payload,
    readReferralProgram
}: {
    readonly payload: Record<string, unknown>;
    readonly readReferralProgram?: ReferralProgramReader;
}) {
    const renderers = createBillingSignupRenderers({
        siteUrl: SITE,
        ...(readReferralProgram ? { readReferralProgram } : {})
    });
    const template = 'billing.payment-credited';
    const result = await renderers[template]!({
        row: row({ template, payload, createdAt: new Date('2026-10-07T12:00:00.000Z') })
    });
    return renderToStaticMarkup(result.react);
}

describe('billing.payment-credited referral call to action (HOS-3101)', () => {
    it('adds one line linking to the literal referrals page when the program is enabled', async () => {
        // Arrange
        const readReferralProgram = vi.fn(async () => ({ rewardMonths: 1 }));

        // Act
        const html = await renderCredited({ payload: subscriptionPayload, readReferralProgram });

        // Assert
        expect(html).toContain('Invitá a un colega y ganá un mes gratis');
        expect(html).toContain(CTA_HREF);
        expect(html.split(CTA_HREF)).toHaveLength(2);
    });

    it('takes the month count from the program, never from code (G7)', async () => {
        const html = await renderCredited({
            payload: subscriptionPayload,
            readReferralProgram: async () => ({ rewardMonths: 3 })
        });

        expect(html).toContain('ganá 3 meses gratis');
        expect(html).not.toContain('un mes gratis');
    });

    it('leaves the line out when the program is disabled', async () => {
        const html = await renderCredited({
            payload: subscriptionPayload,
            readReferralProgram: async () => null
        });

        expect(html).not.toContain('mi-cuenta/referidos');
        expect(html).not.toContain('Invitá a un colega');
        expect(html).toContain('Ver recibo');
    });

    it('leaves the line out, and still sends the receipt, when the program cannot be read', async () => {
        const html = await renderCredited({
            payload: subscriptionPayload,
            readReferralProgram: async () => {
                throw new Error('db down');
            }
        });

        expect(html).not.toContain('mi-cuenta/referidos');
        expect(html).toContain('no fiscal');
    });

    it('leaves the line out without a reader (the pre-HOS-3101 mail)', async () => {
        const html = await renderCredited({ payload: subscriptionPayload });

        expect(html).not.toContain('mi-cuenta/referidos');
    });

    it('does not read the program, nor add the line, on an add-on receipt', async () => {
        const readReferralProgram = vi.fn(async () => ({ rewardMonths: 1 }));

        const html = await renderCredited({ payload: addonPayload, readReferralProgram });

        expect(readReferralProgram).not.toHaveBeenCalled();
        expect(html).not.toContain('mi-cuenta/referidos');
    });
});
