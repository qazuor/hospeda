/**
 * A failure of ours reaches Sentry, once (HOS-3919, AC-F1-6.6). Counts what leaves the SDK.
 */

import {
    MutationObserver,
    type MutationObserverOptions,
    QueryObserver
} from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '@/lib/api/query-client';
import {
    ApiContractError,
    ApiError,
    getFriendlyErrorInfo,
    reportComponentError,
    reportError,
    showErrorToast
} from '@/lib/errors';
import { SENTRY_ENV, sentEvents, startSentry } from '../../helpers/sent-sentry-events';

vi.mock('@/env', () => ({ env: SENTRY_ENV }));
vi.mock('@sentry/react', async (importOriginal) => {
    const { keepSentEvents } = await import('../../helpers/sent-sentry-events');
    return keepSentEvents(importOriginal);
});

const apiError = (status: number, method = 'PATCH') =>
    new ApiError('Raw', {
        status,
        method,
        url: `https://api.example.test/api/v1/admin/events/${crypto.randomUUID()}`
    });

const mutate = (error: Error, options: Partial<MutationObserverOptions> = {}) =>
    new MutationObserver(createAdminQueryClient(), {
        ...options,
        mutationFn: () => Promise.reject(error)
    })
        .mutate()
        .catch(() => undefined);

const query = (error: Error, options: object = {}) =>
    createAdminQueryClient()
        .fetchQuery({
            queryKey: ['x'],
            queryFn: () => Promise.reject(error),
            ...options
        })
        .catch(() => undefined);

const titles = () => sentEvents.map((event) => event.exception?.values?.[0]?.value);

/** Reports arrive in order, so once the last one is there, nothing else is on its way. */
async function sentBefore(): Promise<(string | undefined)[]> {
    await mutate(apiError(599, 'DELETE'));
    const last = 'API 599 DELETE /api/v1/admin/events/:x';
    await vi.waitFor(() => expect(titles()).toContain(last));
    return titles().filter((title) => title !== last);
}

beforeEach(startSentry);

describe('what the query client reports', () => {
    it('reports an invalid response once with only schema field names and does not retry', async () => {
        const secret = 'customer@example.test';
        const error = new ApiContractError({
            path: `/api/v1/admin/events/${secret}?q=${secret}`,
            method: 'GET',
            status: 200,
            reason: 'INVALID',
            issues: [{ path: 'items.0.name', code: 'invalid_type' }]
        });
        error.message = secret;
        const queryFn = vi.fn(() => Promise.reject(error));
        await query(error, { queryFn, retryDelay: 0 });
        expect(queryFn).toHaveBeenCalledTimes(1);
        reportError({ error, context: { secret } });
        expect(await sentBefore()).toEqual(['API 200 GET /api/v1/admin/events/:x']);
        expect(sentEvents[0]?.extra?.contractIssues).toEqual([
            { field: 'items.0.name', check: 'invalid_type' }
        ]);
        expect(JSON.stringify(sentEvents[0])).not.toContain(secret);
    });

    it('shows an uncertain result and rereads active data without resending the action', async () => {
        const client = createAdminQueryClient();
        const read = vi.fn(async () => 'current');
        const observer = new QueryObserver(client, { queryKey: ['state'], queryFn: read });
        await client.fetchQuery(observer.options);
        const unsubscribe = observer.subscribe(() => undefined);
        const error = new ApiContractError({
            path: '/api/v1/admin/events',
            method: 'POST',
            status: 200,
            reason: 'EMPTY'
        });
        const send = vi.fn(() => Promise.reject(error));
        try {
            reportError({ error });
            await expect(new MutationObserver(client, { mutationFn: send }).mutate()).rejects.toBe(
                error
            );
            expect(send).toHaveBeenCalledTimes(1);
            await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
            expect(getFriendlyErrorInfo(error).description).toContain(
                'no pudimos leer el resultado'
            );
            expect(await sentBefore()).toEqual(['API 200 POST /api/v1/admin/events']);
        } finally {
            unsubscribe();
            client.clear();
        }
    });
    it.each([
        ['a query', query],
        ['an action', mutate]
    ])('should report once a 5xx of %s, grouped by its route', async (_name, run) => {
        await run(apiError(500));
        expect(await sentBefore()).toEqual(['API 500 PATCH /api/v1/admin/events/:x']);
        expect(sentEvents[0]?.fingerprint).toEqual(['API 500 PATCH /api/v1/admin/events/:x']);
    });

    it('should report once a query with no answer, after its retries', async () => {
        const queryFn = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
        await query(new Error('unused'), { queryFn, retry: 2, retryDelay: 1 });
        expect(queryFn).toHaveBeenCalledTimes(3);
        expect(await sentBefore()).toHaveLength(1);
        expect(titles()[0]).toMatch(/^Red/);
    });

    it('should report once an action with no answer', async () => {
        await mutate(new TypeError('Failed to fetch'));
        expect(await sentBefore()).toHaveLength(1);
    });

    it.each([400, 401, 403, 404, 409, 422, 429])('should not report a %s', async (status) => {
        await mutate(apiError(status));
        await query(apiError(status));
        showErrorToast({ error: apiError(status) });
        expect(await sentBefore()).toEqual([]);
    });

    it('should not report a cancelled request', async () => {
        const cancelled = () =>
            Object.assign(new TypeError('Failed to fetch'), { name: 'AbortError' });
        await mutate(cancelled());
        await query(cancelled(), { retry: false });
        expect(await sentBefore()).toEqual([]);
    });

    it('should report an action whose screen shows the error', async () => {
        await mutate(apiError(500), { meta: { errorNotice: 'silent' } });
        expect(await sentBefore()).toHaveLength(1);
    });

    it('should not report again the error a screen shows or an error screen catches', async () => {
        const error = apiError(500);
        await mutate(error, { onError: (failure) => showErrorToast({ error: failure }) });
        reportComponentError(error, undefined);
        expect(await sentBefore()).toHaveLength(1);
    });
});
