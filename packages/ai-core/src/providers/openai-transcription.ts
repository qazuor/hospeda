/**
 * Speech-to-text against any OpenAI-compatible `/audio/transcriptions`
 * endpoint (HOS-2923): OpenAI itself, or a compatible provider reached through
 * the credential's `baseURL` (Groq and others).
 *
 * Native `fetch`, not the AI SDK's `experimental_transcribe`: the SDK forces
 * `response_format: verbose_json` and segment timestamps on every model it does
 * not list, and current OpenAI transcription models only answer `json`/`text`.
 * Sending the documented minimum (`model`, `file`, `language`,
 * `response_format: json`) is what works across OpenAI-compatible providers,
 * and it keeps one experimental SDK API out of the adapter (spec R-5).
 *
 * The audio is sent exactly as received (Phase 0: OGG/Opus voice notes need no
 * conversion) and only ever lives in memory.
 *
 * AC-4: this module MUST NOT import `@repo/db`.
 *
 * @module ai-core/providers/openai-transcription
 */

import { z } from 'zod';
import type { TranscribeAudioRequest, TranscribeAudioResponse } from './transcription.types.js';

/** Default OpenAI API root, used when the credential has no `baseURL`. */
export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1';

/**
 * Default speech-to-text model (owner decision 2026-12-09, after Phase 0).
 * The routed model always comes from `ai_settings`; this only applies to a
 * direct adapter call that names none.
 */
export const DEFAULT_TRANSCRIPTION_MODEL = 'gpt-transcribe';

/** File extension per audio media type, for the multipart file name. */
const EXTENSION_BY_MEDIA_TYPE: Readonly<Record<string, string>> = {
    'audio/ogg': 'ogg',
    'audio/opus': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'm4a',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/webm': 'webm',
    'audio/flac': 'flac'
};

/** The parts of a transcription answer that are read. Unknown fields are kept. */
const TranscriptionResponseSchema = z.looseObject({
    text: z.string(),
    duration: z.number().nonnegative().nullish(),
    language: z.string().nullish(),
    usage: z
        .union([
            z.looseObject({
                type: z.literal('tokens'),
                input_tokens: z.number().int().nonnegative(),
                output_tokens: z.number().int().nonnegative(),
                input_token_details: z
                    .looseObject({ audio_tokens: z.number().int().nonnegative().nullish() })
                    .nullish()
            }),
            z.looseObject({
                type: z.literal('duration'),
                seconds: z.number().nonnegative()
            })
        ])
        .nullish()
});

/** Input of {@link transcribeWithOpenAiCompatible}. */
export interface TranscribeWithOpenAiCompatibleInput {
    /** Decrypted API key of the routed provider. */
    readonly apiKey: string;
    /** API root of an OpenAI-compatible provider; OpenAI when absent. */
    readonly baseURL?: string;
    /** The provider-agnostic request. */
    readonly request: TranscribeAudioRequest;
}

/** Maps a media type to the file extension the endpoint infers the format from. */
function extensionFor(mediaType: string): string {
    const bare = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
    return EXTENSION_BY_MEDIA_TYPE[bare] ?? (bare.split('/')[1] || 'ogg');
}

/**
 * Transcribes one clip through an OpenAI-compatible endpoint.
 *
 * @param input - {@link TranscribeWithOpenAiCompatibleInput}
 * @returns The transcript, the model, and the duration/usage when reported.
 * @throws {Error} On a non-OK status or an answer without `text`. The message
 *   names the status only: never the audio, the key or the transcript.
 *
 * @example
 * ```ts
 * const { text } = await transcribeWithOpenAiCompatible({
 *   apiKey,
 *   request: { audio, mediaType: 'audio/ogg', model: 'gpt-transcribe', language: 'es' }
 * });
 * ```
 */
export async function transcribeWithOpenAiCompatible(
    input: TranscribeWithOpenAiCompatibleInput
): Promise<TranscribeAudioResponse> {
    const { apiKey, request } = input;
    const model = request.model ?? DEFAULT_TRANSCRIPTION_MODEL;
    const root = (input.baseURL ?? OPENAI_API_BASE_URL).replace(/\/+$/, '');
    const mediaType = request.mediaType.split(';')[0]?.trim() || 'audio/ogg';

    const form = new FormData();
    form.append('model', model);
    form.append(
        'file',
        new File([new Uint8Array(request.audio)], `audio.${extensionFor(mediaType)}`, {
            type: mediaType
        })
    );
    form.append('response_format', 'json');
    if (request.language) form.append('language', request.language);

    const response = await fetch(`${root}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        // The key must not follow a redirect of an operator-supplied address.
        ...(input.baseURL === undefined ? {} : { redirect: 'error' as const }),
        ...(request.abortSignal ? { signal: request.abortSignal } : {})
    });
    if (!response.ok) {
        throw new Error(`OpenAI transcription API error: ${response.status}`);
    }

    const parsed = TranscriptionResponseSchema.safeParse(
        await response.json().catch(() => undefined)
    );
    if (!parsed.success) {
        throw new Error('OpenAI transcription API returned an unexpected transcription response');
    }
    const { text, duration, language, usage } = parsed.data;
    const durationSeconds = duration ?? (usage?.type === 'duration' ? usage.seconds : undefined);
    return {
        text,
        model,
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
        ...(language && /^[a-z]{2}$/.test(language) ? { language } : {}),
        ...(usage?.type === 'tokens'
            ? {
                  usage: {
                      promptTokens: usage.input_tokens,
                      completionTokens: usage.output_tokens,
                      ...(typeof usage.input_token_details?.audio_tokens === 'number'
                          ? { audioTokens: usage.input_token_details.audio_tokens }
                          : {})
                  }
              }
            : {})
    };
}
