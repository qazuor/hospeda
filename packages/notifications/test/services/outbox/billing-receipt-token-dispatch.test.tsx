/**
 * HOS-2765: the receipt token is minted by the REAL outbox batch, per send attempt,
 * between the suppression checks and the transport.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createBillingSignupRenderers } from '../../../src/services/outbox/billing-signup-renderers';
import { createOutboxMailRenderer } from '../../../src/services/outbox/email-outbox-renderers';
import { harness, row, run } from './outbox-batch.harness';

const receiptId = '33333333-3333-4333-8333-333333333333';
const payload = {
    paymentId: 'p',
    subscriptionId: 's',
    amountMinor: 1800000,
    currency: 'ARS',
    receiptId,
    receiptNumber: 42
};

/** An in-memory "token table": what the issuer persisted, keyed by token. */
function tokenStore() {
    const persisted = new Map<string, { receiptId: string; userId: string; revoked: boolean }>();
    let failNext = false;
    const issue = async (input: { receiptId: string; userId: string }) => {
        if (failNext) {
            failNext = false;
            throw new Error('hash insert failed');
        }
        const token = `tok${persisted.size}`.padEnd(43, 'x');
        persisted.set(token, { ...input, revoked: false });
        return { token };
    };
    return { persisted, issue, failNextInsert: () => (failNext = true) };
}

function dispatcher() {
    const store = tokenStore();
    const claimed = row({ template: 'billing.payment-credited', payload });
    const h = harness([claimed]);
    const renderers = createBillingSignupRenderers({
        siteUrl: 'https://hospeda.test',
        issueReceiptAccessToken: store.issue
    });
    const deps = { ...h.deps, render: createOutboxMailRenderer({ renderers }) };
    return { store, h: { ...h, deps }, claimed };
}

const sentUrl = (call: unknown[]): string =>
    renderToStaticMarkup((call[0] as { react: never }).react);

describe('receipt token at dispatch (HOS-2765)', () => {
    it('does not call the transport when the hash insert fails, and queues a retry', async () => {
        const { store, h } = dispatcher();
        store.failNextInsert();

        await run(h);

        expect(h.send).not.toHaveBeenCalled();
        expect(store.persisted.size).toBe(0);
        expect(h.outbox.recordFailure).toHaveBeenCalledTimes(1);
    });

    it('keeps the first link valid when an ambiguous send is retried', async () => {
        const { store, h } = dispatcher();
        h.send.mockRejectedValueOnce(new Error('provider timeout after accepting'));

        await run(h); // ambiguous: the provider may have delivered mail 1
        await run(h); // retry sends mail 2

        const tokens = [...store.persisted.keys()];
        expect(tokens).toHaveLength(2);
        expect(tokens[0]).not.toBe(tokens[1]);
        // Neither token was revoked by the retry: the recipient's first link still opens.
        for (const entry of store.persisted.values()) expect(entry.revoked).toBe(false);
        // Each attempt put its own token in its own mail.
        expect(sentUrl(h.send.mock.calls[0] as unknown[])).toContain(`?t=${tokens[0]}`);
        expect(sentUrl(h.send.mock.calls[1] as unknown[])).toContain(`?t=${tokens[1]}`);
    });
});
