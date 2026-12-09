/**
 * Voice-note transcription of the WhatsApp assistant (HOS-2923, spec 8.3).
 *
 * Turns an inbound audio row into either the text the agent receives or the
 * reason it cannot: the 1 MB size cap (before and during the download), the
 * 2-minute duration cap (P-1, read from the OGG container), then one
 * speech-to-text call routed by `ai_settings` under `whatsapp_transcription`.
 *
 * The caps FAIL CLOSED: a media type other than OGG/Opus, or a clip whose
 * duration cannot be read (truncated, crafted, not one complete stream), is
 * never transcribed; a duration the provider reports past the cap still gets
 * no agent run, and the call is billed on that reported duration.
 *
 * The audio only lives in memory for the length of this call (P-4): it is
 * never written to disk, the database, Cloudinary or a log. Logs carry ids,
 * sizes and durations only, never the transcript.
 *
 * Bounded in time so it fits the inbound row's lease together with the agent
 * turn: two media calls of at most 10 s each plus a transcription of at most
 * {@link VOICE_NOTE_TRANSCRIBE_TIMEOUT_MS}, ahead of the 90 s agent turn.
 *
 * @module whatsapp/agent/voice-note
 */

import {
    AiEngineError,
    AiFeatureNotConfiguredError,
    type AiService,
    NotImplementedError,
    type RecordAiUsageInput,
    type TranscribeAudioMeteringOptions
} from '@repo/ai-core';
import type { AiModelRate } from '@repo/schemas';
import { apiLogger } from '../../utils/logger';
import { readOggOpusDurationSeconds } from '../channel/ogg-opus-duration';
import type { WhatsAppMediaClient } from '../channel/whatsapp-media-client';

/** Feature the speech-to-text call is routed and metered under (a cost row, not an interaction). */
export const WHATSAPP_TRANSCRIPTION_FEATURE = 'whatsapp_transcription' as const;

/** Duration cap of a voice note (owner decision P-1). */
export const VOICE_NOTE_MAX_SECONDS = 120;

/**
 * Ceiling bitrate (bits per second) a legitimate voice note can need. WhatsApp
 * records mono Opus at 2 to 4 KB per second (16 to 32 kbps, spec section 6); 64 kbps
 * is twice the top of that range.
 */
const CEILING_BITRATE_BPS = 64_000;

/** OGG container overhead allowance on top of the audio payload. */
const CONTAINER_OVERHEAD_BYTES = 64 * 1024;

/**
 * Byte-size cap of a voice note: {@link VOICE_NOTE_MAX_SECONDS} at
 * {@link CEILING_BITRATE_BPS} plus container overhead (1,025,536 bytes).
 * Independent of the granule position the sender declares, it bounds the
 * audio sent to the provider, and so its cost, whatever the container claims.
 */
export const VOICE_NOTE_MAX_BYTES =
    (CEILING_BITRATE_BPS / 8) * VOICE_NOTE_MAX_SECONDS + CONTAINER_OVERHEAD_BYTES;

/**
 * Floor bitrate used to estimate a duration from the byte size. The granule
 * position is sender-declared, so the duration the cap and the metering use is
 * never below bytes at this rate. It is the TOP of WhatsApp's measured range
 * (4 KB/s): a genuine note is never estimated longer than it is, while a
 * crafted file that pads audio behind a short granule is.
 */
const FLOOR_BITRATE_BPS = 32_000;

/**
 * The duration the cap and the metering trust: the larger of the container's
 * granule duration and the byte-size estimate at {@link FLOOR_BITRATE_BPS}.
 *
 * @param input - Granule duration in seconds and the clip size in bytes.
 * @returns Seconds; never below what the byte size implies.
 */
export function conservativeVoiceNoteSeconds(input: {
    readonly granuleSeconds: number;
    readonly byteLength: number;
}): number {
    return Math.max(input.granuleSeconds, (input.byteLength * 8) / FLOOR_BITRATE_BPS);
}

