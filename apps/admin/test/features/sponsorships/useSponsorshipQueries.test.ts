/**
 * HOS-3954 / AC-F1-9.5 — approve, cancel and activate sponsorships work.
 *
 * The three status actions used to send `PATCH`, a method the API does not
 * register for `sponsorships`, `sponsorship-levels` or `sponsorship-packages`
 * (only `PUT` exists), so every action answered 405. They must use `PUT` with
 * ONLY the field that changes: the `Sponsorship*UpdateInputSchema` schemas are
 * `.partial()` over a default-stripped shape, so a one-field body validates and
 * completes nothing else.
 */

import {
    SponsorshipLevelUpdateInputSchema,
    SponsorshipPackageUpdateInputSchema,
    SponsorshipUpdateInputSchema
} from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    useToggleLevelActiveMutation,
    useTogglePackageActiveMutation,
    useUpdateSponsorshipStatusMutation
} from '@/features/sponsorships/hooks/useSponsorshipQueries';

const fetchApi = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', () => ({
    fetchApi
}));

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockResolvedValue({ data: { success: true, data: {} } });
});

function Wrapper({ children }: { readonly children: ReactNode }) {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    return createElement(QueryClientProvider, { client }, children);
}

describe('sponsorship status mutations (HOS-3954)', () => {
    it('updating a sponsorship status uses PUT with only sponsorshipStatus', async () => {
        const { result } = renderHook(() => useUpdateSponsorshipStatusMutation(), {
            wrapper: Wrapper
        });

        await act(async () => {
            result.current.mutate({ id: 'sp-1', sponsorshipStatus: 'active' });
        });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));

        expect(fetchApi).toHaveBeenCalledTimes(1);
        const call = fetchApi.mock.calls[0]?.[0] as {
            path: string;
            method: string;
            body: Record<string, unknown>;
        };
        expect(call.method).toBe('PUT');
        expect(call.path).toBe('/api/v1/admin/sponsorships/sp-1');
        expect(call.body).toEqual({ sponsorshipStatus: 'active' });
    });

    it('toggling a level uses PUT with only isActive', async () => {
        const { result } = renderHook(() => useToggleLevelActiveMutation(), {
            wrapper: Wrapper
        });

        await act(async () => {
            result.current.mutate({ id: 'lvl-1', isActive: true });
        });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));

        const call = fetchApi.mock.calls[0]?.[0] as {
            path: string;
            method: string;
            body: Record<string, unknown>;
        };
        expect(call.method).toBe('PUT');
        expect(call.path).toBe('/api/v1/admin/sponsorship-levels/lvl-1');
        expect(call.body).toEqual({ isActive: true });
    });

    it('toggling a package uses PUT with only isActive', async () => {
        const { result } = renderHook(() => useTogglePackageActiveMutation(), {
            wrapper: Wrapper
        });

        await act(async () => {
            result.current.mutate({ id: 'pkg-1', isActive: false });
        });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));

        const call = fetchApi.mock.calls[0]?.[0] as {
            path: string;
            method: string;
            body: Record<string, unknown>;
        };
        expect(call.method).toBe('PUT');
        expect(call.path).toBe('/api/v1/admin/sponsorship-packages/pkg-1');
        expect(call.body).toEqual({ isActive: false });
    });

    it('the partial update schemas accept a one-field body without completing defaults', () => {
        // Confirms the API contract the PUT bodies rely on: only the sent key
        // changes, no create-schema default leaks in (HOS-3954).
        expect(SponsorshipUpdateInputSchema.parse({ sponsorshipStatus: 'active' })).toEqual({
            sponsorshipStatus: 'active'
        });
        expect(SponsorshipLevelUpdateInputSchema.parse({ isActive: true })).toEqual({
            isActive: true
        });
        expect(SponsorshipPackageUpdateInputSchema.parse({ isActive: false })).toEqual({
            isActive: false
        });
    });
});
