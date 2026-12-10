/**
 * Voice-note transcription of the WhatsApp assistant (HOS-2923, spec 8.3).
 *
 * Turns an inbound audio row into either the text the agent receives or the
 * reason it cannot: the per-user daily cap (`dailyLimitPerUser` of the
 * feature, default {@link DEFAULT_DAILY_TRANSCRIPTIONS_PER_USER}), the ~1 MB
 * size cap (on the size Meta declares, then while the download streams in,
 * which is cancelled at the cap), the 2-minute duration cap (P-1, measured
 * from the Opus packets, see `ogg-opus-duration`), then one speech-to-text
 * call routed by `ai_settings` under `whatsapp_transcription`.
 *
 * The caps FAIL CLOSED: a media type other than OGG/Opus (or an unreadable
 * one), or a clip whose duration cannot be read (truncated, crafted, not one
 * complete stream), is never transcribed; a duration the provider reports past
 * the cap still gets no agent run, and the call is billed on that reported
 * duration. A transcript from the `stub` provider is never handed to the
 * agent as if the user had said it.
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
import { startOfMarketDay } from '@repo/utils';
import { apiLogger } from '../../utils/logger';
import { readOggOpusDurationSeconds } from '../channel/ogg-opus-duration';
import type { WhatsAppMediaClient } from '../channel/whatsapp-media-client';

/**
 * Feature the speech-to-text call is routed and metered under (a cost row, not
 * an interaction).
 *
 * LEGAL: the privacy policy (`privacy.json`, section `whatsappVoiceNotes`, in
 * es/en/pt) names OpenAI as the processor of the audio. Routing this feature
 * to another provider (in `ai_settings`, the admin editor or a data-migration)
 * REQUIRES changing that text first; the code cannot detect it.
 */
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
 * It bounds the memory a download takes and the bytes sent to the provider.
 * It does NOT bound the cost: the provider bills seconds, and low-bitrate or
 * DTX Opus packs far more than 2 minutes into this many bytes. The duration
 * cap, measured from the packets themselves, is what bounds the seconds.
 */
export const VOICE_NOTE_MAX_BYTES =
    (CEILING_BITRATE_BPS / 8) * VOICE_NOTE_MAX_SECONDS + CONTAINER_OVERHEAD_BYTES;

/**
 * Floor bitrate used to estimate a duration from the byte size: a second floor
 * under the container duration, so the cap and the metering never use less
 * than bytes at this rate. It is the TOP of WhatsApp's measured range
 * (4 KB/s): a genuine note is never estimated longer than it is.
 */
const FLOOR_BITRATE_BPS = 32_000;

/**
 * The duration the cap and the metering trust: the larger of the container
 * duration (itself the larger of the packet and granule durations) and the
 * byte-size estimate at {@link FLOOR_BITRATE_BPS}.
 *
 * @param input - Container duration in seconds and the clip size in bytes.
 * @returns Seconds; never below what the byte size implies.
 */
export function conservativeVoiceNoteSeconds(input: {
    readonly containerSeconds: number;
    readonly byteLength: number;
}): number {
    return Math.max(input.containerSeconds, (input.byteLength * 8) / FLOOR_BITRATE_BPS);
}

/** Voice notes transcribed per user per local day when the feature sets no `dailyLimitPerUser`. */
export const DEFAULT_DAILY_TRANSCRIPTIONS_PER_USER = 30;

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
 * - `daily_limit`: the user already had today's transcriptions; nothing was
 *   downloaded nor transcribed.
 * - `not_understood`: expired media, failed download, failed or empty transcript.
 * - `unavailable`: transcription cannot run at all (cost ceiling, kill switch,
 *   no provider or credential, channel not configured). Answered like an agent
 *   run that cannot start (AC-9).
 */
export type VoiceNoteOutcome =
    | { readonly kind: 'ok'; readonly text: string }
    | { readonly kind: 'too_long' }
    | { readonly kind: 'daily_limit' }
    | { readonly kind: 'not_understood' }
    | { readonly kind: 'unavailable' };

/** Metering ports, the same the agent turn uses. */
export interface VoiceNoteMeteringPorts {
    readonly recordUsage: (input: RecordAiUsageInput) => Promise<unknown>;
    readonly checkCeiling: TranscribeAudioMeteringOptions['checkCeiling'];
    readonly loadRateOverrides: () => Promise<Readonly<Record<string, AiModelRate>> | undefined>;
    readonly onMissingRate?: RecordAiUsageInput['onMissingRate'];
}

/** A user's daily window and limit, as the cap ports receive them. */
export interface VoiceNoteDailyWindow {
    readonly userId: string;
    readonly limit: number;
    /** Local (Argentina) midnight of today. */
    readonly from: Date;
    /** Local midnight of tomorrow. */
    readonly to: Date;
}

/**
 * Ports of the per-user daily transcription cap. The count is a cheap early
 * refusal before any download; `reserve` is the authoritative, atomic check
 * (per-user lock) that takes the slot right before the provider call.
 */
export interface VoiceNoteDailyCapPorts {
    /** The feature's `dailyLimitPerUser`; `undefined` applies the default. */
    readonly loadLimit: () => Promise<number | undefined>;
    /** Slots the user took in `[from, to)`. */
    readonly countReserved: (input: VoiceNoteDailyWindow) => Promise<number>;
    /** Takes a slot for the inbound row; `false` when none is left. Kept on failure. */
    readonly reserve: (
        input: VoiceNoteDailyWindow & { readonly inboundId: string; readonly now: Date }
    ) => Promise<boolean>;
}