/** Bound of the speech-to-text call (Phase 0 p95 was under 2 s). */
export const VOICE_NOTE_TRANSCRIBE_TIMEOUT_MS = 30_000;

/** Media types a voice note may have: WhatsApp records OGG/Opus; nothing else is measurable. */
const ACCEPTED_MEDIA_TYPES: ReadonlySet<string> = new Set(['audio/ogg', 'audio/opus']);

/** Language of the voice notes (Argentine Spanish; Phase 0 measured with `es`). */
const TRANSCRIPTION_LANGUAGE = 'es';

/**
 * What became of a voice note.
 * - `ok`: the transcript, trimmed and non-empty.
 * - `too_long`: over the size or duration cap; nothing was transcribed.
 * - `not_understood`: expired media, failed download, failed or empty transcript.
 * - `unavailable`: transcription cannot run at all (cost ceiling, kill switch,
 *   no provider or credential, channel not configured). Answered like an agent
 *   run that cannot start (AC-9).
 */
export type VoiceNoteOutcome =
    | { readonly kind: 'ok'; readonly text: string }
    | { readonly kind: 'too_long' }
    | { readonly kind: 'not_understood' }
    | { readonly kind: 'unavailable' };

/** Metering ports, the same the agent turn uses. */
export interface VoiceNoteMeteringPorts {
    readonly recordUsage: (input: RecordAiUsageInput) => Promise<unknown>;
    readonly checkCeiling: TranscribeAudioMeteringOptions['checkCeiling'];
    readonly loadRateOverrides: () => Promise<Readonly<Record<string, AiModelRate>> | undefined>;
    readonly onMissingRate?: RecordAiUsageInput['onMissingRate'];
}

/** Dependencies of {@link createVoiceNoteTranscriber}. */
export interface CreateVoiceNoteTranscriberInput {
    /** The media client; `null` when the WhatsApp channel is not configured. */
    readonly getMedia: () => WhatsAppMediaClient | null;
    readonly getAiService: () => Promise<Pick<AiService, 'transcribeAudio'>>;
    readonly metering: VoiceNoteMeteringPorts;
    readonly now: () => Date;
}

/** Input of the transcriber: the inbound audio row and its owner. */
export interface TranscribeVoiceNoteInput {
    readonly inbound: { readonly id: string; readonly mediaId: string | null };
    readonly userId: string;
}

/** Transcribes one voice note. */
export type TranscribeVoiceNote = (input: TranscribeVoiceNoteInput) => Promise<VoiceNoteOutcome>;

/** A failure that means transcription cannot run, as opposed to this audio failing. */
function isUnavailable(error: unknown): boolean {
    return (
        error instanceof AiEngineError ||
        error instanceof AiFeatureNotConfiguredError ||
        error instanceof NotImplementedError
    );
}

/** `audio/ogg; codecs=opus` → `audio/ogg`. */
function bareMediaType(mimeType: string): string {
    return mimeType.split(';')[0]?.trim().toLowerCase() || 'audio/ogg';
}

/**
 * Builds the voice-note transcriber the conversation handler calls.
 *
 * @param input - {@link CreateVoiceNoteTranscriberInput}
 * @returns A {@link TranscribeVoiceNote}. It never throws.
 */
