/**
 * The admin batch meters its provider spend (HOS-3213).
 *
 * `batchTranslate` calls `translateEntity` directly, so before HOS-3213 the
 * 35-destination and 129-accommodation staging runs left no `ai_usage` row.
 * Provider, writer and the meter are mocked: the assertions are on what the
 * batch hands the meter, one row per translated entity.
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
const { meterAiUsage } = await import('../../utils/ai-usage-metering.js');
const { batchTranslate } = await import('../ai-translate.service.js');

const ADMIN_ID = 'admin-user-1';

/** `getDb()` answering the page query (`orderBy`) with `ids` and each row read with its row. */
function mockDb(rows: ReadonlyArray<Record<string, unknown>>) {
    let read = 0;
    (getDb as Mock).mockReturnValue({
        select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockReturnValue({
                    orderBy: vi.fn().mockReturnValue({
                        limit: vi.fn().mockResolvedValue(rows.map((r) => ({ id: r.id })))
                    }),
                    limit: vi.fn().mockImplementation(async () => [rows[read++ % rows.length]])
                })
            })
        })
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    (writeTranslationPairs as Mock).mockResolvedValue({
        written: [],
        skippedManual: [],
        found: true
    });
    (createConfiguredAiService as Mock).mockResolvedValue({
        generateText: mockGenerateText,
        streamText: vi.fn()
    });
    mockGenerateText.mockResolvedValue({
        text: 'Translated',
        usage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 },
        provider: 'openai',
        model: 'gpt-test',
        finishReason: 'stop'
    });
});

describe('batchTranslate — usage metering (HOS-3213)', () => {
    it('writes one translate row per translated entity, summing its provider calls', async () => {
        // Arrange: two destinations, one field (name) x two locales each = 4 calls.
        mockDb([
            { id: 'd1', name: 'Colón', nameI18n: { es: 'Colón', en: '', pt: '' } },
            { id: 'd2', name: 'Gualeguaychú', nameI18n: { es: 'Gualeguaychú', en: '', pt: '' } }
        ]);

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: ADMIN_ID });

        // Assert
        expect(result.translated).toBe(2);
        expect(mockGenerateText).toHaveBeenCalledTimes(4);
        expect(meterAiUsage).toHaveBeenCalledTimes(2);
        for (const call of (meterAiUsage as Mock).mock.calls) {
            const row = call[0] as Record<string, unknown>;
            expect(row.userId).toBe(ADMIN_ID);
            expect(row.feature).toBe('translate');
            expect(row.provider).toBe('openai');
            expect(row.model).toBe('gpt-test');
            expect(row.promptTokens).toBe(100);
            expect(row.completionTokens).toBe(60);
            expect(row.status).toBe('success');
            expect(row.countsTowardQuota).toBe(false);
        }
        const ids = (meterAiUsage as Mock).mock.calls.map(
            (c) => (c[0] as { logContext: { entityId: string } }).logContext.entityId
        );
        expect(ids.sort()).toEqual(['d1', 'd2']);
    });

    it('meters the spend as error when persistence throws after the provider answered', async () => {
        // Arrange
        mockDb([{ id: 'd1', name: 'Colón', nameI18n: { es: 'Colón', en: '', pt: '' } }]);
        (writeTranslationPairs as Mock).mockRejectedValue(new Error('db down'));

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: ADMIN_ID });

        // Assert
        expect(result.failed).toBe(1);
        expect(meterAiUsage).toHaveBeenCalledTimes(1);
        expect((meterAiUsage as Mock).mock.calls[0]?.[0]).toMatchObject({ status: 'error' });
    });

    it('writes no row for an entity that is already fully translated', async () => {
        // Arrange
        mockDb([
            {
                id: 'd1',
                name: 'Colón',
                nameI18n: { es: 'Colón', en: 'Colon', pt: 'Colón' },
                translationMeta: null
            }
        ]);

        // Act
        const result = await batchTranslate({ entityType: 'destination', userId: ADMIN_ID });

        // Assert
        expect(result.skipped).toBe(1);
        expect(mockGenerateText).not.toHaveBeenCalled();
        expect(meterAiUsage).not.toHaveBeenCalled();
    });
});
