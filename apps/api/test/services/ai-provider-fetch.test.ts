/**
 * HOS-4435: listing the models of an operator-supplied address goes through the pinned
 * wrapper, follows no redirect and never says why it was refused.
 */
import { createServer } from 'node:http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { localListModelsTransport } from '../../src/services/ai-provider-fetch.js';

const { safeExternalFetch } = vi.hoisted(() => ({ safeExternalFetch: vi.fn() }));
vi.mock('@repo/utils/safe-fetch', () => ({ safeExternalFetch }));

import {
    ListModelsUpstreamError,
    listProviderModels,
    safeListModelsTransport
} from '@repo/ai-core';

const INVENTED_KEY = 'sk-invented-not-a-real-key';
const list = () =>
    listProviderModels({
        providerId: 'custom',
        apiKey: INVENTED_KEY,
        baseURL: 'https://ai.example.com/v1'
    });

describe('fetchAiProviderModels', () => {
    beforeEach(() => safeExternalFetch.mockReset());

    it('returns the local redirect without making a second request', async () => {
        const paths: (string | undefined)[] = [];
        const server = createServer((request, response) => {
            paths.push(request.url);
            if (request.url === '/models') {
                response.writeHead(302, { Location: '/redirected' }).end('Redirect');
            } else {
                response.writeHead(200).end('Unexpected second request');
            }
        });
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject).listen(0, '127.0.0.1', resolve);
        });
        try {
            const address = server.address();
            if (!address || typeof address === 'string') throw new Error('Missing test port');
            const result = await localListModelsTransport({
                url: `http://127.0.0.1:${address.port}/models`,
                headers: { Authorization: `Bearer ${INVENTED_KEY}` }
            });
            expect(paths).toEqual(['/models']);
            expect(result).toEqual({ status: 302, body: 'Redirect' });
        } finally {
            server.closeAllConnections();
            await new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
            });
        }
    });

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
                headers: { Authorization: `Bearer ${INVENTED_KEY}` },
                maxRedirects: 0
            })
        );
    });

    it('keeps the status of the provider', async () => {
        safeExternalFetch.mockResolvedValue({ ok: true, status: 204, body: '' });

        expect(
            (await safeListModelsTransport({ url: 'https://ai.example.com', headers: {} })).status
        ).toBe(204);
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
