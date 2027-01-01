import { env } from '../utils/env';
import type { SentryIssue } from './sentry-issues.schema';
import { fetchOpenSentryIssues, type SentryIssuesOutcome } from './sentry-issues-client';

const SUCCESS_TTL_MS = 60_000;
const FAILURE_TTL_MS = 30_000;
const PAGE_SIZE = 50;
const RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type SuccessfulRead = { readonly issues: readonly SentryIssue[]; readonly fetchedAt: string };
type CachedRead = {
    readonly fetchedAt: string;
    readonly issues: readonly SentryIssue[];
    readonly totals: readonly { readonly project: string; readonly open: number }[];
    readonly hasMore: boolean;
    readonly lastGood: SuccessfulRead | null;
} & (
    | Pick<Extract<SentryIssuesOutcome, { state: 'unavailable' }>, 'state' | 'reason'>
    | { readonly state: 'ok' }
);

let cached: { readonly value: CachedRead; readonly expiresAt: number } | undefined;
let inFlight: Promise<CachedRead> | undefined;
let lastGood: SuccessfulRead | null = null;

async function safeRead(): Promise<SentryIssuesOutcome> {
    try {
        const result = await fetchOpenSentryIssues();
        const token = env.HOSPEDA_SENTRY_API_TOKEN;
        if (
            result.state === 'ok' &&
            result.issues.some(
                (issue) =>
                    !Number.isFinite(Date.parse(issue.lastSeen)) ||
                    (token && JSON.stringify(issue).includes(token))
            )
        )
            return { state: 'unavailable', reason: 'invalid_response' };
        return result;
    } catch {
        return { state: 'unavailable', reason: 'error' };
    }
}

async function refresh(clock: { readonly now: () => Date }): Promise<CachedRead> {
    const result = await safeRead();
    const now = clock.now();
    const fetchedAt = now.toISOString();
    let value: CachedRead;
    if (result.state === 'ok') {
        const cutoff = now.getTime() - RECENT_WINDOW_MS;
        const recent = result.issues.filter((issue) => Date.parse(issue.lastSeen) >= cutoff);
        const issues = recent
            .sort((left, right) => Date.parse(right.lastSeen) - Date.parse(left.lastSeen))
            .slice(0, PAGE_SIZE);
        const counts = new Map<string, number>();
        const token = env.HOSPEDA_SENTRY_API_TOKEN;
        for (const slug of env.HOSPEDA_SENTRY_PROJECT_SLUGS ?? []) {
            const project = slug.trim();
            if (project && !(token && project.includes(token))) counts.set(project, 0);
        }
        for (const { project } of issues)
            counts.set(project.slug, (counts.get(project.slug) ?? 0) + 1);
        const totals = [...counts].map(([project, open]) => ({ project, open }));
        lastGood = { issues, fetchedAt };
        value = {
            state: 'ok',
            issues,
            totals,
            hasMore:
                recent.length > PAGE_SIZE ||
                (result.hasMore && recent.length === result.issues.length),
            fetchedAt,
            lastGood
        };
    } else {
        value = { ...result, issues: [], totals: [], hasMore: false, fetchedAt, lastGood };
    }
    cached = {
        value,
        expiresAt: now.getTime() + (result.state === 'ok' ? SUCCESS_TTL_MS : FAILURE_TTL_MS)
    };
    return value;
}

/** Reads the shared process cache, coalescing refreshes and retaining the last success. */
export function readCachedSentryIssues(clock: { readonly now: () => Date }): Promise<CachedRead> {
    if (cached && clock.now().getTime() < cached.expiresAt) return Promise.resolve(cached.value);
    inFlight ??= refresh(clock).finally(() => {
        inFlight = undefined;
    });
    return inFlight;
}
