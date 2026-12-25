/**
 * Integration test for the hashless machine-pair refresh of the admin AI
 * translation batch (HOS-3202), against a real PostgreSQL database.
 *
 * An AI pair written before HOS-2658 carries no `sourceHash` (prod,
 * 2026-12-22: 57 pairs shaped `{ autoTranslated: true, translatedAt, provider,
 * model }`). The batch re-translates it ONCE through the real writer, which
 * records the hash, so a second run finds nothing to do. A MANUAL pair without
 * a hash is never touched. Only the AI provider is stubbed.
 */
import { destinations, eq, getDb } from '@repo/db';
import { computeTranslationSourceHash } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGenerateText } = vi.hoisted(() => ({ mockGenerateText: vi.fn() }));

vi.mock('../../../src/services/ai-service.factory', () => ({
    createConfiguredAiService: vi.fn(async () => ({
        generateText: mockGenerateText,
        streamText: vi.fn()
    }))
}));

// Metering is covered by `ai-translate.metering.test.ts`; this suite has no `user` row to bill.
vi.mock('../../../src/utils/ai-usage-metering', () => ({ meterAiUsage: vi.fn() }));

const { batchTranslate } = await import('../../../src/services/ai-translate.service');
const { testDb } = await import('../../e2e/setup/test-database');

const NAME = 'Colón';
const EN_AI = 'Colon (machine, pre-HOS-2658)';
const PT_MANUAL = 'Colón digitado à mão';
const REFRESHED = 'Colón (refreshed)';
const AT = '2026-03-01T00:00:00.000Z';

async function seedDestination(): Promise<string> {
    const ts = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const [row] = await getDb()
        .insert(destinations)
        .values({
            slug: `hos3202-${ts}`,
            name: NAME,
            summary: '',
            description: '',
            destinationType: 'CITY',
            path: `/test/hos3202-${ts}`,
            pathIds: '',
            level: 4,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE',
            moderationState: 'APPROVED',
            location: { coordinates: { lat: '-32.22', long: '-58.14' } },
            nameI18n: { es: NAME, en: EN_AI, pt: PT_MANUAL },
            translationMeta: {
                name: {
                    en: {
                        autoTranslated: true,
                        translatedAt: AT,
                        provider: 'openai',
                        model: 'gpt-5.4-nano'
                    },
                    pt: { autoTranslated: false, translatedAt: AT }
                }
            }
        })
        .returning({ id: destinations.id });
    if (!row) throw new Error('seedDestination: insert returned no row');
    return row.id;
}

async function readRow(id: string) {
    const [row] = await getDb()
        .select({ nameI18n: destinations.nameI18n, translationMeta: destinations.translationMeta })
        .from(destinations)
        .where(eq(destinations.id, id));
    if (!row) throw new Error('readRow: no row');
    return row;
}

describe('batchTranslate — hashless machine pairs (HOS-3202, real DB)', () => {
    beforeAll(async () => {
        await testDb.setup();
        // The batch walks every destination: rows left by an earlier suite would be counted.
        await testDb.clean();
    });

    beforeEach(() => {
        mockGenerateText.mockReset();
        mockGenerateText.mockResolvedValue({
            text: REFRESHED,
            usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
            provider: 'stub',
            model: 'stub-model',
            finishReason: 'stop'
        });
    });

    afterEach(async () => {
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it('re-translates the hashless AI pair once, ends with its hash, and leaves the manual pair alone', async () => {
        // Arrange
        const id = await seedDestination();

        // Act: first run refreshes, second run must find nothing to do.
        const first = await batchTranslate({
            entityType: 'destination',
            batchSize: 50,
            userId: 'admin-1'
        });
        const afterFirst = await readRow(id);
        const second = await batchTranslate({
            entityType: 'destination',
            batchSize: 50,
            userId: 'admin-1'
        });

        // Assert: one provider call, for `en` only.
        expect(first.translated).toBe(1);
        expect(mockGenerateText).toHaveBeenCalledTimes(1);
        expect(afterFirst.nameI18n).toMatchObject({ es: NAME, en: REFRESHED, pt: PT_MANUAL });
        const meta = afterFirst.translationMeta as Record<string, Record<string, unknown>>;
        expect(meta.name?.en).toEqual({
            autoTranslated: true,
            translatedAt: expect.any(String),
            provider: 'stub',
            model: 'stub-model',
            sourceHash: computeTranslationSourceHash({ text: NAME }).hash
        });
        expect(meta.name?.pt).toEqual({ autoTranslated: false, translatedAt: AT });

        // Assert: now hashed and in sync, it follows the normal stale cycle.
        expect(second.translated).toBe(0);
        expect(second.skipped).toBe(1);
        expect(mockGenerateText).toHaveBeenCalledTimes(1);
    });
});
