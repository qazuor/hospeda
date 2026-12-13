/**
 * Transcribe-audio capability (HOS-2923): runs one speech-to-text call on an
 * already-routed provider and writes exactly one `ai_usage` row for it, priced
 * by seconds of audio.
 *
 * Routing (feature config, kill switch, ceiling, provider order) lives in
 * `engine/transcribe-route.ts`; this module only executes and meters.
 *
 * No retry and no provider fallback: a voice note is cheap to ask again, and a
 * rerun after a slow failure would double the latency the user waits.
 *
 * AC-4: this module MUST NOT import `@repo/db`, `ai`, or `@ai-sdk/*`.
 *
 * @module ai-core/capabilities/transcribe-audio
 */

import type { AiFeature, AiModelRate, AiProviderId } from '@repo/schemas';
import type { AiProvider } from '../providers/ai-provider.interface.js';
import {
    NotImplementedError,
    providerSupportsTranscription
} from '../providers/ai-provider.interface.js';
import type {
    TranscribeAudioRequest,
    TranscriptionTokenUsage
} from '../providers/transcription.types.js';
import type { MissingModelRateHook } from '../usage/model-rate-resolver.js';
import type { RecordAiUsageInput } from '../usage/usage-recorder.js';

/**
 * Metering of one transcription. The recorder and the ceiling check are
 * injected so ai-core stays free of storage (AC-4); `apps/api` passes
 * `recordAiUsage` and `checkCostCeiling`.
 */
export interface TranscribeAudioMeteringOptions {
    /** Clock supplied by the caller; also times the call's latency. */
    readonly now: () => Date;
    /** Writes one `ai_usage` row (normally `recordAiUsage`). */
    readonly recordUsage: (input: RecordAiUsageInput) => Promise<unknown>;
    /** Throws `AiCeilingHitError` when a ceiling is reached (normally `checkCostCeiling`). */
    readonly checkCeiling: (input: {
        readonly feature: AiFeature;
        readonly now: Date;
    }) => Promise<void>;
    /** Called when writing the usage row fails; the transcript is still returned. */
    readonly onRecordError?: (input: { readonly error: unknown }) => void;
    /** Optional cost-rate overrides forwarded to the recorder. */
    readonly rateOverrides?: Readonly<Record<string, AiModelRate>>;
    /** Optional missing-rate hook forwarded to the recorder. */
    readonly onMissingRate?: MissingModelRateHook;
    /** Consumer to credit when it differs from `userId` (see `RecordAiUsageInput`). */
    readonly consumerUserId?: string | null;
}

/** Capability input: the provider request plus routing and metering context. */
export interface TranscribeAudioCapabilityInput extends TranscribeAudioRequest {
    /** Feature the call is routed and metered under (e.g. `whatsapp_transcription`). */
    readonly feature: AiFeature;
    /** The user the audio belongs to. */
    readonly userId: string;
    /**
     * Duration the caller measured (e.g. from the OGG container). Prices the
     * call when the provider reports none.
     */
    readonly durationHintSeconds?: number;
    /** Usage recording and ceiling enforcement; required (fail-closed). */
    readonly metering: TranscribeAudioMeteringOptions;
}

/** Result of a transcription. Never logged by ai-core. */
export interface TranscribeAudioCapabilityOutput {
    /** The transcript; may be empty when nothing intelligible was said. */
    readonly text: string;
    /** The model that produced it. */
    readonly model: string;
    /** The provider that served it. */
    readonly provider: AiProviderId;
    /** Seconds of audio, as reported by the provider or else the caller's hint. */
    readonly durationSeconds?: number;
    /** Tokens the provider reported (audio tokens included), when it reports them. */
    readonly usage?: TranscriptionTokenUsage;
}

/** Input of {@link executeTranscribeAudio}. */
export interface ExecuteTranscribeAudioInput {
    /** The routed provider. */
    readonly provider: AiProvider;
    /** The request, with the routed model already set. */
    readonly request: TranscribeAudioCapabilityInput;
}

/** Writes a usage row, routing a recorder failure to `onRecordError`. */
async function safeRecord(input: {
    readonly metering: TranscribeAudioMeteringOptions;
    readonly row: RecordAiUsageInput;
}): Promise<void> {
    try {
        await input.metering.recordUsage(input.row);
    } catch (error) {
        input.metering.onRecordError?.({ error });
    }
}

/**
 * Transcribes the audio on the given provider and records one usage row.
 *
 * @param input - {@link ExecuteTranscribeAudioInput}
 * @returns The transcript, model, provider and the duration used for pricing.
 * @throws {NotImplementedError} If the provider has no `transcribeAudio`.
 * @throws Whatever the provider throws, after an `error` usage row is written.
 */
export async function executeTranscribeAudio(
    input: ExecuteTranscribeAudioInput
): Promise<TranscribeAudioCapabilityOutput> {
    const holder = { provider: input.provider };
    if (!providerSupportsTranscription(holder)) {
        throw new NotImplementedError('transcribeAudio');
    }
    const { feature, userId, durationHintSeconds, metering, ...providerRequest } = input.request;
    const providerId = holder.provider.id;
    const requestedModel = providerRequest.model ?? 'unknown';
    const base = {
        userId,
        consumerUserId: metering.consumerUserId ?? null,
        feature,
        provider: providerId,
        rateOverrides: metering.rateOverrides,
        onMissingRate: metering.onMissingRate
    };

    const startedAt = metering.now();
    let response: Awaited<ReturnType<typeof holder.provider.transcribeAudio>>;
    try {
        response = await holder.provider.transcribeAudio(providerRequest);
    } catch (error) {
        await safeRecord({
            metering,
            row: {
                ...base,
                model: requestedModel,
                promptTokens: 0,
                completionTokens: 0,
                // A failed call (e.g. a timeout) may still be billed: cost it on the measured audio.
                ...(durationHintSeconds === undefined ? {} : { audioSeconds: durationHintSeconds }),
                latencyMs: metering.now().getTime() - startedAt.getTime(),
                status: 'error'
            }
        });
        throw error;
    }

    const durationSeconds = response.durationSeconds ?? durationHintSeconds;
    await safeRecord({
        metering,
        row: {
            ...base,
            model: response.model,
            promptTokens: response.usage?.promptTokens ?? 0,
            completionTokens: response.usage?.completionTokens ?? 0,
            ...(durationSeconds === undefined ? {} : { audioSeconds: durationSeconds }),
            latencyMs: metering.now().getTime() - startedAt.getTime(),
            status: 'success'
        }
    });

    return {
        text: response.text,
        model: response.model,
        provider: providerId,
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
        ...(response.usage === undefined ? {} : { usage: response.usage })
    };
}
