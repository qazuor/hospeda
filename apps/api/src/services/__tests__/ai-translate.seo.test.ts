/**
 * AI translation of the SEO override (HOS-3189).
 *
 * `seoTitle` / `seoDescription` are translated from the Spanish `seo` into
 * `seoI18n.{en,pt}` for destinations, events and posts. These tests cover the
 * service end to end with the provider and the writer mocked: the happy path,
 * the out-of-bounds retry and skip, the manual-translation guard, the "no
 * Spanish seo" case, the batch and the admin manual override.
 */
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGenerateText = vi.fn();

vi.mock('@repo/db', () => ({ getDb: vi.fn() }));
vi.mock('@repo/db/schemas', () => ({
    accommodations: { id: { name: 'id' } },
    destinations: { id: { name: 'id' } },
    events: { id: { name: 'id' } },
    posts: { id: { name: 'id' } },
    pointsOfInterest: { id: { name: 'id' } },
    venues: { id: { name: 'id' } },
    experiences: { id: { name: 'id' } }
}));
vi.mock('../ai-service.factory.js', () => ({ createConfiguredAiService: vi.fn() }));
vi.mock('../translation/translation-pair-writer.js', () => ({ writeTranslationPairs: vi.fn() }));
vi.mock('../../utils/ai-usage-metering.js', () => ({ meterAiUsage: vi.fn() }));

const { getDb } = await import('@repo/db');
const { createConfiguredAiService } = await import('../ai-service.factory.js');
const { writeTranslationPairs } = await import('../translation/translation-pair-writer.js');
const { computeTranslationSourceHash } = await import('@repo/service-core');
const {
    applyManualOverride,
    batchTranslate,
    loadTranslatableFields,
    persistTranslations,
    translateEntity
} = await import('../ai-translate.service.js');

const ES_SEO = {
    title: 'Colón, Entre Ríos: playas, termas y mucho más',
    description:
        'Planificá tu viaje a Colón: playas de río, termas, el parque nacional y dónde alojarte cerca.'
};
const EN_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';
const EN_DESCRIPTION =
    'Plan your trip to Colón: river beaches, hot springs, the national park and where to stay nearby.';
const TOO_LONG = `${EN_TITLE} — the complete guide to every corner of the city and its beaches`;

/** Answers per prompt: an SEO title prompt gets `title`, a description prompt `description`. */
function setupAi({ title = EN_TITLE, description = EN_DESCRIPTION } = {}) {
    (createConfiguredAiService as Mock).mockResolvedValue({
        generateText: mockGenerateText,
        streamText: vi.fn()
    });
    mockGenerateText.mockImplementation(async ({ prompt }: { prompt: string }) => ({
        text: prompt.includes(ES_SEO.title) ? title : description,
        usage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 },
        provider: 'stub',
        model: 'stub-model',
        finishReason: 'stop'
    }));
}

/** Mocks `getDb()` for both a page query (`orderBy`) and a row query (`limit`). */
function mockDb({ row, ids = [] }: { row: Record<string, unknown>; ids?: string[] }) {
    (getDb as Mock).mockReturnValue({
        select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    orderBy: vi.fn().mockReturnValue({
                        limit: vi.fn().mockResolvedValue(ids.map((id) => ({ id })))
                    }),
                    limit: vi.fn().mockResolvedValue([row])
                })
            })
        })
    });
}

function writesOf(callIndex = 0) {
    return (writeTranslationPairs as Mock).mock.calls[callIndex]?.[0]?.writes as Array<{
        field: string;
        locale: string;
        value: string;
    }>;
}

beforeEach(() => {
    vi.clearAllMocks();
    (writeTranslationPairs as Mock).mockResolvedValue({
        written: [],
        skippedManual: [],
        found: true
    });
});

