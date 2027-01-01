/**
 * An action that fails is never silent (HOS-3907, AC-F1-6.4 and AC-F1-6.5).
 */

import {
    MutationObserver,
    type MutationObserverOptions,
    QueryObserver
} from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '@/lib/api/query-client';
import { ApiError } from '@/lib/errors';
import { setToastFunction } from '@/lib/errors/toast-error';

const toast = vi.fn();

const apiError = (status: number, body?: unknown) => new ApiError('Raw', { status, body });

/** Runs an action that fails, as `mutate()` of a screen does. */
const fail = (
    error: Error,
    meta?: MutationObserverOptions['meta'],
    client = createAdminQueryClient()
): Promise<void> =>
    new MutationObserver(client, { mutationFn: () => Promise.reject(error), meta }).mutate().then(
        () => undefined,
        () => undefined
    );

beforeEach(() => {
    toast.mockReset();
    setToastFunction(toast);
});

describe('createAdminQueryClient', () => {
    it('should raise one notice for an action that declares nothing', async () => {
        await fail(apiError(409));
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast.mock.calls[0]?.[0]).toMatchObject({
            description: 'Otra persona cambió esto o ya existe. Recargá y probá de nuevo.',
            variant: 'destructive'
        });
    });

    it('should stay quiet when the screen shows the error', async () => {
        await fail(apiError(409), { errorNotice: 'silent' });
        expect(toast).not.toHaveBeenCalled();
    });

    it('should notify only the undeclared one when two actions fail together', async () => {
        const client = createAdminQueryClient();
        await Promise.all([
            fail(apiError(409), { errorNotice: 'silent' }, client),
            fail(apiError(403), undefined, client)
        ]);
        expect(toast).toHaveBeenCalledTimes(1);
        expect(toast.mock.calls[0]?.[0].description).toBe('No tenés permiso para hacer esto.');
    });

    it('should notify a validation error with details that nobody declared', async () => {
        await fail(
            apiError(422, {
                error: { code: 'VALIDATION_ERROR', details: [{ field: 'name', message: 'x' }] }
            })
        );
        expect(toast).toHaveBeenCalledTimes(1);
    });

    it('should not notify a cancelled action', async () => {
        await fail(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
        expect(toast).not.toHaveBeenCalled();
    });

    it('should not notify on the server', async () => {
        vi.stubGlobal('window', undefined);
        try {
            await fail(apiError(409));
        } finally {
            vi.unstubAllGlobals();
        }
        expect(toast).not.toHaveBeenCalled();
    });

    it('should not notify a query, whose screen has its own error state', async () => {
        const client = createAdminQueryClient();
        const query = new QueryObserver(client, {
            queryKey: ['x'],
            queryFn: () => Promise.reject(apiError(500))
        });
        const stop = query.subscribe(() => undefined);
        await vi.waitFor(() => expect(query.getCurrentResult().isError).toBe(true));
        stop();
        expect(toast).not.toHaveBeenCalled();
    });

    it('should keep the options of the panel and give each caller its own cache', () => {
        const client = createAdminQueryClient();
        const { queries, mutations } = client.getDefaultOptions();
        const retry = queries?.retry as (count: number, error: Error) => boolean;
        expect(queries).toMatchObject({
            staleTime: 300_000,
            gcTime: 1_800_000,
            refetchOnWindowFocus: false
        });
        expect(mutations?.retry).toBe(false);
        expect(retry(0, apiError(500))).toBe(false);
        expect(retry(1, new TypeError('Failed to fetch'))).toBe(true);
        expect(retry(2, new TypeError('Failed to fetch'))).toBe(false);
        expect(createAdminQueryClient().getQueryCache()).not.toBe(client.getQueryCache());
    });
});
