import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAccountClaimRenderers } from '../../../src/services/outbox/account-claim-renderers.js';
import { createBillingSignupRenderers } from '../../../src/services/outbox/billing-signup-renderers.js';
import { row } from './outbox-batch.harness.js';

/**
 * HOS-3368 (AC-18.10): the mails an agreement shares with an ordinary subscription. Somebody who
 * never activated the account gets no link into it; anybody else gets the mail of always.
 */
const SITE = 'https://hospeda.test';
const TOKEN = 'T'.repeat(43);
const FOOTER = 'data-layout-link="account"';
const createdAt = new Date('2026-12-26T12:00:00.000Z');

const credited = {
    paymentId: 'payment-3368',
    subscriptionId: 'sub-3368',
    planName: null,
    amountMinor: 4500000,
    currency: 'ARS',
    receiptId: 'receipt-3368',
    receiptNumber: 42
};

async function renderMail(input: {
    readonly template: string;
    readonly payload: Record<string, unknown>;
    readonly withToken?: boolean;
}) {
    const { template, payload, withToken = true } = input;
    const readReferralProgram = vi.fn(async () => ({ rewardMonths: 1 }));
    const renderers = createBillingSignupRenderers({
        siteUrl: SITE,
        readReferralProgram,
        ...(withToken ? { issueReceiptAccessToken: async () => ({ token: TOKEN }) } : {})
    });
    const result = await renderers[template]!({ row: row({ template, payload, createdAt }) });
    return { html: renderToStaticMarkup(result.react), readReferralProgram };
}

describe('billing.payment-credited', () => {
    const template = 'billing.payment-credited';

    it('keeps the receipt button and nothing else into the account, when unclaimed', async () => {
        const { html, readReferralProgram } = await renderMail({
            template,
            payload: { ...credited, accountUnclaimed: true }
        });

        const receipt = `${SITE}/es/mi-cuenta/recibos/receipt-3368/?t=${TOKEN}`;
        expect(html).toContain(`href="${receipt}"`);
        expect(html.replaceAll(receipt, '')).not.toContain('/mi-cuenta/');
        expect(readReferralProgram).not.toHaveBeenCalled();
    });

    it('has no button that would ask an unclaimed customer for a login', async () => {
        const { html } = await renderMail({
            template,
            payload: { ...credited, accountUnclaimed: true },
            withToken: false
        });

        expect(html).not.toContain('/mi-cuenta/');
        expect(html).not.toContain('Ver recibo');
        expect(html).toContain('Comprobante n.º');
    });

    it.each([
        ['a row queued before the flag', credited],
        ['a claimed account', { ...credited, accountUnclaimed: false }]
    ])('keeps the mail of always for %s', async (_name, payload) => {
        const { html } = await renderMail({ template, payload });

        expect(html).toContain(FOOTER);
        expect(html).toContain('/es/mi-cuenta/referidos/');
        expect(html).toContain(`?t=${TOKEN}`);
        const plain = await renderMail({ template, payload, withToken: false });
        expect(plain.html).toContain(`href="${SITE}/es/mi-cuenta/recibos/receipt-3368/"`);
    });
});

describe('billing.closed-subscription-authorization-cancel', () => {
    const template = 'billing.closed-subscription-authorization-cancel';

    it.each([
        ['a row queued before the flag', {}, true],
        ['a claimed account', { accountUnclaimed: false }, true],
        ['an unclaimed account', { accountUnclaimed: true }, false]
    ])('%s: footer links into the account = %s', async (_name, extra, linked) => {
        const { html } = await renderMail({
            template,
            payload: { subscriptionId: 'sub-3368', ...extra }
        });

        expect(html.includes(FOOTER)).toBe(linked);
        expect(html.includes('/mi-cuenta/')).toBe(linked);
    });
});

describe('account.claim-invite', () => {
    const renderers = createAccountClaimRenderers({
        siteUrl: SITE,
        claimTokenOf: () => 'claim-token',
        resolveCopy: () => ({
            subject: 'Invite',
            preview: 'Invite',
            heading: 'Invite',
            paragraphs: ['Your agreement is active'],
            cta: 'Activate',
            reject: null
        })
    });

    it.each([
        ['with an active agreement', { agreementActive: true }, false],
        ['without an agreement', {}, true],
        ['with the flag off', { agreementActive: false }, true]
    ])('%s: footer links into the account', async (_name, extra, linked) => {
        const template = 'account.claim-invite';
        const payload = {
            locale: 'es',
            inviteId: 'aaaaaaaa-0354-4000-8000-000000000001',
            name: null,
            expiresAt: '2027-01-14T12:00:00.000Z',
            listingNames: [],
            reminder: false,
            ...extra
        };
        const result = await renderers[template]!({ row: row({ template, payload, createdAt }) });
        const html = renderToStaticMarkup(result.react);

        expect(html).toContain(`${SITE}/es/cuenta/reclamar/#t=claim-token`);
        expect(html.includes(FOOTER)).toBe(linked);
    });
});
