/**
 * Provider-agnostic speech-to-text contract (HOS-2923).
 *
 * Transcription is an OPTIONAL member of `AiProvider`, like `runAgent`: a
 * provider without speech-to-text (Anthropic) simply does not implement it.
 * A new speech-to-text provider is a new adapter implementing
 * {@link TranscribeAudioRequest} → {@link TranscribeAudioResponse} plus an
 * `ai_settings` route for the feature; callers never change.
 *
 * AC-4: this module MUST NOT import `@repo/db`, `ai`, or `@ai-sdk/*`.
 *
 * @module ai-core/providers/transcription
 */

/** Input of `AiProvider.transcribeAudio`. */
export interface TranscribeAudioRequest {
    /** The audio bytes, exactly as received (no conversion). Kept in memory only. */
    readonly audio: Uint8Array;
    /**
     * IANA media type WITHOUT parameters (e.g. `audio/ogg`, not
     * `audio/ogg; codecs=opus`). Adapters derive the file name from it.
     */
    readonly mediaType: string;
    /** Model identifier; the adapter default applies when absent. */
    readonly model?: string;
    /** ISO-639-1 language of the audio (e.g. `es`); improves accuracy and latency. */
    readonly language?: string;
    /** Cancels the provider call (turn timeout). */
    readonly abortSignal?: AbortSignal;
}

/**
 * Token usage a speech-to-text provider may report. Provider-measured, so it
 * is recorded and, when the model rate prices tokens, floors the cost.
 */
export interface TranscriptionTokenUsage {
    /** All input tokens, audio tokens included. */
    readonly promptTokens: number;
    readonly completionTokens: number;
    /** The audio share of `promptTokens`, when the provider breaks it out. */
    readonly audioTokens?: number;
}

/** Output of `AiProvider.transcribeAudio`. */
export interface TranscribeAudioResponse {
    /** The transcript. May be empty when nothing intelligible was said. */
    readonly text: string;
    /** The model that produced the transcript. */
    readonly model: string;
    /** Audio duration as reported by the provider, when it reports one. */
    readonly durationSeconds?: number;
    /** ISO-639-1 language the provider detected or was told, when reported. */
    readonly language?: string;
    /** Tokens the provider reported, when it reports them. */
    readonly usage?: TranscriptionTokenUsage;
}
