/**
 * OpenAI-compatible speech-to-text (HOS-2923): the request the adapter sends to
 * `/audio/transcriptions` and how it reads the answer. No network: `fetch` is
 * a fake that records the call.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAiAdapter } from '../src/providers/vercel-openai.adapter.js';

const AUDIO = new Uint8Array([79, 103, 103, 83, 0, 2]);

interface RecordedCall {
    readonly url: string;
    readonly init: RequestInit;
}

function fakeFetch(input: { readonly status?: number; readonly body: unknown }) {
    const calls: RecordedCall[] = [];
    const fn = vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(input.body), {
            status: input.status ?? 200,
            headers: { 'Content-Type': 'application/json' }
        });
    });
    vi.stubGlobal('fetch', fn);
    return { calls };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('OpenAiAdapter.transcribeAudio', () => {
    it('posts the audio unchanged as multipart with model, language and json format', async () => {
        // Arrange
        const { calls } = fakeFetch({ body: { text: '¿cuántas consultas tengo?' } });
        const adapter = new OpenAiAdapter({ apiKey: 'sk-test' });

        // Act
        const result = await adapter.transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg',
            model: 'gpt-transcribe',
            language: 'es'
        });

        // Assert
        expect(result).toEqual({ text: '¿cuántas consultas tengo?', model: 'gpt-transcribe' });
        expect(calls).toHaveLength(1);
        const call = calls[0];
        expect(call?.url).toBe('https://api.openai.com/v1/audio/transcriptions');
        expect((call?.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
        const form = call?.init.body as FormData;
        expect(form.get('model')).toBe('gpt-transcribe');
        expect(form.get('language')).toBe('es');
        expect(form.get('response_format')).toBe('json');
        const file = form.get('file') as File;
        expect(file.name).toBe('audio.ogg');
        expect(file.type).toBe('audio/ogg');
        expect(new Uint8Array(await file.arrayBuffer())).toEqual(AUDIO);
    });

    it('targets an OpenAI-compatible base URL (e.g. Groq) without a double slash', async () => {
        // Arrange
        const { calls } = fakeFetch({ body: { text: 'hola' } });
        const adapter = new OpenAiAdapter({
            apiKey: 'gsk-test',
            baseURL: 'https://api.groq.com/openai/v1/'
        });

        // Act
        await adapter.transcribeAudio({ audio: AUDIO, mediaType: 'audio/ogg' });

        // Assert
        expect(calls[0]?.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions');
    });

    it('uses gpt-transcribe when the request names no model', async () => {
        // Arrange
        const { calls } = fakeFetch({ body: { text: 'hola' } });

        // Act
        const result = await new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg'
        });

        // Assert
        expect(result.model).toBe('gpt-transcribe');
        expect((calls[0]?.init.body as FormData).get('model')).toBe('gpt-transcribe');
        expect((calls[0]?.init.body as FormData).get('language')).toBeNull();
    });

    it('reads duration, ISO language and token usage when the provider reports them', async () => {
        // Arrange
        fakeFetch({
            body: {
                text: 'hola',
                duration: 12.4,
                language: 'es',
                usage: { type: 'tokens', input_tokens: 90, output_tokens: 7 }
            }
        });

        // Act
        const result = await new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg'
        });

        // Assert
        expect(result).toEqual({
            text: 'hola',
            model: 'gpt-transcribe',
            durationSeconds: 12.4,
            language: 'es',
            usage: { promptTokens: 90, completionTokens: 7 }
        });
    });

    it('reads the audio-token share when the provider breaks it out (gpt-transcribe)', async () => {
        // Arrange: gpt-transcribe reports tokens, never a duration.
        fakeFetch({
            body: {
                text: 'hola',
                usage: {
                    type: 'tokens',
                    input_tokens: 130,
                    input_token_details: { text_tokens: 10, audio_tokens: 120 },
                    output_tokens: 6
                }
            }
        });

        // Act
        const result = await new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg'
        });

        // Assert
        expect(result.durationSeconds).toBeUndefined();
        expect(result.usage).toEqual({ promptTokens: 130, completionTokens: 6, audioTokens: 120 });
    });

    it('reads the duration from a duration-type usage block (whisper style)', async () => {
        // Arrange
        fakeFetch({ body: { text: 'hola', usage: { type: 'duration', seconds: 9 } } });

        // Act
        const result = await new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg'
        });

        // Assert
        expect(result.durationSeconds).toBe(9);
    });

    it('drops a language that is not an ISO-639-1 code', async () => {
        // Arrange
        fakeFetch({ body: { text: 'hola', language: 'spanish' } });

        // Act
        const result = await new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/ogg'
        });

        // Assert
        expect(result.language).toBeUndefined();
    });

    it('throws on a non-OK status, naming the status and never the audio', async () => {
        // Arrange
        fakeFetch({ status: 400, body: { error: { message: 'bad format' } } });

        // Act + Assert
        await expect(
            new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
                audio: AUDIO,
                mediaType: 'audio/ogg'
            })
        ).rejects.toThrow(/transcription API error: 400/);
    });

    it('throws when the answer has no text', async () => {
        // Arrange
        fakeFetch({ body: { transcript: 'wrong field' } });

        // Act + Assert
        await expect(
            new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
                audio: AUDIO,
                mediaType: 'audio/ogg'
            })
        ).rejects.toThrow(/unexpected transcription response/i);
    });

    it('names the file after the media type for other containers', async () => {
        // Arrange
        const { calls } = fakeFetch({ body: { text: 'hola' } });

        // Act
        await new OpenAiAdapter({ apiKey: 'k' }).transcribeAudio({
            audio: AUDIO,
            mediaType: 'audio/mpeg'
        });

        // Assert
        expect(((calls[0]?.init.body as FormData).get('file') as File).name).toBe('audio.mp3');
    });
});
