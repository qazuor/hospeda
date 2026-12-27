/**
 * @file sentry-issues-client.test.ts
 * @description HOS-3798 (AC-F7b-6.1/6.2/6.3): the open-issues read answers ok with the
 * issues and whether more pages exist; 401, 429, a timeout, a body of another shape and
 * missing variables become typed `unavailable` reasons; and the token never appears in
 * any returned value or log. Sentry is never really called: the fetch is injected.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks } = vi.hoisted(() => ({
    mocks: {
        env: {
            HOSPEDA_SENTRY_API_TOKEN: 'sntryu_test-token-value' as string | undefined,
            HOSPEDA_SENTRY_ORG_SLUG: 'hospeda' as string | undefined,
            HOSPEDA_SENTRY_PROJECT_SLUGS: ['hospeda-api', 'hospeda-web', 'hospeda-admin'] as
                | string[]
                | undefined,
            HOSPEDA_SENTRY_ENVIRONMENT: 'staging' as 'production' | 'staging' | undefined
        },
        logWarn: vi.fn(),
        logError: vi.fn()
    }
}));

vi.mock('../../src/utils/env', () => ({ env: mocks.env }));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { warn: mocks.logWarn, error: mocks.logError, info: vi.fn(), debug: vi.fn() }
}));

import {
    fetchOpenSentryIssues,
    SENTRY_ISSUES_TIMEOUT_MS
} from '../../src/lib/sentry-issues-client';

const TOKEN = 'sntryu_test-token-value';

/** A minimal issue body with the count as text, the way the API sends it. */
function issueBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: '1',
        shortId: 'HOS-1',
        title: 'Error: boundary',
        culprit: 'app.js',
        level: 'error',
        count: '42',
        userCount: '7',
        firstSeen: '2026-12-01T00:00:00Z',
        lastSeen: '2026-12-20T00:00:00Z',
        permalink: 'https://sentry.io/organizations/hospeda/issues/1/',
        project: { slug: 'hospeda-api' },
        ...overrides
    };
}

/** A JSON response with optional headers. */
function jsonRes(body: unknown, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json', ...headers }
    });
}

const requests: Array<{ url: string; init?: RequestInit }> = [];
const recordingFetch = (async (url: string | URL, init?: RequestInit): Promise<Response> => {
    requests.push({ url: url.toString(), init });
    return jsonRes([issueBody()]);
}) as unknown as typeof fetch;

beforeEach(() => {
    requests.length = 0;
    mocks.env.HOSPEDA_SENTRY_API_TOKEN = TOKEN;
    mocks.env.HOSPEDA_SENTRY_ORG_SLUG = 'hospeda';
    mocks.env.HOSPEDA_SENTRY_PROJECT_SLUGS = ['hospeda-api', 'hospeda-web', 'hospeda-admin'];
    mocks.env.HOSPEDA_SENTRY_ENVIRONMENT = 'staging';
    mocks.logWarn.mockClear();
    mocks.logError.mockClear();
});

