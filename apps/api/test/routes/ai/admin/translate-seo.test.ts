/**
 * Admin AI translate route — SEO override (HOS-3189).
 *
 * Exercises «Traducir ahora» and the manual override end to end through the
 * REAL single writer: only the AI provider and the DB driver are stubbed, so
 * the asserted `update().set()` payload is exactly what would reach
 * `seo_i18n` / `translation_meta`. Mock harness copied from
 * `translate.test.ts` (that file is already at the 500-line ceiling).
 *
 * @module apps/api/test/routes/ai/admin/translate-seo
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted mocks (must be declared before importing the route module)
// ---------------------------------------------------------------------------

const ES_SEO_TITLE = 'Colón, Entre Ríos: playas, termas y mucho más';
const ES_SEO_DESCRIPTION =
    'Planificá tu viaje a Colón: playas de río, termas, el parque nacional y dónde alojarte cerca.';
const EN_SEO_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';
const EN_SEO_DESCRIPTION =
    'Plan your trip to Colón: river beaches, hot springs, the national park and where to stay';
const TOO_LONG_SEO_TITLE =
    'Colón, Entre Ríos: praias, termas e muito mais — o guia completo de cada canto da cidade';
const PT_MANUAL_DESCRIPTION =
    'Descrição escrita à mão para Colón: praias de rio, termas e o parque nacional El Palmar.';

/** Answers each prompt by field: an SEO title, an SEO description or plain text. */
function seoAnswer(args: { prompt: string; locale: string }): string {
    if (args.prompt.includes(ES_SEO_TITLE)) {
        return args.locale === 'en' ? EN_SEO_TITLE : TOO_LONG_SEO_TITLE;
    }
    if (args.prompt.includes(ES_SEO_DESCRIPTION)) return `${EN_SEO_DESCRIPTION} (${args.locale})`;
    return `Translated (${args.locale})`;
}

/** Captured `generateText` invocations from the stub AiService. */
const { generateTextCalls } = vi.hoisted(() => ({
    generateTextCalls: [] as Array<{ feature: string; prompt: string; locale: string }>
}));

/** Mutable single-row DB state shared by every mocked `getDb()` call. */
const { dbState } = vi.hoisted(() => ({
    dbState: {
        row: {
            id: '55555555-5555-4555-8555-555555555555',
            nameI18n: { es: 'Puente Internacional Gral. Artigas', en: '', pt: '' },
            descriptionI18n: { es: 'Une Concepción del Uruguay con Paysandú', en: '', pt: '' },
            description: 'Une Concepción del Uruguay con Paysandú',
            translationMeta: {}
        } as Record<string, unknown> | null,
        updateSetCalls: [] as Array<Record<string, unknown>>
    }
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

/**
 * Admin auth middleware: pass-through that sets a minimal `Actor` in context
 * so the route neither 401/403s nor throws on `getActorFromContext`.
 */
vi.mock('../../../../src/middlewares/authorization', () => ({
    adminAuthMiddleware:
        () =>
        async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
            c.set('actor', { id: 'admin-test-id', roles: ['SUPER_ADMIN'], permissions: [] });
            await next();
        }
}));

/**
 * AI service factory: returns a stub `AiService` with a configurable
 * `generateText` that records calls and returns a locale-keyed translation.
 */
vi.mock('../../../../src/services/ai-service.factory.js', () => ({
    createConfiguredAiService: async () => ({
        generateText: async (args: { feature: string; prompt: string; locale: string }) => {
            generateTextCalls.push(args);
            return {
                text: seoAnswer(args),
                usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
                provider: 'stub',
                model: 'stub-model',
                finishReason: 'stop'
            };
        }
    })
}));

/** Logger: silence all output in tests. */
vi.mock('../../../../src/utils/logger', () => ({
    apiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn()
    }
}));

/**
 * `@repo/db` — a single controllable row answers every `select()...limit(1)`
 * call (both `loadTranslatableFields` and `persistTranslations`'s merge
 * read); `update().set()` is captured for assertion.
 */
vi.mock('@repo/db', () => {
    const rows = () => Promise.resolve(dbState.row ? [dbState.row] : []);
    const db = {
        select: vi.fn(() => ({
            from: vi.fn(() => ({
                where: vi.fn(() => ({
                    limit: vi.fn(rows),
                    // HOS-2658: the single writer reads the row FOR UPDATE.
                    for: vi.fn(rows)
                }))
            }))
        })),
        update: vi.fn(() => ({
            set: vi.fn((setArg: Record<string, unknown>) => {
                dbState.updateSetCalls.push(setArg);
                return { where: vi.fn().mockResolvedValue(undefined) };
            })
        })),
        transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db))
    };
    return { getDb: vi.fn(() => db) };
});

/**
 * `@repo/db/schemas` — POI (HOS-138) has no plain `name` column, only
 * `nameI18n`; `description` is a plain column alongside `descriptionI18n`.
 * The mocked `select`/`update` chain above ignores column identities, so
 * placeholder values are sufficient here.
 */
