/**
 * Unit tests for the SEO translatable-field helpers (HOS-3189).
 */
import { SEO_DESCRIPTION_LENGTH, SEO_TITLE_LENGTH } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    buildSeoLengthInstruction,
    mergeSeoI18nValue,
    readSeoSourceText,
    readSeoTranslatedText,
    SEO_LENGTH_ERROR_CODE,
    type SeoFieldOutcome,
    seoLengthBounds,
    translateSeoFieldWithLengthCheck,
    validateManualSeoValue,
    validateSeoTranslation
} from '../seo-translation-fields.js';

const VALID_TITLE = 'Colón, Entre Ríos: beaches, hot springs and more';
const TOO_LONG_TITLE = `${VALID_TITLE} — the complete guide to every corner of the city`;

function outcome(text: string, overrides: Partial<SeoFieldOutcome> = {}): SeoFieldOutcome {
    return {
        result: { fieldType: 'seoTitle', locale: 'en', translatedText: text, success: true },
        totalTokens: 80,
        promptTokens: 50,
        completionTokens: 30,
        provider: 'stub',
        model: 'stub-model',
        ...overrides
    };
}

describe('seo-translation-fields — bounds and validation', () => {
    it('reads the bounds from the schema constants', () => {
        expect(seoLengthBounds({ field: 'seoTitle' })).toEqual(SEO_TITLE_LENGTH);
        expect(seoLengthBounds({ field: 'seoDescription' })).toEqual(SEO_DESCRIPTION_LENGTH);
        expect(SEO_TITLE_LENGTH).toEqual({ min: 30, max: 60 });
        expect(SEO_DESCRIPTION_LENGTH).toEqual({ min: 70, max: 160 });
    });

    it('accepts a title at both bounds and trims the model output', () => {
        expect(validateSeoTranslation({ field: 'seoTitle', text: 'x'.repeat(30) }).ok).toBe(true);
        expect(validateSeoTranslation({ field: 'seoTitle', text: 'x'.repeat(60) }).ok).toBe(true);
        expect(validateSeoTranslation({ field: 'seoTitle', text: `  ${VALID_TITLE}\n` })).toEqual({
            ok: true,
            value: VALID_TITLE
        });
    });

    it('rejects a title one character outside either bound, and an empty one', () => {
        expect(validateSeoTranslation({ field: 'seoTitle', text: 'x'.repeat(29) })).toEqual({
            ok: false,
            length: 29
        });
        expect(validateSeoTranslation({ field: 'seoTitle', text: 'x'.repeat(61) }).ok).toBe(false);
        expect(validateSeoTranslation({ field: 'seoTitle', text: '   ' }).ok).toBe(false);
    });

    it('checks the description against its own bounds', () => {
        expect(validateSeoTranslation({ field: 'seoDescription', text: 'x'.repeat(70) }).ok).toBe(
            true
        );
        expect(validateSeoTranslation({ field: 'seoDescription', text: 'x'.repeat(161) }).ok).toBe(
            false
        );
    });

    it('accepts an empty MANUAL value (removal) but not an out-of-bounds one', () => {
        expect(validateManualSeoValue({ field: 'seoTitle', value: '' }).ok).toBe(true);
        expect(validateManualSeoValue({ field: 'seoTitle', value: 'short' }).ok).toBe(false);
        expect(validateManualSeoValue({ field: 'seoTitle', value: VALID_TITLE }).ok).toBe(true);
    });
});

