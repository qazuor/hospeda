/**
 * Speech-to-text metering (HOS-2923): cost per audio second and the
 * `audio_seconds` column of the usage row. The storage layer is mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/storage/index.js', () => ({
    insertAiUsage: vi.fn()
}));

import * as storageModule from '../../src/storage/index.js';
import { calculateCostMicroUsd } from '../../src/usage/cost-calculator.js';
import { MODEL_RATES } from '../../src/usage/model-rates.js';
import { recordAiUsage } from '../../src/usage/usage-recorder.js';

const mockInsertAiUsage = storageModule.insertAiUsage as ReturnType<typeof vi.fn>;

describe('calculateCostMicroUsd with audio seconds', () => {
    it('prices a transcription by audio seconds × the per-second rate', () => {
        // Act
        const result = calculateCostMicroUsd({
            provider: 'openai',
            model: 'gpt-transcribe',
            promptTokens: 0,
            completionTokens: 0,
            audioSeconds: 30
        });

        // Assert
        expect(result).toEqual({ costMicroUsd: 30 * 75, rated: true });
    });

    it('rounds a fractional duration to an integer µUSD cost', () => {
        // Act
        const result = calculateCostMicroUsd({
            provider: 'openai',
            model: 'gpt-4o-mini-transcribe',
            promptTokens: 0,
            completionTokens: 0,
            audioSeconds: 2.5
        });

        // Assert
        expect(result.costMicroUsd).toBe(125);
        expect(Number.isInteger(result.costMicroUsd)).toBe(true);
    });

    it('lets an ai_settings override replace the in-code audio rate', () => {
        // Act
        const result = calculateCostMicroUsd({
            provider: 'groq',
            model: 'whisper-large-v3-turbo',
            promptTokens: 0,
            completionTokens: 0,
            audioSeconds: 60,
            rateOverrides: {
                'whisper-large-v3-turbo': {
                    inputMicroUsdPerMillionTokens: 0,
                    outputMicroUsdPerMillionTokens: 0,
                    microUsdPerAudioSecond: 11
                }
            }
        });

        // Assert
        expect(result).toEqual({ costMicroUsd: 660, rated: true });
    });

    it('reports a transcription model with no audio rate as unrated', () => {
        // Act
        const result = calculateCostMicroUsd({
            provider: 'openai',
            model: 'gpt-4o-mini',
            promptTokens: 0,
            completionTokens: 0,
            audioSeconds: 10
        });

        // Assert
        expect(result).toEqual({ costMicroUsd: 0, rated: false });
    });

    it('keeps token pricing unchanged when no audio seconds are given', () => {
        // Act
        const result = calculateCostMicroUsd({
            provider: 'openai',
            model: 'gpt-4o-mini',
            promptTokens: 250,
            completionTokens: 180
        });

        // Assert
        expect(result).toEqual({ costMicroUsd: 146, rated: true });
    });

    it('declares integer audio rates for the OpenAI transcription models', () => {
        // Assert
        for (const model of [
            'gpt-transcribe',
            'gpt-4o-mini-transcribe',
            'gpt-4o-transcribe',
            'whisper-1'
        ]) {
            const rate = MODEL_RATES[model]?.microUsdPerAudioSecond;
            expect(Number.isInteger(rate), model).toBe(true);
            expect(rate ?? 0, model).toBeGreaterThan(0);
        }
    });
});

describe('recordAiUsage with audio seconds', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockInsertAiUsage.mockResolvedValue({ id: 'row-1' });
    });

    it('stores the cost and the whole audio seconds of a transcription', async () => {
        // Act
        await recordAiUsage({
            userId: 'user-1',
            feature: 'whatsapp_transcription',
            provider: 'openai',
            model: 'gpt-transcribe',
            promptTokens: 0,
            completionTokens: 0,
            audioSeconds: 12.2,
            latencyMs: 900,
            status: 'success'
        });

        // Assert
        const passed = mockInsertAiUsage.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(passed.costEstimateMicroUsd).toBe(Math.round(12.2 * 75));
        expect(passed.audioSeconds).toBe(13);
        expect(passed.feature).toBe('whatsapp_transcription');
    });

    it('stores a null audio_seconds for a text call', async () => {
        // Act
        await recordAiUsage({
            userId: 'user-1',
            feature: 'chat',
            provider: 'openai',
            model: 'gpt-4o-mini',
            promptTokens: 1,
            completionTokens: 1,
            latencyMs: 10,
            status: 'success'
        });

        // Assert
        const passed = mockInsertAiUsage.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(passed.audioSeconds).toBeNull();
    });
});
