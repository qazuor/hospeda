/**
 * HOS-3937 review round 2 (I2) — the partner presence moderation mutation
 * really invalidates the partner list.
 *
 * The static guard compares key constants and cannot see the mutation: an
 * earlier revision showed that deleting the hook's `invalidateQueries` call
 * left that comparison green. This test runs the REAL mutation against a real
 * QueryClient and inspects which queries the cache marked invalidated: the
 * partner list (whose rows render presence state), the partner detail, and
 * nothing else.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePartnerPresenceModerationMutation } from '../../src/features/partners/hooks/usePartnerPresenceModerationMutation';
import { partnerQueryKeys } from '../../src/features/partners/hooks/usePartnerQuery';

const fetchApi = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/client', () => ({
    fetchApi
}));

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockResolvedValue({
        data: { data: { id: '11111111-1111-4111-8111-111111111111', presenceModerated: true } }
    });
});

describe('partner presence moderation invalidation (HOS-3937)', () => {
    it('running the mutation invalidates the partner list and its detail, nothing else', async () => {
        const PARTNER_ID = '22222222-2222-4222-8222-222222222222';
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        client.setQueryData(partnerQueryKeys.lists(), { items: [] });
        client.setQueryData(partnerQueryKeys.detail(PARTNER_ID), { id: PARTNER_ID });
        client.setQueryData(['unrelated-entity', 'list'], { items: [] });

        let mutate: (input: { action: 'MODERATE' | 'LIFT'; reason: string }) => void;
        function Probe() {
            const mutation = usePartnerPresenceModerationMutation(PARTNER_ID);
            mutate = (input) => mutation.mutate(input);
            return null;
        }
        render(createElement(QueryClientProvider, { client }, createElement(Probe)));

        act(() => {
            mutate({ action: 'MODERATE', reason: 'review round 2' });
        });

        await waitFor(() => {
            expect(client.getQueryState(partnerQueryKeys.lists())?.isInvalidated).toBe(true);
        });
        expect(client.getQueryState(partnerQueryKeys.detail(PARTNER_ID))?.isInvalidated).toBe(true);
        expect(client.getQueryState(['unrelated-entity', 'list'])?.isInvalidated).toBe(false);
    });

    it('the invalidated list root is the root the partner list page reads', () => {
        // The behavioral test above proves the mutation fires; this one keeps
        // that firing aimed at the real list root (HOS-3937's original drift).
        expect(partnerQueryKeys.lists()[0]).toBe('partners');
        expect(partnerQueryKeys.lists()[1]).toBe('list');
    });
});
