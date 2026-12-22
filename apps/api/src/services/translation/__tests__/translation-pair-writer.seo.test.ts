/**
 * Unit tests for the SEO pairs of the single translation writer (HOS-3189).
 *
 * `seoI18n` is not an `I18nText`: one jsonb carries two fields keyed by locale
 * first. These tests lock the nested merge (the other locale and the other key
 * survive), the manual-vs-machine rule, and the SeoSchema gate.
 */
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

vi.mock('@repo/db', () => ({ getDb: vi.fn() }));
vi.mock('@repo/db/schemas', () => ({
    destinations: { id: { name: 'id' }, translationMeta: { name: 'translation_meta' } },
    events: { id: { name: 'id' }, translationMeta: { name: 'translation_meta' } },
    posts: { id: { name: 'id' }, translationMeta: { name: 'translation_meta' } }
}));

const { getDb } = await import('@repo/db');
const { writeTranslationPairs } = await import('../translation-pair-writer.js');

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const FIXED_NOW = '2026-12-22T12:00:00.000Z';

const EN_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';
const PT_TITLE = 'Colón, Entre Ríos: praias, termas e muito mais';
const EN_DESCRIPTION =
    'Plan your trip to Colón: river beaches, hot springs, the national park and where to stay nearby.';
const PT_DESCRIPTION =
    'Planeje sua viagem a Colón: praias de rio, termas, o parque nacional e onde se hospedar perto.';

interface FakeDb {
    readonly setMock: Mock;
    readonly selection: () => Record<string, unknown>;
}

function mockStoredRow(row: Record<string, unknown>): FakeDb {
    const setMock = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    const selectMock = vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({ for: vi.fn().mockResolvedValue([row]) })
        })
    });
    const tx = { select: selectMock, update: vi.fn().mockReturnValue({ set: setMock }) };
    (getDb as Mock).mockReturnValue({
        transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx))
    });
    return {
        setMock,
        selection: () => selectMock.mock.calls[0]?.[0] as Record<string, unknown>
    };
}

function writtenSet(db: FakeDb): Record<string, unknown> | undefined {
    return db.setMock.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
}

function aiWrite(field: 'seoTitle' | 'seoDescription', locale: 'en' | 'pt', value: string) {
    return {
        field,
        locale,
        value,
        origin: 'ai' as const,
        sourceHash: HASH_A,
        provider: 'stub',
        model: 'stub-model'
    };
}

