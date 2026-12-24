/**
 * `meterTranslationSpend` row shaping (HOS-3213): paid-but-rejected spend,
 * mixed providers, no-spend and persistence-failure statuses.
 */
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../utils/ai-usage-metering.js', () => ({ meterAiUsage: vi.fn() }));

const { meterAiUsage } = await import('../../../utils/ai-usage-metering.js');
const { meterTranslationSpend } = await import('../translation-spend-metering.js');

const ok = { fieldType: 'name', locale: 'en', translatedText: 'x', success: true } as const;
const ko = { fieldType: 'name', locale: 'pt', translatedText: 'y', success: false } as const;

beforeEach(() => vi.clearAllMocks());

describe('meterTranslationSpend', () => {
    it('writes one error row with the failed spend when nothing was delivered', async () => {
        // Arrange: provider answered, output rejected afterwards (AC-19 shape).
        const result = {
            translations: [ko],
            promptTokens: 0,
            completionTokens: 0,
            provider: '',
            model: '',
            failedSpend: {
                promptTokens: 40,
                completionTokens: 15,
                provider: 'openai',
                model: 'gpt-test'
            }
        };

        // Act
        const metered = await meterTranslationSpend({
            userId: 'admin-1',
            result,
            startedAtMs: Date.now(),
            logContext: { entityId: 'e1' }
        });

        // Assert
        expect(metered).toBe(true);
        expect(meterAiUsage).toHaveBeenCalledTimes(1);
        const row = (meterAiUsage as Mock).mock.calls[0]?.[0] as Record<string, unknown>;
        expect(row.status).toBe('error');
        expect(row.provider).toBe('openai');
        expect(row.model).toBe('gpt-test');
        expect(row.promptTokens).toBe(40);
        expect(row.completionTokens).toBe(15);
        expect(row.countsTowardQuota).toBe(false);
        expect(row.feature).toBe('translate');
    });

    it('sums delivered and failed spend into one success row at the delivered provider', async () => {
        // Arrange
        const result = {
            translations: [ok, ko],
            promptTokens: 100,
            completionTokens: 50,
            provider: 'openai',
            model: 'gpt-a',
            failedSpend: {
                promptTokens: 10,
                completionTokens: 5,
                provider: 'other',
                model: 'model-b'
            }
        };

        // Act
        await meterTranslationSpend({
            userId: 'admin-1',
            result,
            startedAtMs: Date.now(),
            logContext: {}
        });

        // Assert
        const row = (meterAiUsage as Mock).mock.calls[0]?.[0] as Record<string, unknown>;
        expect(row.status).toBe('success');
        expect(row.provider).toBe('openai');
        expect(row.model).toBe('gpt-a');
        expect(row.promptTokens).toBe(110);
        expect(row.completionTokens).toBe(55);
    });

    it('downgrades a delivered request to error when persistence failed', async () => {
        // Act
        await meterTranslationSpend({
            userId: 'admin-1',
            result: {
                translations: [ok],
                promptTokens: 7,
                completionTokens: 3,
                provider: 'openai',
                model: 'gpt-a'
            },
            startedAtMs: Date.now(),
            persistenceFailed: true,
            logContext: {}
        });

        // Assert
        expect((meterAiUsage as Mock).mock.calls[0]?.[0]).toMatchObject({ status: 'error' });
    });

    it('writes nothing when no provider call spent tokens', async () => {
        // Act
        const metered = await meterTranslationSpend({
            userId: 'admin-1',
            result: {
                translations: [ko],
                promptTokens: 0,
                completionTokens: 0,
                provider: '',
                model: ''
            },
            startedAtMs: Date.now(),
            logContext: {}
        });

        // Assert
        expect(metered).toBe(false);
        expect(meterAiUsage).not.toHaveBeenCalled();
    });
});
