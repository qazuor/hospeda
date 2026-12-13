/**
 * @file hooks.test.tsx
 * Path builder, API-error reader and the resolve mutation of the WhatsApp link
 * review feature: a success and a 409 refetch the list AND the detail; a 500
 * does not.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import {
    buildWhatsAppLinkReviewPath,
    readWhatsAppLinkReviewError,
    useResolveWhatsAppLinkReviewMutation,
    WHATSAPP_LINK_REVIEW_DETAIL_QUERY_KEY,
    WHATSAPP_LINK_REVIEWS_QUERY_KEY
} from '../hooks';

const mocks = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: mocks.fetchApi }));

beforeEach(() => vi.clearAllMocks());

describe('buildWhatsAppLinkReviewPath', () => {
    it('builds the list, detail and resolution paths', () => {
        expect(buildWhatsAppLinkReviewPath()).toBe('/api/v1/admin/whatsapp-assistant/link-reviews');
        expect(buildWhatsAppLinkReviewPath({ id: 'r1' })).toBe(
            '/api/v1/admin/whatsapp-assistant/link-reviews/r1'
        );
        expect(buildWhatsAppLinkReviewPath({ id: 'r1', resolution: 'revoke' })).toBe(
            '/api/v1/admin/whatsapp-assistant/link-reviews/r1/revoke'
        );
        expect(buildWhatsAppLinkReviewPath({ id: 'r1', resolution: 'reject' })).toBe(
            '/api/v1/admin/whatsapp-assistant/link-reviews/r1/reject'
        );
    });
});

describe('readWhatsAppLinkReviewError', () => {
    it('reads the status and the machine code of the error envelope', () => {
        const error = new ApiError('conflict', {
            status: 409,
            body: { error: { code: 'LINK_REVIEW_NOT_PENDING' } }
        });
        expect(readWhatsAppLinkReviewError(error)).toEqual({
            status: 409,
            code: 'LINK_REVIEW_NOT_PENDING'
        });
    });

    it('returns empty info for a non-API error', () => {
        expect(readWhatsAppLinkReviewError(new Error('x'))).toEqual({
            status: undefined,
            code: undefined
        });
    });
});

describe('useResolveWhatsAppLinkReviewMutation', () => {
    function setup() {
        const client = new QueryClient();
        const spy = vi.spyOn(client, 'invalidateQueries');
        const wrapper = ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        );
        const { result } = renderHook(() => useResolveWhatsAppLinkReviewMutation(), { wrapper });
        return { result, spy };
    }
    const input = { id: 'r1', resolution: 'revoke', reason: 'Motivo valido' } as const;

    it('posts the reason to the resolution path and refetches list and detail', async () => {
        mocks.fetchApi.mockResolvedValue({ data: { data: { id: 'r1', status: 'REVOKED' } } });
        const { result, spy } = setup();

        await act(async () => {
            await result.current.mutateAsync(input);
        });

        expect(mocks.fetchApi).toHaveBeenCalledWith({
            path: '/api/v1/admin/whatsapp-assistant/link-reviews/r1/revoke',
            method: 'POST',
            body: { reason: 'Motivo valido' }
        });
        expect(spy).toHaveBeenCalledWith({ queryKey: WHATSAPP_LINK_REVIEWS_QUERY_KEY });
        expect(spy).toHaveBeenCalledWith({ queryKey: WHATSAPP_LINK_REVIEW_DETAIL_QUERY_KEY });
    });

    it('refetches list and detail on a 409 LINK_REVIEW_NOT_PENDING', async () => {
        mocks.fetchApi.mockRejectedValue(
            new ApiError('x', {
                status: 409,
                body: { error: { code: 'LINK_REVIEW_NOT_PENDING' } }
            })
        );
        const { result, spy } = setup();

        await act(async () => {
            await result.current.mutateAsync(input).catch(() => undefined);
        });

        expect(spy).toHaveBeenCalledWith({ queryKey: WHATSAPP_LINK_REVIEWS_QUERY_KEY });
        expect(spy).toHaveBeenCalledWith({ queryKey: WHATSAPP_LINK_REVIEW_DETAIL_QUERY_KEY });
    });

    it('does not refetch on a 500', async () => {
        mocks.fetchApi.mockRejectedValue(new ApiError('x', { status: 500, body: {} }));
        const { result, spy } = setup();

        await act(async () => {
            await result.current.mutateAsync(input).catch(() => undefined);
        });

        expect(spy).not.toHaveBeenCalled();
    });
});