describe('fetchOpenSentryIssues, AC-F7b-6.1: the happy path', () => {
    it('reads the organization issues of every project, newest first, and reports more pages', async () => {
        // Act
        const outcome = await fetchOpenSentryIssues({
            fetchImpl: recordingFetch,
            now: new Date('2026-12-27T00:00:00Z')
        });

        // Assert: the endpoint is the organization one, with the project repeated.
        expect(outcome.state).toBe('ok');
        if (outcome.state !== 'ok') return;
        expect(outcome.issues).toHaveLength(1);
        expect(outcome.issues[0]?.count).toBe(42);
        expect(outcome.issues[0]?.project.slug).toBe('hospeda-api');
        const [request] = requests;
        expect(request?.url).toContain('/api/0/organizations/hospeda/issues/');
        expect(request?.url).toContain('project=hospeda-api');
        expect(request?.url).toContain('project=hospeda-web');
        expect(request?.url).toContain('project=hospeda-admin');
        expect(request?.url).toContain('environment=staging');
        expect(request?.url).toContain('query=is%3Aunresolved');
        expect(request?.url).toContain('sort=date');
        expect(request?.url).toContain('limit=50');
    });

    it('hasMore follows the Link header', async () => {
        // Arrange
        const linkFetch = (async (): Promise<Response> =>
            jsonRes([issueBody()], {
                link: '<https://sentry.io/api/0/organizations/hospeda/issues/?cursor=2>; rel="next"; results="true"'
            })) as unknown as typeof fetch;

        // Act
        const outcome = await fetchOpenSentryIssues({ fetchImpl: linkFetch });

        // Assert
        expect(outcome.state).toBe('ok');
        if (outcome.state !== 'ok') return;
        expect(outcome.hasMore).toBe(true);
    });

    it('the last page answers hasMore false: Sentry keeps rel="next" and the truth is in results', async () => {
        // Arrange: the header of a real last page — `rel="next"` is always there;
        // the pagination truth is the `results` parameter of the same entry.
        const lastPageFetch = (async (): Promise<Response> =>
            jsonRes([issueBody()], {
                link: '<https://sentry.io/api/0/organizations/hospeda/issues/?cursor=100:0:1>; rel="next"; results="false"'
            })) as unknown as typeof fetch;

        // Act
        const outcome = await fetchOpenSentryIssues({ fetchImpl: lastPageFetch });

        // Assert
        expect(outcome.state).toBe('ok');
        if (outcome.state !== 'ok') return;
        expect(outcome.hasMore).toBe(false);
    });

    it('several entries in one Link header: only an entry with rel="next" AND results="true" means more', async () => {
        // Arrange
        const mixedFetch = (async (): Promise<Response> =>
            jsonRes([issueBody()], {
                link:
                    '<https://sentry.io/api/0/organizations/hospeda/issues/?cursor=1:0:0>; rel="previous"; results="true", ' +
                    '<https://sentry.io/api/0/organizations/hospeda/issues/?cursor=2:0:1>; rel="next"; results="true"'
            })) as unknown as typeof fetch;
        const noNextFetch = (async (): Promise<Response> =>
            jsonRes([issueBody()], {
                link:
                    '<https://sentry.io/api/0/organizations/hospeda/issues/?cursor=1:0:0>; rel="previous"; results="true", ' +
                    '<https://sentry.io/api/0/organizations/hospeda/issues/?cursor=2:0:1>; rel="next"; results="false"'
            })) as unknown as typeof fetch;

        // Act
        const withNext = await fetchOpenSentryIssues({ fetchImpl: mixedFetch });
        const withoutNext = await fetchOpenSentryIssues({ fetchImpl: noNextFetch });

        // Assert
        expect(withNext.state).toBe('ok');
        expect(withoutNext.state).toBe('ok');
        if (withNext.state !== 'ok' || withoutNext.state !== 'ok') return;
        expect(withNext.hasMore).toBe(true);
        expect(withoutNext.hasMore).toBe(false);
    });
});