describe('seo-translation-fields — reading and merging', () => {
    it('reads the Spanish source from seo, empty when there is no override', () => {
        const row = { seo: { title: 'Título', description: 'Descripción' } };
        expect(readSeoSourceText({ row, field: 'seoTitle' }).text).toBe('Título');
        expect(readSeoSourceText({ row, field: 'seoDescription' }).text).toBe('Descripción');
        expect(readSeoSourceText({ row: { seo: null }, field: 'seoTitle' }).text).toBe('');
        expect(readSeoSourceText({ row: {}, field: 'seoTitle' }).text).toBe('');
    });

    it('reads a translated value from any stored seoI18n shape', () => {
        const seoI18n = { en: { title: 'Title' }, pt: null };
        expect(readSeoTranslatedText({ seoI18n, field: 'seoTitle', locale: 'en' }).text).toBe(
            'Title'
        );
        expect(readSeoTranslatedText({ seoI18n, field: 'seoTitle', locale: 'pt' }).text).toBe('');
        expect(
            readSeoTranslatedText({ seoI18n: null, field: 'seoDescription', locale: 'en' }).text
        ).toBe('');
    });

    it('merges one pair keeping the other locale and the other key', () => {
        const { seoI18n } = mergeSeoI18nValue({
            current: { en: { description: 'EN description' }, pt: { title: 'PT title' } },
            field: 'seoTitle',
            locale: 'en',
            value: 'EN title'
        });
        expect(seoI18n).toEqual({
            en: { title: 'EN title', description: 'EN description' },
            pt: { title: 'PT title' }
        });
    });

    it('merges into a null seoI18n', () => {
        expect(
            mergeSeoI18nValue({ current: null, field: 'seoDescription', locale: 'pt', value: 'd' })
                .seoI18n
        ).toEqual({ pt: { description: 'd' } });
    });

    it('states the bounds and the rejected length in the retry instruction', () => {
        const { instruction } = buildSeoLengthInstruction({
            field: 'seoDescription',
            previousLength: 190
        });
        expect(instruction).toContain('between 70 and 160 characters');
        expect(instruction).toContain('190 characters');
    });
});

describe('translateSeoFieldWithLengthCheck', () => {
    it('returns the first valid output without a retry', async () => {
        // Arrange
        const attempt = vi.fn().mockResolvedValue(outcome(`${VALID_TITLE}\n`));

        // Act
        const result = await translateSeoFieldWithLengthCheck({
            field: 'seoTitle',
            sourceText: 'Título',
            attempt
        });

        // Assert
        expect(attempt).toHaveBeenCalledTimes(1);
        expect(attempt).toHaveBeenCalledWith({
            lengthInstruction: expect.stringContaining('between 30 and 60 characters')
        });
        expect(result.result).toEqual({
            fieldType: 'seoTitle',
            locale: 'en',
            translatedText: VALID_TITLE,
            success: true
        });
    });

    it('retries once with the length instruction and sums both calls on success', async () => {
        // Arrange
        const attempt = vi
            .fn()
            .mockResolvedValueOnce(outcome(TOO_LONG_TITLE))
            .mockResolvedValueOnce(outcome(VALID_TITLE));

        // Act
        const result = await translateSeoFieldWithLengthCheck({
            field: 'seoTitle',
            sourceText: 'Título',
            attempt
        });

        // Assert
        expect(attempt).toHaveBeenCalledTimes(2);
        const retryInput = attempt.mock.calls[1]?.[0] as { lengthInstruction?: string };
        expect(retryInput.lengthInstruction).toContain('between 30 and 60 characters');
        expect(result.result.success).toBe(true);
        expect(result.result.translatedText).toBe(VALID_TITLE);
        expect(result.promptTokens).toBe(100);
        expect(result.completionTokens).toBe(60);
        expect(result.totalTokens).toBe(160);
    });

    it('fails with SEO_LENGTH_OUT_OF_RANGE after one retry, billing both calls', async () => {
        // Arrange
        const attempt = vi.fn().mockResolvedValue(outcome(TOO_LONG_TITLE));

        // Act
        const result = await translateSeoFieldWithLengthCheck({
            field: 'seoTitle',
            sourceText: 'Título en español',
            attempt
        });

        // Assert
        expect(attempt).toHaveBeenCalledTimes(2);
        expect(result.result.success).toBe(false);
        expect(result.result.translatedText).toBe('Título en español');
        expect(result.result.error).toContain(SEO_LENGTH_ERROR_CODE);
        expect(result.promptTokens).toBe(0);
        expect(result.paidFailure).toEqual({
            promptTokens: 100,
            completionTokens: 60,
            provider: 'stub',
            model: 'stub-model'
        });
    });

    it('does not retry when the provider call itself failed', async () => {
        // Arrange
        const failed = outcome('Título', {
            result: {
                fieldType: 'seoTitle',
                locale: 'en',
                translatedText: 'Título',
                success: false,
                error: 'boom'
            },
            provider: null,
            model: null
        });
        const attempt = vi.fn().mockResolvedValue(failed);

        // Act
        const result = await translateSeoFieldWithLengthCheck({
            field: 'seoTitle',
            sourceText: 'Título',
            attempt
        });

        // Assert
        expect(attempt).toHaveBeenCalledTimes(1);
        expect(result).toBe(failed);
    });
});
