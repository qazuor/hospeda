/**
 * HOS-4435: listing the models of an operator-supplied address goes through the pinned
 * wrapper, follows no redirect and never says why it was refused.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { safeExternalFetch } = vi.hoisted(() => ({ safeExternalFetch: vi.fn() }));
vi.mock('@repo/utils/safe-fetch', () => ({ safeExternalFetch }));

import { ListModelsUpstreamError, listProviderModels } from '@repo/ai-core';
import { fetchAiProviderModels } from '../../src/services/ai-provider-fetch';

const INVENTED_KEY = 'sk-invented-not-a-real-key';
const list = () =>
    listProviderModels({
        providerId: 'custom',
        apiKey: INVENTED_KEY,
        baseURL: 'https://ai.example.com/v1',
        fetch: fetchAiProviderModels
    });

describe('fetchAiProviderModels', () => {
    beforeEach(() => safeExternalFetch.mockReset());

    it('sends the key through the pinned wrapper and allows no redirect', async () => {
        safeExternalFetch.mockResolvedValue({
            ok: true,
            status: 200,
            body: JSON.stringify({ data: [{ id: 'a-model' }] })
        });

        expect(await list()).toEqual({ ids: ['a-model'] });
        expect(safeExternalFetch).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                url: 'https://ai.example.com/v1/models',
                headers: { authorization: `Bearer ${INVENTED_KEY}` },
                maxRedirects: 0
            })
        );
    });

    it('keeps the status of the provider', async () => {
        safeExternalFetch.mockResolvedValue({ ok: true, status: 204, body: '' });

        expect((await fetchAiProviderModels('https://ai.example.com')).status).toBe(204);
    });

    it('does not say what the name resolves to', async () => {
        safeExternalFetch.mockResolvedValue({
            ok: false,
            status: 0,
            blocked: true,
            error: 'Hostname "ai.example.com" resolves to a blocked private address: 10.0.0.7'
        });

        const error = await list().catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(ListModelsUpstreamError);
        expect((error as Error).message).not.toMatch(/10\.0\.0\.7|private/);
    });
});
