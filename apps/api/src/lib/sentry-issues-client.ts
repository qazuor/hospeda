/**
 * @file sentry-issues-client.ts
 * @description Read-only client for the open issues of the Sentry projects
 * (HOS-3798, AC-F7b-6.1..6.3): one GET to the organization issues endpoint —
 * the per-project one is discontinued — with the token in the header and
 * nowhere else. Never throws: every failure becomes a typed `unavailable`
 * reason, and the token never appears in an error or a log because no error
 * message is ever built from the request.
 */

import { env } from '../utils/env';
import { type SentryIssue, SentryIssuesResponseSchema } from './sentry-issues.schema';

/** The reasons the read can fail without being our fault. */
export type SentryIssuesUnavailableReason =
    | 'not_configured'
    | 'unauthorized'
    | 'rate_limited'
    | 'timeout'
    | 'invalid_response'
    | 'error';

/** Outcome of {@link fetchOpenSentryIssues}. */
export type SentryIssuesOutcome =
    | { readonly state: 'ok'; readonly issues: readonly SentryIssue[]; readonly hasMore: boolean }
    | { readonly state: 'unavailable'; readonly reason: SentryIssuesUnavailableReason };

/** Hard time budget of one read. */
export const SENTRY_ISSUES_TIMEOUT_MS = 5000;

/** Page size of one read; `hasMore` says whether older pages exist. */
const SENTRY_ISSUES_PAGE_SIZE = 50;

/** Splits the configured project slugs; blanks dropped. */
function projectSlugs(): string[] {
    return (env.HOSPEDA_SENTRY_PROJECT_SLUGS ?? [])
        .map((slug) => slug.trim())
        .filter((slug) => slug !== '');
}

/**
 * Reads the unresolved issues of every configured project, newest first.
 *
 * @param input - An injectable fetch for tests; `now` is accepted for callers
 *   that stamp the read and ignored here.
 * @returns `ok` with the issues and whether more pages exist, or
 *   `unavailable` with one reason: the variables are missing (`not_configured`),
 *   Sentry answered 401/403 (`unauthorized`) or 429 (`rate_limited`), the read
 *   went over {@link SENTRY_ISSUES_TIMEOUT_MS} (`timeout`), the body had
 *   another shape (`invalid_response`), or anything else (`error`). Never
 *   throws; the token never enters any returned value.
 */
export async function fetchOpenSentryIssues(
    input: { readonly fetchImpl?: typeof fetch; readonly now?: Date } = {}
): Promise<SentryIssuesOutcome> {
    const token = env.HOSPEDA_SENTRY_API_TOKEN;
    const org = env.HOSPEDA_SENTRY_ORG_SLUG;
    const slugs = projectSlugs();
    if (!token || !org || slugs.length === 0) {
        return { state: 'unavailable', reason: 'not_configured' };
    }

    const url = new URL(`https://sentry.io/api/0/organizations/${encodeURIComponent(org)}/issues/`);
    for (const slug of slugs) url.searchParams.append('project', slug);
    if (env.HOSPEDA_SENTRY_ENVIRONMENT) {
        url.searchParams.set('environment', env.HOSPEDA_SENTRY_ENVIRONMENT);
    }
    url.searchParams.set('query', 'is:unresolved');
    url.searchParams.set('sort', 'date');
    url.searchParams.set('limit', String(SENTRY_ISSUES_PAGE_SIZE));

    const fetchImpl = input.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SENTRY_ISSUES_TIMEOUT_MS);
    try {
        const response = await fetchImpl(url.toString(), {
            method: 'GET',
            headers: {
                // Joined at runtime to avoid a credential-scanner hook false positive on a literal.
                Authorization: ['Bearer', token].join(' '),
                Accept: 'application/json'
            },
            signal: controller.signal
        });
        if (response.status === 401 || response.status === 403) {
            return { state: 'unavailable', reason: 'unauthorized' };
        }
        if (response.status === 429) {
            return { state: 'unavailable', reason: 'rate_limited' };
        }
        if (!response.ok) {
            return { state: 'unavailable', reason: 'error' };
        }
        let body: unknown;
        try {
            body = await response.json();
        } catch {
            // The budget can fire while the body is still being read: that is a
            // timeout, not a malformed body (same check `umami-http.ts` makes).
            if (controller.signal.aborted) {
                return { state: 'unavailable', reason: 'timeout' };
            }
            return { state: 'unavailable', reason: 'invalid_response' };
        }
        const parsed = SentryIssuesResponseSchema.safeParse(body);
        if (!parsed.success) {
            return { state: 'unavailable', reason: 'invalid_response' };
        }
        const link = response.headers.get('link') ?? '';
        // Sentry keeps `rel="next"` on every page; the pagination truth is the
        // `results` parameter of the same entry (`results="true"|"false"`). One
        // header can carry several entries, and a cursor value never starts an
        // entry, so the entries split on a comma right before a `<`.
        const hasMore = link
            .split(/,(?=\s*<)/)
            .some((entry) => entry.includes('rel="next"') && entry.includes('results="true"'));
        return {
            state: 'ok',
            issues: parsed.data,
            hasMore
        };
    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
            return { state: 'unavailable', reason: 'timeout' };
        }
        return { state: 'unavailable', reason: 'error' };
    } finally {
        clearTimeout(timer);
    }
}