/** Dependencies of {@link createVoiceNoteTranscriber}. */
export interface CreateVoiceNoteTranscriberInput {
    /** The media client; `null` when the WhatsApp channel is not configured. */
    readonly getMedia: () => WhatsAppMediaClient | null;
    readonly getAiService: () => Promise<Pick<AiService, 'transcribeAudio'>>;
    readonly metering: VoiceNoteMeteringPorts;
    readonly dailyCap: VoiceNoteDailyCapPorts;
    readonly now: () => Date;
}

/** Input of the transcriber: the inbound audio row and its owner. */
export interface TranscribeVoiceNoteInput {
    readonly inbound: { readonly id: string; readonly mediaId: string | null };
    readonly userId: string;
    /**
     * Called once, synchronously, right before the paid speech-to-text call:
     * every cap passed and the daily slot is taken. Not called for a refusal
     * (too long, daily cap, unreadable media). A throw is ignored.
     */
    readonly onTranscriptionStart?: () => void;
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

/** Runs the caller's start hook; a throw there must never cost the transcription. */
function notifyTranscriptionStart(input: {
    readonly inboundId: string;
    readonly onTranscriptionStart: (() => void) | undefined;
}): void {
    try {
        input.onTranscriptionStart?.();
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp voice note: start hook failed',
            inboundId: input.inboundId,
            error: error instanceof Error ? error.message : String(error)
        });
    }
}

/** A bare `type/subtype` media type. */
const MEDIA_TYPE_PATTERN = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

/**
 * `audio/ogg; codecs=opus` → `audio/ogg`. An empty or malformed value gives
 * `''`, which no accepted type matches (fail closed).
 */
export function bareMediaType(mimeType: string): string {
    const bare = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    return MEDIA_TYPE_PATTERN.test(bare) ? bare : '';
}

/** The user's daily window (local Argentina day) and limit. */
async function dailyWindow(input: {
    readonly dailyCap: VoiceNoteDailyCapPorts;
    readonly userId: string;
    readonly now: Date;
}): Promise<VoiceNoteDailyWindow> {
    const limit = (await input.dailyCap.loadLimit()) ?? DEFAULT_DAILY_TRANSCRIPTIONS_PER_USER;
    return {
        userId: input.userId,
        limit,
        from: startOfMarketDay({ instant: input.now }),
        to: startOfMarketDay({ instant: input.now, offsetDays: 1 })
    };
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
    const { getMedia, getAiService, metering, dailyCap, now } = input;

    return async ({ inbound, userId, onTranscriptionStart }) => {
        const log = (message: string, extra: Record<string, unknown> = {}) =>
            apiLogger.warn({ message, inboundId: inbound.id, ...extra });
        try {
            const media = getMedia();
            if (media === null) {
                log('WhatsApp voice note: channel not configured');
                return { kind: 'unavailable' };
            }
            if (inbound.mediaId === null) return { kind: 'not_understood' };
            // One instant for the window AND the reservation: a download that
            // crosses midnight must not count in one day and stamp the next.
            const capInstant = now();
            const window = await dailyWindow({ dailyCap, userId, now: capInstant });
            const overDailyCap = () => {
                apiLogger.info({
                    message: 'WhatsApp voice note over the daily per-user cap',
                    inboundId: inbound.id
                });
                return { kind: 'daily_limit' } as const;
            };
            // Early refusal, before any download; `reserve` below is the real check.
            if ((await dailyCap.countReserved(window)) >= window.limit) return overDailyCap();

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
                log('WhatsApp voice note: download failed', {
                    inboundId: inbound.id,
                    code: download.error.code ?? 'unknown',
                    ...(download.error.status === undefined
                        ? {}
                        : { status: download.error.status })
                });
                return { kind: 'not_understood' };
            }
            const containerSeconds = readOggOpusDurationSeconds({ bytes: download.bytes });
            if (containerSeconds === undefined) {
                // Fail closed: an unmeasurable clip (truncated, crafted, not one
                // complete OGG/Opus stream) could bypass the duration cap.
                log('WhatsApp voice note: duration unreadable', {
                    bytes: download.bytes.byteLength
                });
                return { kind: 'not_understood' };
            }
            // Cap and meter on the conservative value (packets, granule, bytes).
            const durationSeconds = conservativeVoiceNoteSeconds({
                containerSeconds,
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

            // The slot is taken atomically right before the paid call and kept
            // whatever follows (provider error, failed usage write).
            if (!(await dailyCap.reserve({ ...window, inboundId: inbound.id, now: capInstant }))) {
                return overDailyCap();
            }
            notifyTranscriptionStart({ inboundId: inbound.id, onTranscriptionStart });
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
            if (result.provider === 'stub') {
                // A stub "transcript" is not something the user said.
                log('WhatsApp voice note: routed to the stub provider; not handed to the agent');
                return { kind: 'not_understood' };
            }
            const text = result.text.trim();
            apiLogger.info({
                message: 'WhatsApp voice note transcribed',
                inboundId: inbound.id,
                bytes: download.bytes.byteLength,
                seconds: result.durationSeconds,
                audioTokens: result.usage?.audioTokens,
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
