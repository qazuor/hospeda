/**
 * The admin batch re-translates STALE machine pairs (HOS-3199).
 *
 * A pair is stale when its `translationMeta` says `autoTranslated: true` and
 * its `sourceHash` differs from the hash of the current Spanish source. The
 * batch treats it as missing; it never touches a MANUAL pair (empty ones
 * included) nor a filled pair without meta, and it makes no provider call for
 * a row whose pairs are all in sync. Provider and writer are mocked.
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
const { batchTranslate } = await import('../ai-translate.service.js');

const AT = '2026-12-01T00:00:00.000Z';
const NAME_NOW = 'Colón';
const NAME_BEFORE = 'Colon';
const SEO_TITLE_NOW = 'Colón, Entre Ríos: playas, termas y mucho más';
const SEO_TITLE_BEFORE = 'Colón: playas y termas sobre el río Uruguay';
const EN_SEO_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';

const hashOf = (text: string): string => computeTranslationSourceHash({ text }).hash;
const ai = (text: string) => ({ autoTranslated: true, translatedAt: AT, sourceHash: hashOf(text) });
const manual = (text: string) => ({
    autoTranslated: false,
    translatedAt: AT,
    sourceHash: hashOf(text)
});

function setupAi() {
    (createConfiguredAiService as Mock).mockResolvedValue({
        generateText: mockGenerateText,
        streamText: vi.fn()
    });
    mockGenerateText.mockImplementation(async ({ prompt }: { prompt: string }) => ({
        text: prompt.includes(SEO_TITLE_NOW) ? EN_SEO_TITLE : 'Translated',
        usage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 },
        provider: 'stub',
        model: 'stub-model',
        finishReason: 'stop'
    }));
}

/** Mocks `getDb()` for the page query (`orderBy`) and every row query (`limit`). */
function mockDb(row: Record<string, unknown>) {
    (getDb as Mock).mockReturnValue({
        select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    orderBy: vi.fn().mockReturnValue({
                        limit: vi.fn().mockResolvedValue([{ id: 'd1' }])
                    }),
                    limit: vi.fn().mockResolvedValue([{ id: 'd1', ...row }])
                })
            })
        })
    });
}

function writtenPairs(): string[] {
    const writes = (writeTranslationPairs as Mock).mock.calls[0]?.[0]?.writes as
        | Array<{ field: string; locale: string }>
        | undefined;
    return (writes ?? []).map((w) => `${w.field}:${w.locale}`);
}

beforeEach(() => {
    vi.clearAllMocks();
    (writeTranslationPairs as Mock).mockResolvedValue({
        written: [],
        skippedManual: [],
        found: true
    });
    setupAi();
});