describe('AC-F7b-6.3: every failure is a typed unavailable reason', () => {
    it('a missing variable answers not_configured without calling Sentry', async () => {
        // Arrange
        mocks.env.HOSPEDA_SENTRY_API_TOKEN = undefined;

        // Act
        const outcome = await fetchOpenSentryIssues({ fetchImpl: recordingFetch });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'not_configured' });
        expect(requests).toHaveLength(0);
    });

    it('a missing organization or project list answers not_configured too', async () => {
        // Arrange
        mocks.env.HOSPEDA_SENTRY_ORG_SLUG = undefined;
        const withoutOrg = await fetchOpenSentryIssues({ fetchImpl: recordingFetch });
        mocks.env.HOSPEDA_SENTRY_ORG_SLUG = 'hospeda';
        mocks.env.HOSPEDA_SENTRY_PROJECT_SLUGS = [];
        const withoutProjects = await fetchOpenSentryIssues({ fetchImpl: recordingFetch });

        // Assert
        expect(withoutOrg).toEqual({ state: 'unavailable', reason: 'not_configured' });
        expect(withoutProjects).toEqual({ state: 'unavailable', reason: 'not_configured' });
        expect(requests).toHaveLength(0);
    });

    it('a 401 answers unauthorized', async () => {
        // Act
        const outcome = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                new Response('{"detail": "x"}', { status: 401 })) as unknown as typeof fetch
        });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'unauthorized' });
    });

    it('a 429 answers rate_limited', async () => {
        // Act
        const outcome = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                new Response('{"detail": "x"}', { status: 429 })) as unknown as typeof fetch
        });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'rate_limited' });
    });

    it('an abort within the budget answers timeout', async () => {
        // Arrange: the injected fetch behaves like undici when the signal fires.
        const abortingFetch = ((_url: string | URL, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener('abort', () => {
                    const error = new Error('This operation was aborted');
                    error.name = 'AbortError';
                    reject(error);
                });
            })) as unknown as typeof fetch;

        // Act
        const startedAt = Date.now();
        const outcome = await fetchOpenSentryIssues({ fetchImpl: abortingFetch });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'timeout' });
        expect(Date.now() - startedAt).toBeLessThan(SENTRY_ISSUES_TIMEOUT_MS + 1000);
    });

    it('a body of another shape answers invalid_response', async () => {
        // Act
        const notAnArray = await fetchOpenSentryIssues({
            fetchImpl: (async () => jsonRes({ detail: 'not a list' })) as unknown as typeof fetch
        });
        const badPermalink = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                jsonRes([
                    issueBody({ permalink: 'http://evil.example/issues/1/' })
                ])) as unknown as typeof fetch
        });
        const badCount = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                jsonRes([issueBody({ count: 'many' })])) as unknown as typeof fetch
        });

        // Assert
        expect(notAnArray).toEqual({ state: 'unavailable', reason: 'invalid_response' });
        expect(badPermalink).toEqual({ state: 'unavailable', reason: 'invalid_response' });
        expect(badCount).toEqual({ state: 'unavailable', reason: 'invalid_response' });
    });

    it('an abort while the body is being read answers timeout, not invalid_response', async () => {
        // Arrange: the headers arrive, but the read of the body is still pending
        // when the budget fires — the way a stalled Sentry response times out.
        const stalledBodyFetch = ((_url: string | URL, init?: RequestInit): Promise<Response> =>
            Promise.resolve(
                new Response(
                    new ReadableStream<Uint8Array>({
                        start(controller) {
                            init?.signal?.addEventListener('abort', () => {
                                const error = new Error('This operation was aborted');
                                error.name = 'AbortError';
                                controller.error(error);
                            });
                        }
                    }),
                    { status: 200, headers: { 'content-type': 'application/json' } }
                )
            )) as unknown as typeof fetch;

        // Act
        const outcome = await fetchOpenSentryIssues({ fetchImpl: stalledBodyFetch });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'timeout' });
    });

    it('a null culprit drops nothing: the issue survives with its culprit null', async () => {
        // Act: the API documents culprit as nullable; a list where one issue
        // carries a null must not lose the whole page (revision 1, M5).
        const outcome = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                jsonRes([issueBody({ culprit: null })])) as unknown as typeof fetch
        });

        // Assert
        expect(outcome.state).toBe('ok');
        if (outcome.state !== 'ok') return;
        expect(outcome.issues).toHaveLength(1);
        expect(outcome.issues[0]?.culprit).toBeNull();
    });

    it('a network failure answers error', async () => {
        // Act
        const outcome = await fetchOpenSentryIssues({
            fetchImpl: (async () => {
                throw new Error('socket hang up');
            }) as unknown as typeof fetch
        });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'error' });
    });

    it('a 500 answers error', async () => {
        // Act
        const outcome = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                new Response('boom', { status: 500 })) as unknown as typeof fetch
        });

        // Assert
        expect(outcome).toEqual({ state: 'unavailable', reason: 'error' });
    });
});

describe('AC-F7b-6.2: the token never leaks', () => {
    it('the token is sent in the header and appears nowhere in the outcome or a log', async () => {
        // Act
        const outcome = await fetchOpenSentryIssues({ fetchImpl: recordingFetch });
        const unauthorized = await fetchOpenSentryIssues({
            fetchImpl: (async () =>
                new Response('{"detail": "x"}', { status: 401 })) as unknown as typeof fetch
        });

        // Assert: the request carried it, the answers never do.
        expect(requests[0]?.init?.headers).toMatchObject({
            Authorization: `Bearer ${TOKEN}`
        });
        const printed = JSON.stringify([outcome, unauthorized]);
        expect(printed).not.toContain(TOKEN);
        expect(mocks.logWarn).not.toHaveBeenCalled();
        expect(mocks.logError).not.toHaveBeenCalled();
    });
});