describe('translateEntity — first-attempt SEO prompt (HOS-3189)', () => {
    it('states the page context and the bounds on the FIRST SEO attempt, never on a non-SEO field', async () => {
        // Arrange
        setupAi();

        // Act
        await translateEntity({
            entityType: 'destination',
            entityId: 'd1',
            fields: {
                summary: 'Un resumen',
                seoTitle: ES_SEO.title,
                seoDescription: ES_SEO.description
            },
            targetLocales: ['en']
        });

        // Assert: one call per field, so every prompt is a first attempt.
        const prompts = mockGenerateText.mock.calls.map(
            (call) => (call[0] as { prompt: string }).prompt
        );
        expect(prompts).toHaveLength(3);
        const [summaryPrompt, titlePrompt, descriptionPrompt] = prompts;
        expect(titlePrompt).toContain('<title>');
        expect(titlePrompt).toContain('between 30 and 60 characters');
        expect(descriptionPrompt).toContain('meta description');
        expect(descriptionPrompt).toContain('between 70 and 160 characters');
        expect(summaryPrompt).not.toMatch(/characters|<title>|meta description/);
    });
});

describe('translateEntity + persistTranslations — SEO fields (HOS-3189)', () => {
    it('translates and persists both SEO fields in both locales', async () => {
        // Arrange
        setupAi();
        const fields = { seoTitle: ES_SEO.title, seoDescription: ES_SEO.description };

        // Act
        const result = await translateEntity({ entityType: 'destination', entityId: 'd1', fields });
        await persistTranslations('destination', 'd1', fields, result.translations, 'stub', 'm');

        // Assert
        expect(mockGenerateText).toHaveBeenCalledTimes(4);
        expect(result.translations.every((t) => t.success)).toBe(true);
        expect(writesOf().map((w) => `${w.field}:${w.locale}=${w.value}`)).toEqual([
            `seoTitle:en=${EN_TITLE}`,
            `seoTitle:pt=${EN_TITLE}`,
            `seoDescription:en=${EN_DESCRIPTION}`,
            `seoDescription:pt=${EN_DESCRIPTION}`
        ]);
        expect(writesOf()[0]).toMatchObject({
            origin: 'ai',
            sourceHash: computeTranslationSourceHash({ text: ES_SEO.title }).hash
        });
    });

    it('retries a too-long title once with the bounds, then skips and reports it', async () => {
        // Arrange
        setupAi({ title: TOO_LONG });
        const fields = { seoTitle: ES_SEO.title, seoDescription: ES_SEO.description };

        // Act
        const result = await translateEntity({ entityType: 'event', entityId: 'e1', fields });
        await persistTranslations('event', 'e1', fields, result.translations, 'stub', 'm');

        // Assert: 2 title calls per locale + 1 description call per locale.
        expect(mockGenerateText).toHaveBeenCalledTimes(6);
        const retryPrompt = (mockGenerateText.mock.calls[1]?.[0] as { prompt: string }).prompt;
        expect(retryPrompt).toContain('between 30 and 60 characters');
        const titles = result.translations.filter((t) => t.fieldType === 'seoTitle');
        expect(titles.map((t) => t.success)).toEqual([false, false]);
        expect(titles[0]?.error).toContain('SEO_LENGTH_OUT_OF_RANGE');
        expect(result.failedSpend?.promptTokens).toBe(4 * 50);
        expect(writesOf().map((w) => w.field)).toEqual(['seoDescription', 'seoDescription']);
        expect(writesOf().some((w) => w.value === TOO_LONG)).toBe(false);
    });

    it('never sends an SEO field to the provider from a non-Spanish source or into es', async () => {
        // Arrange
        setupAi();

        // Act
        const fromEnglish = await translateEntity({
            entityType: 'post',
            entityId: 'p1',
            fields: { seoTitle: EN_TITLE },
            sourceLocale: 'en'
        });

        // Assert
        expect(fromEnglish.translations).toEqual([]);
        expect(mockGenerateText).not.toHaveBeenCalled();
    });

    it('persistTranslations drops an invalid SEO result even when marked successful', async () => {
        // Act
        await persistTranslations(
            'post',
            'p1',
            { seoTitle: ES_SEO.title },
            [{ fieldType: 'seoTitle', locale: 'en', translatedText: TOO_LONG, success: true }],
            'stub',
            'm'
        );

        // Assert
        expect(writesOf()).toEqual([]);
    });

    it('skips a MANUAL SEO pair and a filled one before any provider call (onlyMissing)', async () => {
        // Arrange: en.title is MANUAL, pt.title is filled by the SeoEditor (no meta).
        setupAi();
        mockDb({
            row: {
                seoI18n: {
                    en: { title: 'Hand-written title for Colón, Entre Ríos' },
                    pt: { title: 'Título PT já escrito à mão para Colón' }
                },
                translationMeta: {
                    seoTitle: { en: { autoTranslated: false, translatedAt: 'x' } }
                }
            }
        });

        // Act
        const result = await translateEntity({
            entityType: 'destination',
            entityId: 'd1',
            fields: { seoTitle: ES_SEO.title, seoDescription: ES_SEO.description },
            onlyMissing: true
        });

        // Assert
        expect(result.translations.map((t) => `${t.fieldType}:${t.locale}`)).toEqual([
            'seoDescription:en',
            'seoDescription:pt'
        ]);
    });
});