export function createVoiceNoteTranscriber(
    input: CreateVoiceNoteTranscriberInput
): TranscribeVoiceNote {
    const { getMedia, getAiService, metering, now } = input;

    return async ({ inbound, userId }) => {
        const log = (message: string, extra: Record<string, unknown> = {}) =>
            apiLogger.warn({ message, inboundId: inbound.id, ...extra });
        try {
            const media = getMedia();
            if (media === null) {
                log('WhatsApp voice note: channel not configured');
                return { kind: 'unavailable' };
            }
            if (inbound.mediaId === null) return { kind: 'not_understood' };

            const info = await media.getMediaInfo({ mediaId: inbound.mediaId });
            if (!info.ok) {
                log('WhatsApp voice note: media not resolvable', { code: info.error.code });
                return { kind: 'not_understood' };
            }
            const mediaType = bareMediaType(info.mimeType);
            if (!ACCEPTED_MEDIA_TYPES.has(mediaType)) {
                // Fail closed: the duration cap can only be enforced on OGG/Opus.
                log('WhatsApp voice note: unsupported media type', { mediaType });
                return { kind: 'not_understood' };
            }
            if (info.fileSize !== undefined && info.fileSize > VOICE_NOTE_MAX_BYTES) {
                apiLogger.info({
                    message: 'WhatsApp voice note over the size cap',
                    inboundId: inbound.id,
                    bytes: info.fileSize
                });
                return { kind: 'too_long' };
            }

            const download = await media.downloadMedia({
                url: info.url,
                maxBytes: VOICE_NOTE_MAX_BYTES
            });
            if (!download.ok) {
                if (download.error.code === 'too_large') return { kind: 'too_long' };
                log('WhatsApp voice note: download failed', { code: download.error.code });
                return { kind: 'not_understood' };
            }
            const granuleSeconds = readOggOpusDurationSeconds({ bytes: download.bytes });
            if (granuleSeconds === undefined) {
                // Fail closed: an unmeasurable clip (truncated, crafted, not one
                // complete OGG/Opus stream) could bypass the duration cap.
                log('WhatsApp voice note: duration unreadable', {
                    bytes: download.bytes.byteLength
                });
                return { kind: 'not_understood' };
            }
            // The granule is sender-declared: cap and meter on the conservative value.
            const durationSeconds = conservativeVoiceNoteSeconds({
                granuleSeconds,
                byteLength: download.bytes.byteLength
            });
            if (durationSeconds > VOICE_NOTE_MAX_SECONDS) {
                apiLogger.info({
                    message: 'WhatsApp voice note over the duration cap',
                    inboundId: inbound.id,
                    seconds: Math.round(durationSeconds)
                });
                return { kind: 'too_long' };
            }

            const rateOverrides = await metering.loadRateOverrides();
            const aiService = await getAiService();
            const result = await aiService.transcribeAudio({
                feature: WHATSAPP_TRANSCRIPTION_FEATURE,
                userId,
                audio: download.bytes,
                mediaType,
                language: TRANSCRIPTION_LANGUAGE,
                abortSignal: AbortSignal.timeout(VOICE_NOTE_TRANSCRIBE_TIMEOUT_MS),
                durationHintSeconds: durationSeconds,
                metering: {
                    now,
                    recordUsage: metering.recordUsage,
                    checkCeiling: metering.checkCeiling,
                    ...(rateOverrides ? { rateOverrides } : {}),
                    ...(metering.onMissingRate ? { onMissingRate: metering.onMissingRate } : {}),
                    onRecordError: ({ error }) =>
                        log('WhatsApp voice note usage not recorded', {
                            error: error instanceof Error ? error.message : String(error)
                        })
                }
            });
            // The call is already metered on the provider's duration when it reports
            // one; a provider that measured past the cap still gets no agent run.
            if (
                result.durationSeconds !== undefined &&
                result.durationSeconds > VOICE_NOTE_MAX_SECONDS
            ) {
                log('WhatsApp voice note: provider duration over the cap', {
                    seconds: Math.round(result.durationSeconds)
                });
                return { kind: 'too_long' };
            }
            const text = result.text.trim();
            apiLogger.info({
                message: 'WhatsApp voice note transcribed',
                inboundId: inbound.id,
                bytes: download.bytes.byteLength,
                seconds: result.durationSeconds,
                empty: text.length === 0
            });
            return text.length > 0 ? { kind: 'ok', text } : { kind: 'not_understood' };
        } catch (error) {
            const unavailable = isUnavailable(error);
            apiLogger.error({
                message: unavailable
                    ? 'WhatsApp voice note: transcription unavailable'
                    : 'WhatsApp voice note: transcription failed',
                inboundId: inbound.id,
                error: error instanceof Error ? error.name : 'unknown'
            });
            return unavailable ? { kind: 'unavailable' } : { kind: 'not_understood' };
        }
    };
}
