/**
 * What a person searches for does not reach Sentry from the API (HOS-4222,
 * AC-F6-4.7): not in the address, the query, a breadcrumb or a span.
 */

import type { ErrorEvent } from '@sentry/node';
import { describe, expect, it } from 'vitest';
import { applyBeforeSend } from '../../src/lib/sentry';
import {
    scrubSecretPathsFromBreadcrumb,
    scrubSecretPathsFromSpan
} from '../../src/lib/sentry-secret-path-scrub';

const EMAIL = 'ana.perez@example.com';
const QUERY = `page=1&search=${encodeURIComponent(EMAIL)}`;
const URL_WITH_SEARCH = `https://api.test/api/v1/admin/users?${QUERY}`;

describe('searched text in Sentry payloads (HOS-4222)', () => {
    it('leaves an error event without it', () => {
        const event = applyBeforeSend({
            type: undefined,
            message: `Failed GET ${URL_WITH_SEARCH}`,
            transaction: `GET /api/v1/admin/users?${QUERY}`,
            request: { url: URL_WITH_SEARCH, query_string: QUERY },
            contexts: { request: { url: URL_WITH_SEARCH, query: QUERY } },
            extra: { url: URL_WITH_SEARCH, query: `q=${EMAIL}&guestEmail=${EMAIL}` },
            breadcrumbs: [{ category: 'http', data: { url: URL_WITH_SEARCH, 'http.query': QUERY } }]
        } as ErrorEvent);

        expect(event).not.toBeNull();
        expect(JSON.stringify(event)).not.toContain('ana.perez');
        expect(event?.message).toContain('page=1&search=[oculto]');
    });

    it('leaves breadcrumbs and spans without it', () => {
        const breadcrumb = scrubSecretPathsFromBreadcrumb({
            category: 'http',
            data: { url: URL_WITH_SEARCH }
        });
        const span = scrubSecretPathsFromSpan({
            name: `GET ${URL_WITH_SEARCH}`,
            attributes: { 'url.full': URL_WITH_SEARCH, 'url.query': `?${QUERY}` }
        } as unknown as Parameters<typeof scrubSecretPathsFromSpan>[0]);

        expect(JSON.stringify([breadcrumb, span])).not.toContain('ana.perez');
        expect(JSON.stringify([breadcrumb, span])).toContain('[oculto]');
    });
});
