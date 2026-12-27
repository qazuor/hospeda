/**
 * @file sentry-secret-path-scrub.test.ts
 * @description HOS-2754: Sentry names server transactions after the concrete URL and
 * records it on spans, breadcrumbs and contexts. A Brevo webhook secret in the path
 * must be scrubbed from all of them before the event leaves the process.
 */
import type { Breadcrumb, Event } from '@sentry/node';
import { describe, expect, it } from 'vitest';
import {
    scrubSecretPathsFromBreadcrumb,
    scrubSecretPathsFromEvent,
    scrubSecretPathsFromSpan
} from '../../src/lib/sentry-secret-path-scrub';

const SECRET = 'brevo-path-secret-never-log-me-42';
const RAW_PATH = `/api/v1/public/webhooks/brevo/${SECRET}`;
const RAW_URL = `https://api.hospeda.com.ar${RAW_PATH}`;
const REDACTED_PATH = '/api/v1/public/webhooks/brevo/[redacted]';

describe('scrubSecretPathsFromEvent (HOS-2754)', () => {
    it('scrubs a transaction event: name, request, spans, contexts and breadcrumbs', () => {
        // Arrange
        const event = {
            type: 'transaction',
            transaction: `POST ${RAW_PATH}`,
            request: { url: RAW_URL, method: 'POST' },
            contexts: {
                trace: {
                    trace_id: 't',
                    span_id: 's',
                    data: { 'url.full': RAW_URL, 'http.target': RAW_PATH, 'http.status_code': 200 }
                },
                request: { method: 'POST', url: RAW_PATH }
            },
            spans: [
                {
                    span_id: 'a',
                    trace_id: 't',
                    start_timestamp: 0,
                    description: `POST ${RAW_PATH}`,
                    data: { 'url.path': RAW_PATH, 'db.rows': 3 }
                }
            ],
            breadcrumbs: [{ category: 'http', message: `POST ${RAW_URL}`, data: { url: RAW_URL } }]
        } as unknown as Event;

        // Act
        const scrubbed = scrubSecretPathsFromEvent(event);

        // Assert
        expect(JSON.stringify(scrubbed)).not.toContain(SECRET);
        expect(scrubbed.transaction).toBe(`POST ${REDACTED_PATH}`);
        expect(scrubbed.request?.url).toBe(`https://api.hospeda.com.ar${REDACTED_PATH}`);
        expect(scrubbed.spans?.[0]?.description).toBe(`POST ${REDACTED_PATH}`);
        expect(scrubbed.spans?.[0]?.data).toEqual({ 'url.path': REDACTED_PATH, 'db.rows': 3 });
        expect(scrubbed.contexts?.trace?.data).toEqual({
            'url.full': `https://api.hospeda.com.ar${REDACTED_PATH}`,
            'http.target': REDACTED_PATH,
            'http.status_code': 200
        });
        expect(scrubbed.contexts?.trace?.trace_id).toBe('t');
    });

    it('scrubs nested values: request headers, exception values, extra and tags', () => {
        // Arrange
        const event = {
            exception: { values: [{ type: 'Error', value: `failed on ${RAW_PATH}` }] },
            contexts: { request: { headers: { referer: RAW_URL, accept: 'application/json' } } },
            extra: { attempts: [{ url: RAW_URL }], count: 2 },
            tags: { route: RAW_PATH }
        } as unknown as Event;

        // Act
        const scrubbed = scrubSecretPathsFromEvent(event);

        // Assert
        expect(JSON.stringify(scrubbed)).not.toContain(SECRET);
        expect(scrubbed.exception?.values?.[0]?.value).toBe(`failed on ${REDACTED_PATH}`);
        expect(scrubbed.extra).toEqual({
            attempts: [{ url: `https://api.hospeda.com.ar${REDACTED_PATH}` }],
            count: 2
        });
    });

    it('scrubs the message of an error event', () => {
        const event = { message: `Caught error in POST ${RAW_PATH} [Error] boom` } as Event;

        expect(scrubSecretPathsFromEvent(event).message).toBe(
            `Caught error in POST ${REDACTED_PATH} [Error] boom`
        );
    });

    it('over-redacts rather than leak: a colon glued to the secret goes with it', () => {
        // `:` is legal inside a path segment, so it cannot end the match.
        const event = { message: `Caught error in POST ${RAW_PATH}: boom` } as Event;

        const message = scrubSecretPathsFromEvent(event).message;

        expect(message).toBe(`Caught error in POST ${REDACTED_PATH} boom`);
        expect(message).not.toContain(SECRET);
    });

    it('leaves an event without a secret route untouched', () => {
        const event = {
            transaction: 'GET /api/v1/public/accommodations/abc',
            request: { url: 'https://api.hospeda.com.ar/api/v1/public/accommodations/abc' }
        } as Event;

        const scrubbed = scrubSecretPathsFromEvent(structuredClone(event));

        expect(scrubbed).toEqual(event);
    });
});