describe('batchTranslate — stale machine pairs (HOS-3199)', () => {
    it('re-translates a stale machine pair and writes it hashed on the current Spanish', async () => {
        // Arrange: Spanish name changed after the AI translated both locales.
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Colon', pt: 'Colon' },
            translationMeta: { name: { en: ai(NAME_BEFORE), pt: ai(NAME_NOW) } }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert: only the stale `en` pair, never the in-sync `pt`.
        expect(result.translated).toBe(1);
        expect(mockGenerateText).toHaveBeenCalledTimes(1);
        expect(writtenPairs()).toEqual(['name:en']);
        const [write] = (writeTranslationPairs as Mock).mock.calls[0]?.[0]?.writes ?? [];
        expect(write).toMatchObject({ origin: 'ai', sourceHash: hashOf(NAME_NOW) });
    });

    it('never overwrites a manual pair, even when its Spanish changed', async () => {
        // Arrange
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Hand typed', pt: 'Colón' },
            translationMeta: { name: { en: manual(NAME_BEFORE), pt: ai(NAME_NOW) } }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it('never overwrites a filled pair without meta', async () => {
        // Arrange: no translationMeta at all, so nothing says the AI wrote it.
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Typed long ago', pt: 'Digitado' },
            translationMeta: null
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
    });

    it('makes no provider call for a row whose machine pairs are all in sync', async () => {
        // Arrange: three fields, six AI pairs, every hash current.
        const summary = 'Ciudad termal sobre el río Uruguay';
        const description = 'Una descripción larga de Colón y sus playas.';
        mockDb({
            name: NAME_NOW,
            summary,
            description,
            nameI18n: { es: NAME_NOW, en: 'Colon', pt: 'Colón' },
            summaryI18n: { es: summary, en: 'Spa town', pt: 'Cidade termal' },
            descriptionI18n: { es: description, en: 'Long text', pt: 'Texto longo' },
            translationMeta: {
                name: { en: ai(NAME_NOW), pt: ai(NAME_NOW) },
                summary: { en: ai(summary), pt: ai(summary) },
                description: { en: ai(description), pt: ai(description) }
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(result.translated).toBe(0);
        expect(createConfiguredAiService).not.toHaveBeenCalled();
        expect(mockGenerateText).not.toHaveBeenCalled();
    });
});

describe('batchTranslate — hashless machine pairs (HOS-3202)', () => {
    /** The prod shape of an AI pair written before HOS-2658: no `sourceHash`. */
    const hashlessAi = { autoTranslated: true, translatedAt: AT, provider: 'openai', model: 'm' };

    it('re-translates a hashless machine pair once and writes it with a hash', async () => {
        // Arrange: `en` is a pre-HOS-2658 AI pair, `pt` a manual pair with no hash.
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Colon', pt: 'Colón digitado' },
            translationMeta: {
                name: { en: hashlessAi, pt: { autoTranslated: false, translatedAt: AT } }
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert: only `en` is sent and written, carrying the current hash.
        expect(result.translated).toBe(1);
        expect(mockGenerateText).toHaveBeenCalledTimes(1);
        expect(writtenPairs()).toEqual(['name:en']);
        const [write] = (writeTranslationPairs as Mock).mock.calls[0]?.[0]?.writes ?? [];
        expect(write).toMatchObject({ origin: 'ai', sourceHash: hashOf(NAME_NOW) });
    });

    it('leaves a row alone when its only hashless pair is manual', async () => {
        // Arrange
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Typed', pt: 'Digitado' },
            translationMeta: {
                name: {
                    en: { autoTranslated: false, translatedAt: AT },
                    pt: { autoTranslated: false, translatedAt: AT }
                }
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });
});

describe('batchTranslate — stale SEO pairs (HOS-3199)', () => {
    it('re-translates a stale machine SEO title in both locales', async () => {
        // Arrange
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Colon', pt: 'Colón' },
            seo: { title: SEO_TITLE_NOW },
            seoI18n: { en: { title: 'Old EN title of Colón beaches' }, pt: { title: 'Old' } },
            translationMeta: {
                name: { en: ai(NAME_NOW), pt: ai(NAME_NOW) },
                seoTitle: { en: ai(SEO_TITLE_BEFORE), pt: ai(SEO_TITLE_BEFORE) }
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.translated).toBe(1);
        expect(mockGenerateText).toHaveBeenCalledTimes(2);
        expect(writtenPairs()).toEqual(['seoTitle:en', 'seoTitle:pt']);
    });

    it('never refills an SEO value the SeoEditor cleared (manual-empty pair)', async () => {
        // Arrange: `en` cleared in the SeoEditor, `pt` typed there.
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Colon', pt: 'Colón' },
            seo: { title: SEO_TITLE_NOW },
            seoI18n: { en: { title: '' }, pt: { title: 'Colón: praias, termas e muito mais' } },
            translationMeta: {
                name: { en: ai(NAME_NOW), pt: ai(NAME_NOW) },
                seoTitle: { en: manual(SEO_TITLE_BEFORE), pt: manual(SEO_TITLE_BEFORE) }
            }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it('never overwrites an SEO value typed before HOS-3199 (no meta)', async () => {
        // Arrange
        mockDb({
            name: NAME_NOW,
            nameI18n: { es: NAME_NOW, en: 'Colon', pt: 'Colón' },
            seo: { title: SEO_TITLE_NOW },
            seoI18n: { en: { title: EN_SEO_TITLE }, pt: { title: EN_SEO_TITLE } },
            translationMeta: { name: { en: ai(NAME_NOW), pt: ai(NAME_NOW) } }
        });

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: 'admin-1' });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
    });
});