describe('loadTranslatableFields — SEO source (HOS-3189)', () => {
    const baseRow = { name: 'Colón', summary: 'Resumen', description: 'Descripción' };

    it('includes the SEO fields when the Spanish seo override exists', async () => {
        // Arrange
        mockDb({ row: { ...baseRow, seo: ES_SEO } });

        // Act
        const fields = await loadTranslatableFields('destination', 'd1', 'es');

        // Assert
        expect(fields).toEqual({
            ...baseRow,
            seoTitle: ES_SEO.title,
            seoDescription: ES_SEO.description
        });
    });

    it('translates nothing of SEO when there is no Spanish seo override', async () => {
        // Arrange
        mockDb({ row: { ...baseRow, seo: null, seoI18n: { en: { title: EN_TITLE } } } });

        // Act
        const fields = await loadTranslatableFields('event', 'e1', 'es');

        // Assert
        expect(fields).toEqual(baseRow);
    });

    it('never reads an SEO source from a non-Spanish locale', async () => {
        // Arrange
        mockDb({ row: { ...baseRow, seo: ES_SEO, seoI18n: { en: { title: EN_TITLE } } } });

        // Act
        const fields = await loadTranslatableFields('post', 'p1', 'en');

        // Assert
        expect(fields).not.toHaveProperty('seoTitle');
        expect(fields).not.toHaveProperty('seoDescription');
    });
});

describe('batchTranslate — SEO gaps (HOS-3189)', () => {
    it('translates only the missing SEO pairs of an otherwise translated row', async () => {
        // Arrange
        setupAi();
        const translated = { es: 'x', en: 'y', pt: 'z' };
        mockDb({
            ids: ['d1'],
            row: {
                id: 'd1',
                name: 'Colón',
                nameI18n: translated,
                seo: { title: ES_SEO.title },
                seoI18n: { en: { title: EN_TITLE } },
                translationMeta: {}
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.translated).toBe(1);
        expect(mockGenerateText).toHaveBeenCalledTimes(1);
        expect(writesOf().map((w) => `${w.field}:${w.locale}`)).toEqual(['seoTitle:pt']);
    });

    it('skips a row whose SEO override is already translated in both locales', async () => {
        // Arrange
        setupAi();
        mockDb({
            ids: ['d1'],
            row: {
                id: 'd1',
                name: 'Colón',
                nameI18n: { es: 'x', en: 'y', pt: 'z' },
                seo: { title: ES_SEO.title },
                seoI18n: { en: { title: EN_TITLE }, pt: { title: EN_TITLE } },
                translationMeta: {}
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
    });
});

describe('applyManualOverride — SEO (HOS-3189)', () => {
    it('writes a manual SEO pair with the hash of the Spanish seo override', async () => {
        // Arrange
        mockDb({ row: { seo: ES_SEO } });

        // Act
        const result = await applyManualOverride({
            entityType: 'destination',
            entityId: 'd1',
            fieldType: 'seoTitle',
            locale: 'en',
            value: EN_TITLE
        });

        // Assert
        expect(result).toEqual({ ok: true });
        expect(writesOf()).toEqual([
            {
                field: 'seoTitle',
                locale: 'en',
                value: EN_TITLE,
                origin: 'manual',
                sourceHash: computeTranslationSourceHash({ text: ES_SEO.title }).hash
            }
        ]);
    });

    it('answers INVALID_VALUE for an out-of-bounds SEO value and writes nothing', async () => {
        // Arrange
        mockDb({ row: { seo: ES_SEO } });

        // Act
        const result = await applyManualOverride({
            entityType: 'post',
            entityId: 'p1',
            fieldType: 'seoDescription',
            locale: 'pt',
            value: 'Curta demais'
        });

        // Assert
        expect(result).toEqual({ ok: false, code: 'INVALID_VALUE' });
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });
});
