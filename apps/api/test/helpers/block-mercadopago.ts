/**
 * @file block-mercadopago.ts
 * @description Keeps API tests from talking to the real Mercado Pago.
 *
 * `installMercadoPagoBlock` wraps `globalThis.fetch` and rejects every request
 * to a Mercado Pago or Mercado Libre host. Each rejected attempt is also
 * recorded, so `assertNoBlockedMercadoPagoAttempts` can fail the test even when
 * the code under test swallowed the rejection (a cron, a webhook).
 * `block-mercadopago.setup.ts` wires both into every vitest config of the app.
 *
 * Only `globalThis.fetch` is covered. `node:http`/`node:https`, a direct
 * `undici` import and child processes are not seen.
 */

import { expect, onTestFinished } from 'vitest';

/** `mercadopago.com`, its country domains and their subdomains; never a look-alike. */
const BLOCKED_HOST =
    /(^|\.)(mercadopago|mercadolibre|mercadolivre)\.(com(\.[a-z]{2})?|cl|co\.[a-z]{2})$/;

const STATE_KEY = Symbol.for('hospeda.api-tests.mercadopago-block');

interface BlockState {
    /** Rejected attempts not reported yet. */
    attempts: string[];
    /** Set by `allowRealMercadoPago` inside a test. */
    allowedForTest: boolean;
    /** Set by `allowRealMercadoPago` outside a test (module scope, `beforeAll`). */
    allowedForFile: boolean;
}

// Kept on `globalThis` so the setup file and a test file share one state even
// when they get separate instances of this module.
const holder = globalThis as { [STATE_KEY]?: BlockState };
const state: BlockState = holder[STATE_KEY] ?? {
    attempts: [],
    allowedForTest: false,
    allowedForFile: false
};
holder[STATE_KEY] = state;

/** A test tried to reach the real Mercado Pago. */
export class RealMercadoPagoBlockedError extends Error {
    override readonly name = 'RealMercadoPagoBlockedError';
}

/**
 * Tells whether a host belongs to Mercado Pago or Mercado Libre.
 *
 * @param input.hostname - Host name, without port
 * @returns `{ blocked }`
 */
export function isMercadoPagoHost({ hostname }: { readonly hostname: string }): {
    readonly blocked: boolean;
} {
    return { blocked: BLOCKED_HOST.test(hostname.toLowerCase().replace(/\.$/, '')) };
}

/** Method and URL of a `fetch` call, or `undefined` when the URL is not absolute. */
function describeRequest(
    input: Parameters<typeof globalThis.fetch>[0],
    init: Parameters<typeof globalThis.fetch>[1]
): { readonly method: string; readonly url: URL } | undefined {
    const request = typeof input === 'object' && 'url' in input ? input : undefined;
    try {
        return {
            method: (init?.method ?? request?.method ?? 'GET').toUpperCase(),
            url: new URL(request ? request.url : String(input))
        };
    } catch {
        return undefined;
    }
}

/**
 * Wraps a transport so Mercado Pago requests are rejected and recorded.
 *
 * @param input.transport - Where every other request goes
 * @returns `{ fetch }`, the guarded transport
 */
export function createMercadoPagoBlockingFetch({
    transport
}: {
    readonly transport: typeof globalThis.fetch;
}): { readonly fetch: typeof globalThis.fetch } {
    const guarded: typeof globalThis.fetch = (input, init) => {
        const request = describeRequest(input, init);
        const allowed = state.allowedForTest || state.allowedForFile;
        if (!request || allowed || !isMercadoPagoHost(request.url).blocked) {
            return transport(input, init);
        }
        // Method, host and path only: the query, headers and body may carry credentials.
        const target = `${request.method} ${request.url.hostname}${request.url.pathname}`;
        const testName = expect.getState().currentTestName;
        state.attempts.push(testName ? `${target} (during "${testName}")` : target);
        return Promise.reject(
            new RealMercadoPagoBlockedError(
                `Blocked a request to the real Mercado Pago: ${target}. ` +
                    'API tests must use the fake: FakePaymentProvider from @repo/payments/fake, ' +
                    'or startFakeProviderServer from @repo/payments/fake-server as the base URL. ' +
                    'To use the sandbox on purpose, call allowRealMercadoPago() from ' +
                    'test/helpers/block-mercadopago in the test.'
            )
        );
    };
    return { fetch: guarded };
}

/** Replaces `globalThis.fetch` with the guarded one. */
export function installMercadoPagoBlock(): void {
    globalThis.fetch = createMercadoPagoBlockingFetch({
        transport: globalThis.fetch.bind(globalThis)
    }).fetch;
}

/**
 * Lets real Mercado Pago requests through, for a test that uses the sandbox on purpose.
 *
 * Called inside a test or `beforeEach`, it lasts until that test finishes. Called at
 * module scope or in `beforeAll`, it lasts until the file finishes.
 */
export function allowRealMercadoPago(): void {
    try {
        onTestFinished(() => {
            state.allowedForTest = false;
        });
        state.allowedForTest = true;
    } catch {
        // `onTestFinished` throws outside a test.
        state.allowedForFile = true;
    }
}

/** Ends a file-wide allowance. The setup file calls it after each test file. */
export function revokeFileWideMercadoPagoAllowance(): void {
    state.allowedForFile = false;
}

/**
 * Fails when a request was blocked since the last call, and forgets those attempts.
 *
 * @throws {RealMercadoPagoBlockedError} Listing every blocked attempt
 */
export function assertNoBlockedMercadoPagoAttempts(): void {
    const attempts = state.attempts.splice(0);
    if (attempts.length === 0) return;
    throw new RealMercadoPagoBlockedError(
        `This test tried to reach the real Mercado Pago (${attempts.length} blocked): ` +
            `${[...new Set(attempts)].join('; ')}. The code may have caught the error. ` +
            'Use the fake (@repo/payments/fake, @repo/payments/fake-server), or call ' +
            'allowRealMercadoPago() if the sandbox is intended.'
    );
}