describe('writeTranslationPairs — SEO pairs (HOS-3189)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.setSystemTime(new Date(FIXED_NOW));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('writes both fields in both locales into seoI18n, with ai meta per pair', async () => {
        // Arrange
        const db = mockStoredRow({ seoI18n: null, translationMeta: {} });

        // Act
        const result = await writeTranslationPairs({
            entityType: 'destination',
            entityId: 'dest-1',
            writes: [
                aiWrite('seoTitle', 'en', EN_TITLE),
                aiWrite('seoTitle', 'pt', PT_TITLE),
                aiWrite('seoDescription', 'en', EN_DESCRIPTION),
                aiWrite('seoDescription', 'pt', PT_DESCRIPTION)
            ],
            sourceMirror: { seoTitle: 'Título en español que no se copia a seoI18n' }
        });

        // Assert
        expect(result.written).toHaveLength(4);
        expect(db.selection()).toHaveProperty('seoI18n');
        const aiMeta = {
            autoTranslated: true,
            translatedAt: FIXED_NOW,
            provider: 'stub',
            model: 'stub-model',
            sourceHash: HASH_A
        };
        expect(writtenSet(db)).toEqual({
            seoI18n: {
                en: { title: EN_TITLE, description: EN_DESCRIPTION },
                pt: { title: PT_TITLE, description: PT_DESCRIPTION }
            },
            translationMeta: {
                seoTitle: { en: aiMeta, pt: aiMeta },
                seoDescription: { en: aiMeta, pt: aiMeta }
            }
        });
    });

    it('keeps the other locale and the other key of a partial seoI18n', async () => {
        // Arrange: en has only a description, pt has only a title.
        const db = mockStoredRow({
            seoI18n: { en: { description: EN_DESCRIPTION }, pt: { title: PT_TITLE } },
            translationMeta: {
                seoTitle: { pt: { autoTranslated: true, translatedAt: 'x', sourceHash: HASH_B } }
            }
        });

        // Act: only en.title is written.
        await writeTranslationPairs({
            entityType: 'event',
            entityId: 'event-1',
            writes: [aiWrite('seoTitle', 'en', EN_TITLE)]
        });

        // Assert
        const set = writtenSet(db);
        expect(set?.seoI18n).toEqual({
            en: { title: EN_TITLE, description: EN_DESCRIPTION },
            pt: { title: PT_TITLE }
        });
        expect(set?.translationMeta).toEqual({
            seoTitle: {
                pt: { autoTranslated: true, translatedAt: 'x', sourceHash: HASH_B },
                en: {
                    autoTranslated: true,
                    translatedAt: FIXED_NOW,
                    provider: 'stub',
                    model: 'stub-model',
                    sourceHash: HASH_A
                }
            }
        });
    });

    it('never overwrites a MANUAL SEO pair with an ai write', async () => {
        // Arrange
        const manualTitle = 'A hand-written English title for Colón';
        const db = mockStoredRow({
            seoI18n: { en: { title: manualTitle } },
            translationMeta: {
                seoTitle: { en: { autoTranslated: false, translatedAt: 'x', sourceHash: HASH_B } }
            }
        });

        // Act
        const result = await writeTranslationPairs({
            entityType: 'post',
            entityId: 'post-1',
            writes: [aiWrite('seoTitle', 'en', EN_TITLE), aiWrite('seoTitle', 'pt', PT_TITLE)]
        });

        // Assert
        expect(result.skippedManual).toEqual([{ field: 'seoTitle', locale: 'en' }]);
        expect(result.written).toEqual([{ field: 'seoTitle', locale: 'pt' }]);
        expect(writtenSet(db)?.seoI18n).toEqual({
            en: { title: manualTitle },
            pt: { title: PT_TITLE }
        });
    });

    it('refuses an out-of-bounds SEO value and writes nothing', async () => {
        // Arrange
        const db = mockStoredRow({ seoI18n: null, translationMeta: {} });

        // Act / Assert
        await expect(
            writeTranslationPairs({
                entityType: 'destination',
                entityId: 'dest-1',
                writes: [aiWrite('seoTitle', 'en', 'Too short')]
            })
        ).rejects.toThrow(/malformed seoI18n/);
        expect(db.setMock).not.toHaveBeenCalled();
    });

    it('rejects an SEO write to es before opening a transaction', async () => {
        // Arrange
        const db = mockStoredRow({ seoI18n: null, translationMeta: {} });

        // Act / Assert
        await expect(
            writeTranslationPairs({
                entityType: 'destination',
                entityId: 'dest-1',
                writes: [{ ...aiWrite('seoTitle', 'en', EN_TITLE), locale: 'es' }]
            })
        ).rejects.toThrow(/has no "es" translation/);
        expect(db.setMock).not.toHaveBeenCalled();
    });
    it("writes in the caller's transaction, never opening its own, when given a tx (HOS-3201)", async () => {
        // Arrange: the stored-row mock wires a tx; hand it over directly.
        mockStoredRow({ seoI18n: null, translationMeta: {} });
        const transaction = (getDb as Mock)().transaction as Mock;
        let outerTx: unknown;
        await transaction(async (tx: unknown) => {
            outerTx = tx;
        });
        transaction.mockClear();

        // Act
        const result = await writeTranslationPairs({
            entityType: 'destination',
            entityId: 'dest-1',
            writes: [{ ...aiWrite('seoTitle', 'en', EN_TITLE), origin: 'manual' as const }],
            tx: outerTx as never
        });

        // Assert
        expect(result.written).toHaveLength(1);
        expect(transaction).not.toHaveBeenCalled();
    });
});
