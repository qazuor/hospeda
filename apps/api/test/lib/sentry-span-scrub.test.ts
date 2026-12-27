/**
 * @file sentry-span-scrub.test.ts
 * @description HOS-3870 (AC-F0-4.7): a secret carried in the request path must not
 * reach Sentry in a performance span either. Runs the REAL `initializeSentry` options
 * on the real SDK over a real HTTP request and reads the envelopes it would send;
 * only the transport is replaced.
 */
import { createServer, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { sentItems } = vi.hoisted(() => ({
    sentItems: [] as Array<{ readonly type: string; readonly payload: unknown }>
}));

vi.mock('@sentry/node', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@sentry/node')>();
    const init: typeof actual.init = (options) =>
        actual.init({
            ...options,
            transport: () => ({
                send: async (envelope) => {
                    for (const [header, payload] of envelope[1]) {
                        sentItems.push({ type: String(header.type), payload });
                    }
                    return {};
                },
                flush: async () => true
            })
        });
    return { ...actual, init };
});

import * as Sentry from '@sentry/node';
import { initializeSentry } from '../../src/lib/sentry';

const SECRET = 'made-up-path-secret';
const QUERY_VALUE = 'made-up-query-secret';
const ROUTE = '/api/v1/public/webhooks/brevo';

describe('spans carry no secret from the request path (HOS-3870)', () => {
    const server = createServer((_request, response) => response.end('ok'));

    beforeAll(async () => {
        initializeSentry({ dsn: 'https://public@o1.ingest.sentry.io/1', tracesSampleRate: 1 });
        await new Promise<void>((resolve) => server.listen(0, resolve));
        const { port } = server.address() as AddressInfo;

        await new Promise<void>((resolve) => {
            get(`http://localhost:${port}${ROUTE}/${SECRET}?token=${QUERY_VALUE}`, (response) => {
                response.resume();
                response.on('end', resolve);
            });
        });
        Sentry.startSpan(
            {
                name: `POST ${ROUTE}/${SECRET}`,
                attributes: { 'http.target': `${ROUTE}/${SECRET}?token=${QUERY_VALUE}` }
            },
            () => Sentry.startSpan({ name: 'child' }, () => undefined)
        );
        await Sentry.flush(2000);
    });

    afterAll(async () => {
        await Sentry.close(1000);
        await new Promise((resolve) => server.close(resolve));
    });

    it('scrubs the name and every attribute, keeping the rest of the route', () => {
        const spans = JSON.stringify(sentItems.filter(({ type }) => type === 'span'));

        // Anti-vacuity: the instrumented request and the manual span were both sent.
        expect(spans).toContain('"url.path"');
        expect(spans).toContain('"http.target"');
        expect(spans).toContain('"name":"child"');
        expect(spans).toContain(`POST ${ROUTE}/[redacted]`);
        expect(spans).not.toContain(SECRET);
        expect(spans).not.toContain(QUERY_VALUE);
    });
});