describe('scrubSecretPathsFromBreadcrumb (HOS-2754)', () => {
    it('scrubs the message and the string data values', () => {
        const breadcrumb: Breadcrumb = {
            category: 'http',
            message: `POST ${RAW_URL}`,
            data: { url: RAW_URL, status_code: 200 }
        };

        const scrubbed = scrubSecretPathsFromBreadcrumb(breadcrumb);

        expect(scrubbed.message).toBe(`POST https://api.hospeda.com.ar${REDACTED_PATH}`);
        expect(scrubbed.data).toEqual({
            url: `https://api.hospeda.com.ar${REDACTED_PATH}`,
            status_code: 200
        });
    });
});

describe('private proposal queries in Sentry telemetry (HOS-3296)', () => {
    const PRIVATE_QUERY = 'ana%40hotel.com';
    const PROPOSALS = '/api/v1/admin/commercial-proposals';

    it('removes standalone query fields from events and breadcrumbs', () => {
        const event = scrubSecretPathsFromEvent({
            contexts: { request: { url: PROPOSALS, query: { q: PRIVATE_QUERY, page: '2' } } }
        } as unknown as Event);
        const breadcrumb = scrubSecretPathsFromBreadcrumb({
            category: 'http',
            data: { url: PROPOSALS, 'url.query': `q=${PRIVATE_QUERY}&page=2` }
        });

        expect(JSON.stringify([event, breadcrumb])).not.toContain(PRIVATE_QUERY);
    });

    it('scrubs streamed span names, URLs, and standalone query attributes', () => {
        const span = scrubSecretPathsFromSpan({
            name: `GET ${PROPOSALS}/?q=${PRIVATE_QUERY}`,
            attributes: {
                'url.full': `https://api.hospeda.com.ar${PROPOSALS}/?q=${PRIVATE_QUERY}`,
                'url.query': `q=${PRIVATE_QUERY}`,
                'http.query': `q=${PRIVATE_QUERY}`
            }
        } as unknown as Parameters<typeof scrubSecretPathsFromSpan>[0]);

        expect(JSON.stringify(span)).not.toContain(PRIVATE_QUERY);
        expect(span.name).toBe(`GET ${PROPOSALS}/?q=[redacted]`);
    });
});

describe('receipt credential in Sentry events (HOS-2765)', () => {
    const CREDENTIAL = 'RcptTok_synthetic-credential-0123456789abcdefg';

    it('is absent from an error event and a transaction event, wherever headers live', () => {
        const headers = { 'X-Receipt-Token': CREDENTIAL, accept: '*/*' };
        const error = {
            exception: { values: [{ type: 'Error', value: 'boom' }] },
            contexts: { request: { method: 'GET', headers } },
            extra: { headers: { 'x-receipt-token': CREDENTIAL } }
        } as unknown as Event;
        const transaction = {
            type: 'transaction',
            transaction: 'GET /api/v1/public/billing-subscription/receipts/:receiptId/pdf',
            request: { headers },
            contexts: { request: { headers } }
        } as unknown as Event;

        const scrubbed = [scrubSecretPathsFromEvent(error), scrubSecretPathsFromEvent(transaction)];

        for (const event of scrubbed) expect(JSON.stringify(event)).not.toContain(CREDENTIAL);
        expect(JSON.stringify(scrubbed[0])).toContain('[REDACTED]');
    });

    it('redacts the receipt id from the route path, so every receipt shares one bucket', () => {
        const id = '33333333-3333-4333-8333-333333333333';
        const event = scrubSecretPathsFromEvent({
            transaction: `GET /api/v1/public/billing-subscription/receipts/${id}/pdf`
        } as Event);
        expect(event.transaction).toBe(
            'GET /api/v1/public/billing-subscription/receipts/[redacted]/pdf'
        );
    });
});