vi.mock('@repo/db/schemas', () => ({
    accommodations: { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' },
    destinations: { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' },
    events: { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' },
    posts: { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' },
    pointsOfInterest: {
        id: 'id',
        deletedAt: 'deleted_at',
        translationMeta: 'translation_meta',
        nameI18n: 'name_i18n',
        descriptionI18n: 'description_i18n'
    },
    // HOS-2658: venue and experience are admin-translatable (AC-30, AC-31).
    venues: { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' },
    experiences: { id: 'id', deletedAt: 'deleted_at', translationMeta: 'translation_meta' }
}));

/**
 * HOS-2658 AC-31: the admin route is unmetered. The quota gate is spied so a
 * test can prove it is never reached from here.
 */
const { quotaSpies } = vi.hoisted(() => ({
    quotaSpies: { enforceAiQuota: vi.fn(), evaluateAiQuota: vi.fn() }
}));
vi.mock('../../../../src/utils/listing-access/ai-quota-gate', () => quotaSpies);

/**
 * `create-app.ts` transitively imports a large middleware chain. The route
 * only needs `createRouter` — stub it with a minimal `OpenAPIHono` instance
 * (same pattern as `post-generate.test.ts`).
 */
vi.mock('../../../../src/utils/create-app', async () => {
    const { OpenAPIHono } = await import('@hono/zod-openapi');
    return {
        createRouter: () => new OpenAPIHono()
    };
});

// ---------------------------------------------------------------------------
// Imports (after mocks are hoisted)
// ---------------------------------------------------------------------------

import { adminAiTranslateRoute } from '../../../../src/routes/ai/admin/translate.js';

const DESTINATION_ID = '88888888-8888-4888-8888-888888888888';

const request = (path: string, method: string, body: unknown) =>
    adminAiTranslateRoute.request(path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

describe('admin AI translate route — SEO override (HOS-3189)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        generateTextCalls.length = 0;
        dbState.updateSetCalls.length = 0;
        dbState.row = {
            id: DESTINATION_ID,
            name: 'Colón',
            summary: null,
            description: null,
            nameI18n: { es: 'Colón', en: 'Colón', pt: 'Colón' },
            seo: { title: ES_SEO_TITLE, description: ES_SEO_DESCRIPTION },
            // pt.description is MANUAL; en is empty.
            seoI18n: { pt: { description: PT_MANUAL_DESCRIPTION } },
            translationMeta: {
                seoDescription: {
                    pt: { autoTranslated: false, translatedAt: '2026-12-01T00:00:00.000Z' }
                }
            }
        };
    });

    it('«Traducir ahora» fills seoI18n, keeps the manual pt description and skips the too-long pt title', async () => {
        // Act
        const res = await request('/', 'POST', {
            entityType: 'destination',
            entityId: DESTINATION_ID
        });

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: {
                translations: Array<{
                    fieldType: string;
                    locale: string;
                    success: boolean;
                    error?: string;
                }>;
            };
        };
        const ptTitle = body.data.translations.find(
            (t) => t.fieldType === 'seoTitle' && t.locale === 'pt'
        );
        expect(ptTitle?.success).toBe(false);
        expect(ptTitle?.error).toContain('SEO_LENGTH_OUT_OF_RANGE');
        // seoTitle:en (1) + seoTitle:pt (2, retried) + seoDescription:en (1).
        expect(generateTextCalls).toHaveLength(4);

        expect(dbState.updateSetCalls).toHaveLength(1);
        const setArg = dbState.updateSetCalls[0] as Record<string, unknown>;
        expect(setArg.seoI18n).toEqual({
            en: { title: EN_SEO_TITLE, description: `${EN_SEO_DESCRIPTION} (en)` },
            pt: { description: PT_MANUAL_DESCRIPTION }
        });
        const meta = setArg.translationMeta as Record<string, Record<string, unknown>>;
        expect(meta.seoDescription?.pt).toEqual({
            autoTranslated: false,
            translatedAt: '2026-12-01T00:00:00.000Z'
        });
        expect(meta.seoTitle?.en).toMatchObject({ autoTranslated: true, provider: 'stub' });
        expect(meta.seoTitle).not.toHaveProperty('pt');
    });

    it('translates no SEO pair when the destination has no Spanish seo override', async () => {
        // Arrange
        dbState.row = { ...(dbState.row as Record<string, unknown>), seo: null, seoI18n: null };

        // Act
        const res = await request('/', 'POST', {
            entityType: 'destination',
            entityId: DESTINATION_ID
        });

        // Assert
        expect(res.status).toBe(200);
        expect(generateTextCalls).toHaveLength(0);
        expect(dbState.updateSetCalls).toHaveLength(0);
    });

    it('override answers 400 for an out-of-bounds SEO value and writes nothing', async () => {
        // Act
        const res = await request('/override', 'PUT', {
            entityType: 'destination',
            entityId: DESTINATION_ID,
            locale: 'en',
            fieldType: 'seoTitle',
            value: 'Too short'
        });

        // Assert
        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
            'VALIDATION_ERROR'
        );
        expect(dbState.updateSetCalls).toHaveLength(0);
    });

    it('override writes a valid manual SEO value keeping the other locale', async () => {
        // Act
        const res = await request('/override', 'PUT', {
            entityType: 'destination',
            entityId: DESTINATION_ID,
            locale: 'en',
            fieldType: 'seoTitle',
            value: EN_SEO_TITLE
        });

        // Assert
        expect(res.status).toBe(200);
        const setArg = dbState.updateSetCalls[0] as Record<string, unknown>;
        expect(setArg.seoI18n).toEqual({
            en: { title: EN_SEO_TITLE },
            pt: { description: PT_MANUAL_DESCRIPTION }
        });
        expect(
            (setArg.translationMeta as Record<string, Record<string, unknown>>).seoTitle?.en
        ).toMatchObject({ autoTranslated: false });
    });
});
