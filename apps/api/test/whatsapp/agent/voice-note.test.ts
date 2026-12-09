/**
 * Voice-note transcription (HOS-2923): caps, download, transcription and the
 * outcome the conversation handler answers with. Media and AI are fakes; the
 * metering ports are spies.
 */
import { AiCeilingHitError, AiFeatureDisabledError } from '@repo/ai-core';
import { describe, expect, it, vi } from 'vitest';
import {
    createVoiceNoteTranscriber,
    VOICE_NOTE_MAX_BYTES
} from '../../../src/whatsapp/agent/voice-note';
import type { WhatsAppMediaClient } from '../../../src/whatsapp/channel/whatsapp-media-client';

const NOW = new Date('2026-12-09T12:00:00Z');

/** A minimal OGG/Opus clip lasting `seconds` (one OpusHead page + one audio page). */
function oggClip(seconds: number): Uint8Array {
    const page = (granule: bigint, packet: Uint8Array) => {
        const header = new Uint8Array(28);
        header.set([0x4f, 0x67, 0x67, 0x53], 0);
        new DataView(header.buffer).setBigUint64(6, granule, true);
        header[26] = 1;
        header[27] = packet.length;
        const out = new Uint8Array(28 + packet.length);
        out.set(header, 0);
        out.set(packet, 28);
        return out;
    };
    const head = new Uint8Array(19);
    head.set(new TextEncoder().encode('OpusHead'), 0);
    const a = page(0n, head);
    const b = page(BigInt(seconds * 48_000), new Uint8Array(50));
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
}

interface SetupOptions {
    readonly fileSize?: number;
    readonly infoFails?: boolean;
    readonly downloadError?: 'too_large' | 'http_error';
    readonly bytes?: Uint8Array;
    readonly transcript?: string;
    readonly transcribeError?: Error;
}

function setup(options: SetupOptions = {}) {
    const media: WhatsAppMediaClient = {
        getMediaInfo: vi.fn(async () =>
            options.infoFails
                ? ({ ok: false, error: { code: 'not_found', status: 404 } } as const)
                : ({
                      ok: true,
                      url: 'https://lookaside.fbsbx.com/x',
                      mimeType: 'audio/ogg; codecs=opus',
                      fileSize: options.fileSize ?? 20_000
                  } as const)
        ),
        downloadMedia: vi.fn(async () =>
            options.downloadError
                ? ({ ok: false, error: { code: options.downloadError } } as const)
                : ({ ok: true, bytes: options.bytes ?? oggClip(12) } as const)
        )
    };
    const transcribeAudio = vi.fn(async () => {
        if (options.transcribeError) throw options.transcribeError;
        return {
            text: options.transcript ?? '¿cuántas consultas tengo?',
            model: 'gpt-transcribe',
            provider: 'openai' as const,
            durationSeconds: 12
        };
    });
    const metering = {
        recordUsage: vi.fn(async () => ({ id: 'u-1' })),
        checkCeiling: vi.fn(async () => undefined),
        loadRateOverrides: vi.fn(async () => ({
            'gpt-transcribe': {
                inputMicroUsdPerMillionTokens: 0,
                outputMicroUsdPerMillionTokens: 0,
                microUsdPerAudioSecond: 80
            }
        }))
    };
    const transcribe = createVoiceNoteTranscriber({
        getMedia: () => media,
        getAiService: async () => ({ transcribeAudio }),
        metering,
        now: () => NOW
    });
    const run = (mediaId: string | null = 'media-1') =>
        transcribe({ inbound: { id: 'in-1', mediaId }, userId: 'user-1' });
    return { media, transcribeAudio, metering, run };
}

