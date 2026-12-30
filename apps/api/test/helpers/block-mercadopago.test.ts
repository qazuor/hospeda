/**
 * The network block that keeps API tests away from the real Mercado Pago.
 *
 * Nothing here can leave the machine: calls to the installed `globalThis.fetch`
 * carry an already-aborted signal, so even a broken block sends nothing.
 */

import { MercadoPagoPaymentProvider } from '@repo/payments';
import { createAdjustableClock } from '@repo/test-clock';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
    allowRealMercadoPago,
    assertNoBlockedMercadoPagoAttempts,
    createMercadoPagoBlockingFetch,
    isMercadoPagoHost,
    RealMercadoPagoBlockedError,
    revokeFileWideMercadoPagoAllowance
} from './block-mercadopago';

const URL_UNDER_TEST = 'https://api.mercadopago.com/v1/payments/search';

/** A guarded transport over a simulated network. */
function simulated() {
    const transport = vi.fn<typeof globalThis.fetch>(async () => new Response('{}'));
    return { transport, fetch: createMercadoPagoBlockingFetch({ transport }).fetch };
}

/** Calls the installed global fetch in a way that can never send. */
const unsendable = (url: string) => fetch(url, { signal: AbortSignal.abort() });

describe('Mercado Pago hosts', () => {
    it.each([
        'api.mercadopago.com',
        'mercadopago.com',
        'API.MercadoPago.com.',
        'www.mercadopago.com.ar',
        'sandbox.mercadopago.com.br',
        'www.mercadopago.cl',
        'www.mercadopago.com.uy',
        'api.mercadolibre.com',
        'auth.mercadolibre.com.ar'
    ])('blocks %s', (hostname) => {
        expect(isMercadoPagoHost({ hostname }).blocked).toBe(true);
    });

    it.each([
        'api.mercadopago.test',
        'notmercadopago.com',
        'mercadopago.com.evil.example',
        'mercadopago.example.com',
        'mercadopago-mock.local',
        'localhost',
        '127.0.0.1'
    ])('lets %s through', (hostname) => {
        expect(isMercadoPagoHost({ hostname }).blocked).toBe(false);
    });
});

describe('C1: a request to Mercado Pago is not sent', () => {
    it.each([
        ['a string', URL_UNDER_TEST, 'GET'],
        ['a URL', new URL(URL_UNDER_TEST), 'GET'],
        ['a Request', new Request(URL_UNDER_TEST, { method: 'PUT' }), 'PUT']
    ] as const)('rejects %s and names method, host and path', async (_kind, input, method) => {
        const { transport, fetch: guarded } = simulated();

        const error = await guarded(input).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(RealMercadoPagoBlockedError);
        expect((error as Error).message).toContain(
            `${method} api.mercadopago.com/v1/payments/search`
        );
        expect((error as Error).message).toContain('@repo/payments/fake-server');
        expect((error as Error).message).toContain('allowRealMercadoPago()');
        expect(transport).not.toHaveBeenCalled();
        expect(assertNoBlockedMercadoPagoAttempts).toThrow(RealMercadoPagoBlockedError);
    });

    it('leaves query, headers, body and token out of both errors', async () => {
        const { fetch: guarded } = simulated();

        const rejected = await guarded(`${URL_UNDER_TEST}?access_token=secret-query`, {
            method: 'post',
            headers: { Authorization: 'Bearer secret-header' },
            body: 'secret-body'
        }).catch((caught: unknown) => (caught as Error).message);
        const reported = (() => {
            try {
                assertNoBlockedMercadoPagoAttempts();
                return '';
            } catch (error) {
                return (error as Error).message;
            }
        })();

        for (const message of [rejected, reported]) {
            expect(message).toContain('POST api.mercadopago.com/v1/payments/search');
            expect(message).not.toContain('secret');
            expect(message).not.toContain('access_token');
        }
    });

    it('is installed on the global fetch by the setup file', async () => {
        await expect(unsendable(URL_UNDER_TEST)).rejects.toBeInstanceOf(
            RealMercadoPagoBlockedError
        );
        expect(assertNoBlockedMercadoPagoAttempts).toThrow();
    });

    it('is what the real adapter sends through by default', () => {
        const provider = new MercadoPagoPaymentProvider({
            clock: createAdjustableClock({ start: new Date('2026-12-30T12:00:00.000Z') }),
            accessToken: 'test-token'
        });

        expect((provider as unknown as { readonly request: unknown }).request).toBe(
            globalThis.fetch
        );
    });
});

describe('C2: a swallowed error still fails the test', () => {
    let reported: readonly string[] = [];

    it.fails('fails although the code under test caught the rejection', async () => {
        onTestFinished(({ task }) => {
            reported = (task.result?.errors ?? []).map((error) => error.message);
        });
        await unsendable(URL_UNDER_TEST).catch(() => undefined);
    });

    it('reported the blocked request, and the next test starts clean', () => {
        expect(reported).toHaveLength(1);
        expect(reported[0]).toContain('GET api.mercadopago.com/v1/payments/search');
        expect(reported[0]).toContain('fails although the code under test caught the rejection');
        expect(assertNoBlockedMercadoPagoAttempts).not.toThrow();
    });
});

describe('C3: an explicit, scoped allowance', () => {
    it('lets the request reach the transport for this test', async () => {
        const { transport, fetch: guarded } = simulated();
        allowRealMercadoPago();

        await guarded(URL_UNDER_TEST);

        expect(transport).toHaveBeenCalledTimes(1);
        expect(assertNoBlockedMercadoPagoAttempts).not.toThrow();
    });

    it('is revoked when that test finishes', async () => {
        const { transport, fetch: guarded } = simulated();

        await expect(guarded(URL_UNDER_TEST)).rejects.toBeInstanceOf(RealMercadoPagoBlockedError);

        expect(transport).not.toHaveBeenCalled();
        expect(assertNoBlockedMercadoPagoAttempts).toThrow();
    });

    describe('from a beforeAll', () => {
        beforeAll(() => allowRealMercadoPago());
        // The setup file does this at the end of the file; here the suite ends first.
        afterAll(() => revokeFileWideMercadoPagoAllowance());

        it.each(['first', 'second'])('covers the %s test of the suite', async () => {
            const { transport, fetch: guarded } = simulated();

            await guarded(URL_UNDER_TEST);

            expect(transport).toHaveBeenCalledTimes(1);
        });
    });
});

describe('C4: everything else is untouched', () => {
    it('passes other hosts and relative inputs to the transport as given', async () => {
        const { transport, fetch: guarded } = simulated();
        const init = { method: 'POST' };

        await guarded('https://api.mercadopago.test/preapproval', init);
        await guarded('/relative');

        expect(transport.mock.calls).toEqual([
            ['https://api.mercadopago.test/preapproval', init],
            ['/relative', undefined]
        ]);
        expect(assertNoBlockedMercadoPagoAttempts).not.toThrow();
    });

    it('is restored after a test stubs fetch', async () => {
        const installed = globalThis.fetch;
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('stubbed'))
        );
        await expect((await fetch(URL_UNDER_TEST)).text()).resolves.toBe('stubbed');

        vi.unstubAllGlobals();

        expect(globalThis.fetch).toBe(installed);
        expect(assertNoBlockedMercadoPagoAttempts).not.toThrow();
    });
});
