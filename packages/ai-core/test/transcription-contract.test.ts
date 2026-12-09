/**
 * Provider-agnostic transcription contract (HOS-2923): the optional
 * `transcribeAudio` member, its type guard, and the stub that implements it.
 */
import { describe, expect, it } from 'vitest';
import {
    type AiProvider,
    AnthropicAdapter,
    providerSupportsTranscription,
    StubProvider
} from '../src/index.js';

const AUDIO = new Uint8Array([79, 103, 103, 83]);

describe('providerSupportsTranscription', () => {
    it('is true for a provider that implements transcribeAudio', () => {
        // Arrange
        const holder: { readonly provider: AiProvider } = { provider: new StubProvider() };

        // Act + Assert
        expect(providerSupportsTranscription(holder)).toBe(true);
    });

    it('is false for a provider without speech-to-text (Anthropic)', () => {
        // Arrange
        const holder: { readonly provider: AiProvider } = {
            provider: new AnthropicAdapter({ apiKey: 'test-key' })
        };

        // Act + Assert
        expect(providerSupportsTranscription(holder)).toBe(false);
    });
});

describe('StubProvider.transcribeAudio', () => {
    it('returns the configured transcript with the requested model', async () => {
        // Arrange
        const provider = new StubProvider({ transcript: '¿cuántas consultas tengo?' });

        // Act
        const result = await provider.transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg',
            model: 'gpt-transcribe',
            language: 'es'
        });

        // Assert
        expect(result).toEqual({ text: '¿cuántas consultas tengo?', model: 'gpt-transcribe' });
    });

    it('answers a fixed placeholder transcript when none is configured', async () => {
        // Act
        const result = await new StubProvider().transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg'
        });

        // Assert
        expect(result.text.length).toBeGreaterThan(0);
        expect(result.model).toBe('stub-transcribe');
    });
});