describe('createVoiceNoteTranscriber', () => {
    it('downloads, transcribes in Spanish and returns the trimmed text', async () => {
        // Arrange
        const { run, transcribeAudio, media } = setup({ transcript: '  hola  ' });

        // Act
        const outcome = await run();

        // Assert
        expect(outcome).toEqual({ kind: 'ok', text: 'hola' });
        expect(media.downloadMedia).toHaveBeenCalledWith({
            url: 'https://lookaside.fbsbx.com/x',
            maxBytes: VOICE_NOTE_MAX_BYTES
        });
        expect(transcribeAudio).toHaveBeenCalledWith(
            expect.objectContaining({
                feature: 'whatsapp_transcription',
                userId: 'user-1',
                mediaType: 'audio/ogg',
                language: 'es',
                durationHintSeconds: 12
            })
        );
    });

    it('meters under whatsapp_transcription with the stored rate overrides', async () => {
        // Arrange
        const { run, transcribeAudio } = setup();

        // Act
        await run();

        // Assert
        const request = (transcribeAudio.mock.calls[0] as unknown as [Record<string, unknown>])[0];
        const metering = request.metering as Record<string, unknown>;
        expect(metering.rateOverrides).toMatchObject({
            'gpt-transcribe': { microUsdPerAudioSecond: 80 }
        });
        expect(typeof metering.recordUsage).toBe('function');
        expect(typeof metering.checkCeiling).toBe('function');
    });

    it('answers too_long when Meta declares a file over the cap, without downloading (AC-4)', async () => {
        // Arrange
        const { run, media, transcribeAudio } = setup({ fileSize: VOICE_NOTE_MAX_BYTES + 1 });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
        expect(media.downloadMedia).not.toHaveBeenCalled();
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('answers too_long when the download turns out over the cap', async () => {
        // Arrange
        const { run, transcribeAudio } = setup({ downloadError: 'too_large' });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('answers too_long for a clip over 2 minutes, without transcribing (P-1)', async () => {
        // Arrange
        const { run, transcribeAudio } = setup({ bytes: oggClip(121) });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('answers not_understood when the media expired (R-3)', async () => {
        // Arrange
        const { run, transcribeAudio } = setup({ infoFails: true });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'not_understood' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('answers not_understood for a row without a media id', async () => {
        // Arrange
        const { run, media } = setup();

        // Act + Assert
        expect(await run(null)).toEqual({ kind: 'not_understood' });
        expect(media.getMediaInfo).not.toHaveBeenCalled();
    });

    it('answers not_understood when the download fails', async () => {
        const { run } = setup({ downloadError: 'http_error' });
        expect(await run()).toEqual({ kind: 'not_understood' });
    });

    it('answers not_understood on an empty transcript (AC-6)', async () => {
        const { run } = setup({ transcript: '   ' });
        expect(await run()).toEqual({ kind: 'not_understood' });
    });

    it('answers not_understood when the provider fails (AC-6)', async () => {
        const { run } = setup({ transcribeError: new Error('upstream 500') });
        expect(await run()).toEqual({ kind: 'not_understood' });
    });

    it('answers unavailable on a cost ceiling hit (AC-9)', async () => {
        // Arrange
        const { run } = setup({
            transcribeError: new AiCeilingHitError({
                scope: 'global',
                spentMicroUsd: 10,
                ceilingMicroUsd: 5
            })
        });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'unavailable' });
    });

    it('answers unavailable when the feature is switched off', async () => {
        const { run } = setup({
            transcribeError: new AiFeatureDisabledError('whatsapp_transcription')
        });
        expect(await run()).toEqual({ kind: 'unavailable' });
    });

    it('answers unavailable when the WhatsApp channel is not configured', async () => {
        // Arrange
        const transcribe = createVoiceNoteTranscriber({
            getMedia: () => null,
            getAiService: async () => ({ transcribeAudio: vi.fn() }),
            metering: {
                recordUsage: vi.fn(),
                checkCeiling: vi.fn(),
                loadRateOverrides: vi.fn(async () => undefined)
            },
            now: () => NOW
        });

        // Act + Assert
        expect(
            await transcribe({ inbound: { id: 'in-1', mediaId: 'm' }, userId: 'user-1' })
        ).toEqual({ kind: 'unavailable' });
    });
});
