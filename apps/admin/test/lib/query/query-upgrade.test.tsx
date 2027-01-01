import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAdminQueryClient } from '@/lib/api/query-client';
import { ApiError } from '@/lib/errors';
import mobileManifest from '../../../../mobile/package.json';
import adminManifest from '../../../package.json';

const listKey = ['events', 'list', { page: 1 }] as const;

function setupClient() {
    const client = createAdminQueryClient();
    function wrapper({ children }: { readonly children: ReactNode }) {
        return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    return { client, wrapper };
}

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('Query upgrade (AC-F4-5.2)', () => {
    it('installs the same exactly pinned stable Query version in admin and mobile', () => {
        const dependency = '@tanstack/react-query';
        const pinnedVersion = adminManifest.dependencies[dependency];
        expect(pinnedVersion).toMatch(/^\d+\.\d+\.\d+$/);
        expect(mobileManifest.dependencies[dependency]).toBe(pinnedVersion);

        const appsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
        for (const app of ['admin', 'mobile']) {
            const requireFromApp = createRequire(resolve(appsDir, app, 'package.json'));
            expect(requireFromApp(`${dependency}/package.json`)).toMatchObject({
                version: pinnedVersion
            });
        }
    });

    it('loads a list after two network retries and refreshes fresh rows after a mutation', async () => {
        vi.useFakeTimers();
        const { client, wrapper } = setupClient();
        let rows = ['Walking tour'];
        const readList = vi
            .fn(async () => rows)
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockRejectedValueOnce(new TypeError('Failed to fetch'));

        const { result, unmount } = renderHook(
            () => {
                const { data, isPending, isStale } = useQuery({
                    queryKey: listKey,
                    queryFn: readList
                });
                const { mutateAsync } = useMutation({
                    mutationFn: async (name: string) => {
                        rows = [...rows, name];
                    },
                    onSuccess: () => client.invalidateQueries({ queryKey: ['events', 'list'] })
                });
                return { data, isPending, isStale, mutateAsync };
            },
            { wrapper }
        );

        try {
            expect(result.current.isPending).toBe(true);
            await act(async () => vi.advanceTimersByTimeAsync(3_010));
            expect(readList).toHaveBeenCalledTimes(3);
            expect(result.current.data).toEqual(['Walking tour']);
            expect(result.current.isStale).toBe(false);

            await act(async () => {
                await result.current.mutateAsync('Museum visit');
                await vi.advanceTimersByTimeAsync(10);
            });
            expect(readList).toHaveBeenCalledTimes(4);
            expect(result.current.data).toEqual(['Walking tour', 'Museum visit']);
        } finally {
            unmount();
            client.clear();
        }
    });

    it.each([429, 503])('surfaces HTTP %i without retrying the list', async (status) => {
        const { client, wrapper } = setupClient();
        const error = new ApiError('Request failed', { status });
        const readList = vi.fn().mockRejectedValueOnce(error).mockResolvedValue([]);
        const { result, unmount } = renderHook(
            () => useQuery({ queryKey: listKey, queryFn: readList }),
            { wrapper }
        );

        try {
            await waitFor(() => expect(result.current.error).toBe(error));
            expect(readList).toHaveBeenCalledTimes(1);
        } finally {
            unmount();
            client.clear();
        }
    });
});
