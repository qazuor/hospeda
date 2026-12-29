/**
 * What `POST /api/v1/admin/ai/translate` answers when the AI fails (HOS-3959, AC-F1-9.15).
 *
 * The provider, the database and the usage meter are doubles: no AI is called. The route and
 * the translation service in between are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ENTITY_ID = '55555555-5555-4555-8555-555555555555';

const mocks = vi.hoisted(() => ({
    generateText: vi.fn(),
    meter: vi.fn(),
    row: {} as Record<string, unknown>,
    writes: [] as Array<Record<string, unknown>>
}));

vi.mock('../../src/middlewares/authorization', () => ({
    adminAuthMiddleware:
        () =>
        async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
            c.set('actor', { id: 'admin-test-id', roles: ['SUPER_ADMIN'], permissions: [] });
            await next();
        }
}));
vi.mock('../../src/services/ai-service.factory.js', () => ({
    createConfiguredAiService: async () => ({ generateText: mocks.generateText })
}));
vi.mock('../../src/utils/logger', () => ({
    apiLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../../src/utils/ai-usage-metering', () => ({ meterAiUsage: mocks.meter }));
vi.mock('../../src/utils/create-app', async () => {
    const { OpenAPIHono } = await import('@hono/zod-openapi');
    return { createRouter: () => new OpenAPIHono() };
});
vi.mock('@repo/db', () => {
    const rows = async () => [mocks.row];
    const db = {
        select: () => ({ from: () => ({ where: () => ({ limit: rows, for: rows }) }) }),
        update: () => ({
            set: (values: Record<string, unknown>) => {
                mocks.writes.push(values);
                return { where: async () => undefined };
            }
        }),
        transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db)
    };
    return { getDb: () => db };
});
vi.mock('@repo/db/schemas', () => {
    const table = { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' };
    return {
        accommodations: table,
        destinations: table,
        events: table,
        posts: table,
        pointsOfInterest: table,
        venues: table,
        experiences: table
    };
});

import { AiModerationBlockedError } from '@repo/ai-core';
import { adminAiTranslateRoute } from '../../src/routes/ai/admin/translate.js';

const usage = { promptTokens: 20, completionTokens: 10, totalTokens: 30 };
const answer = (locale: string) => ({
    text: `Translated (${locale})`,
    usage,
    provider: 'stub',
    model: 'stub-model',
    finishReason: 'stop'
});

const translate = () =>
    adminAiTranslateRoute.request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entityType: 'pointOfInterest', entityId: ENTITY_ID })
    });

beforeEach(() => {
    vi.clearAllMocks();
    mocks.writes.length = 0;
    mocks.generateText.mockImplementation(async ({ locale }: { locale: string }) => answer(locale));
    mocks.row = {
        id: ENTITY_ID,
        nameI18n: { es: 'Puente', en: '', pt: '' },
        descriptionI18n: { es: 'Une dos orillas', en: '', pt: '' },
        description: 'Une dos orillas',
        translationMeta: {}
    };
});

describe('admin translate outcome', () => {
    it('answers 500 TRANSLATION_FAILED when no field could be translated', async () => {
        mocks.generateText.mockRejectedValue(new Error('provider down'));

        const res = await translate();

        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({
            success: false,
            error: { code: 'TRANSLATION_FAILED', message: 'Translation failed' }
        });
        expect(mocks.generateText).toHaveBeenCalledTimes(4);
        expect(mocks.writes).toEqual([]);
    });

    it('records once, as an error, what a total failure spent', async () => {
        mocks.generateText.mockRejectedValue(
            new AiModerationBlockedError({
                feature: 'translate',
                direction: 'output',
                categories: { hate: true },
                spend: { usage, provider: 'stub', model: 'stub-model' }
            })
        );

        const res = await translate();

        expect(res.status).toBe(500);
        expect(mocks.meter).toHaveBeenCalledTimes(1);
        expect(mocks.meter).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'error', promptTokens: 80, completionTokens: 40 })
        );
    });

    it('answers 200 with both counts, by field and language, when one part failed', async () => {
        mocks.generateText.mockRejectedValueOnce(new Error('provider hiccup'));

        const res = await translate();

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            success: true,
            data: { succeededCount: 3, failedCount: 1 }
        });
        expect(mocks.writes).toHaveLength(1);
        expect(mocks.meter).toHaveBeenCalledTimes(1);
        expect(mocks.meter).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'success', promptTokens: 60, completionTokens: 30 })
        );
    });

    it('answers 200 with no failures when everything was translated', async () => {
        const res = await translate();

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ data: { succeededCount: 4, failedCount: 0 } });
        expect(mocks.meter).toHaveBeenCalledTimes(1);
    });

    it('answers 200 with zeros, and spends nothing, when everything was already translated', async () => {
        mocks.row = {
            ...mocks.row,
            nameI18n: { es: 'Puente', en: 'Bridge', pt: 'Ponte' },
            descriptionI18n: { es: 'Une', en: 'Joins', pt: 'Une' }
        };

        const res = await translate();

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({
            success: true,
            data: { succeededCount: 0, failedCount: 0, translations: [] }
        });
        expect(mocks.generateText).not.toHaveBeenCalled();
        expect(mocks.meter).not.toHaveBeenCalled();
    });
});
