/**
 * HOS-3154 cross regression: `llms.txt` judges a province by its subtree's
 * accommodations and events, like its page and the sitemap.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LLMS_NOW, LLMS_PAYLOADS, stubLlmsFetch } from '../fixtures/llms-api-payloads';

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getSiteUrl: vi.fn(() => 'https://hospeda.test'),
        getApiUrl: vi.fn(() => 'https://api.hospeda.test'),
        getNoindexHosts: vi.fn(() => undefined)
    };
});

async function callIndex(): Promise<Response> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(LLMS_NOW);
    const { GET } = await import('../../src/pages/llms.txt.js');
    return GET({
        request: new Request('http://localhost/llms.txt', { headers: { host: 'hospeda.com.ar' } })
    } as never);
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const ER = '/argentina/litoral/entre-rios';
const row = (id: string, slug: string, destinationType: string, path: string, own = 0) => ({
    id,
    slug,
    name: slug,
    summary: 'Destino.',
    destinationType,
    path,
    accommodationsCount: own,
    attractions: []
});

describe('llms.txt — province subtree (HOS-3154)', () => {
    it('lists a province with no own content but descendant content; the region stays out', async () => {
        // Arrange
        stubLlmsFetch({
            payloads: {
                ...LLMS_PAYLOADS,
                '/api/v1/public/destinations': [
                    row('region', 'litoral', 'REGION', '/argentina/litoral'),
                    row('province', 'entre-rios', 'PROVINCE', ER),
                    row('dept', 'departamento-uruguay', 'DEPARTMENT', `${ER}/departamento-uruguay`),
                    row('city', 'colon', 'CITY', `${ER}/departamento-uruguay/colon`, 4)
                ]
            }
        });

        // Act
        const body = await (await callIndex()).text();

        // Assert
        expect(body).toContain('(https://hospeda.test/es/destinos/entre-rios/)');
        expect(body).toContain('(https://hospeda.test/es/destinos/colon/)');
        expect(body).not.toContain('/destinos/litoral/');
    });
});
