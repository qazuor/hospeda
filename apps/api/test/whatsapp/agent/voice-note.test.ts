/**
 * Voice-note transcription (HOS-2923): caps, download, transcription and the
 * outcome the conversation handler answers with. Media and AI are fakes; the
 * metering ports are spies.
 */
import { AiCeilingHitError, AiFeatureDisabledError } from '@repo/ai-core';
import { describe, expect, it, vi } from 'vitest';
import {
    bareMediaType,
    conservativeVoiceNoteSeconds,
    createVoiceNoteTranscriber,
    DEFAULT_DAILY_TRANSCRIPTIONS_PER_USER,
    VOICE_NOTE_MAX_BYTES
} from '../../../src/whatsapp/agent/voice-note';
import type { WhatsAppMediaClient } from '../../../src/whatsapp/channel/whatsapp-media-client';
import {
    concat,
    oggClip,
    oggPacketStream,
    oggPage,
    opusHead,
    opusTags
} from '../channel/ogg-fixture';

const NOW = new Date('2026-12-09T12:00:00Z');

/**
 * A valid OGG/Opus stream declaring `granuleSeconds` but carrying `payloadBytes`
 * of audio in 10 ms packets (one per page), so only the byte estimate exceeds it.
 */
function paddedClip(granuleSeconds: number, payloadBytes: number): Uint8Array {
    const pages = [
        oggPage({ granule: 0n, packet: opusHead(0), bos: true }),
        oggPage({ granule: 0n, packet: opusTags() })
    ];
    const chunk = 60_000;
    for (let left = payloadBytes; left > 0; left -= chunk) {
        const last = left <= chunk;
        pages.push(
            oggPage({
                granule: last ? BigInt(granuleSeconds * 48_000) : 0n,
                packet: new Uint8Array(Math.min(left, chunk)),
                eos: last
            })
        );
    }
    return concat(...pages);
}

interface SetupOptions {
    readonly fileSize?: number;
    readonly infoFails?: boolean;
    readonly downloadError?: 'too_large' | 'http_error';
    readonly bytes?: Uint8Array;
    readonly transcript?: string;
    readonly transcribeError?: Error;
    readonly mimeType?: string;
    readonly providerSeconds?: number;
    readonly provider?: 'openai' | 'stub';
    readonly usedToday?: number;
    readonly dailyLimit?: number;
    /** What the atomic reservation answers (default: a slot is granted). */
    readonly reserveGranted?: boolean;
}

function setup(options: SetupOptions = {}) {
    const media: WhatsAppMediaClient = {
        getMediaInfo: vi.fn(async () =>
            options.infoFails
                ? ({ ok: false, error: { code: 'not_found', status: 404 } } as const)
                : ({
                      ok: true,
                      url: 'https://lookaside.fbsbx.com/x',
                      mimeType: options.mimeType ?? 'audio/ogg; codecs=opus',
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
            provider: options.provider ?? ('openai' as const),
            durationSeconds: options.providerSeconds ?? 12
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
    const dailyCap = {
        loadLimit: vi.fn(async () => options.dailyLimit),
        countReserved: vi.fn(async () => options.usedToday ?? 0),
        reserve: vi.fn(
            async ({ limit }: { limit: number }) =>
                options.reserveGranted ?? (options.usedToday ?? 0) < limit
        )
    };
    const transcribe = createVoiceNoteTranscriber({
        getMedia: () => media,
        getAiService: async () => ({ transcribeAudio }),
        metering,
        dailyCap,
        now: () => NOW
    });
    const run = (mediaId: string | null = 'media-1') =>
        transcribe({ inbound: { id: 'in-1', mediaId }, userId: 'user-1' });
    return { media, transcribeAudio, metering, dailyCap, run };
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

    it('refuses a media type other than OGG/Opus without downloading (fail closed)', async () => {
        // Arrange
        const { run, media, transcribeAudio } = setup({ mimeType: 'audio/mpeg' });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'not_understood' });
        expect(media.downloadMedia).not.toHaveBeenCalled();
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('refuses a clip whose duration cannot be read: no end-of-stream page (fail closed)', async () => {
        // Arrange: a crafted 10-hour clip cut before its final page.
        const bytes = concat(
            oggPage({ granule: 0n, packet: opusHead(0), bos: true }),
            oggPage({ granule: BigInt(48_000 * 36_000), packet: new Uint8Array(50) })
        );
        const { run, transcribeAudio } = setup({ bytes });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'not_understood' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('refuses a non-OGG body served under an OGG media type (fail closed)', async () => {
        const { run, transcribeAudio } = setup({ bytes: new TextEncoder().encode('ID3 mp3') });
        expect(await run()).toEqual({ kind: 'not_understood' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('answers too_long when the provider reports a duration over the cap', async () => {
        // Arrange: the container says 12 s, the provider measured 130 s.
        const { run } = setup({ providerSeconds: 130 });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
    });

    it('caps the byte size at 120 s of 64 kbps plus container overhead', () => {
        expect(VOICE_NOTE_MAX_BYTES).toBe(1_025_536);
    });

    it('never estimates a genuine 32 kbps note longer than it is', () => {
        // 120 s at 4 KB/s, the top of the measured WhatsApp range.
        expect(conservativeVoiceNoteSeconds({ containerSeconds: 120, byteLength: 480_000 })).toBe(
            120
        );
    });

    it('rejects a crafted clip with a short granule but a large byte size, untranscribed', async () => {
        // Arrange: claims 3 s, carries 600 KB (150 s at 32 kbps).
        const { run, transcribeAudio } = setup({ bytes: paddedClip(3, 600_000) });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('meters on the byte estimate when it exceeds the granule duration', async () => {
        // Arrange: claims 2 s, carries 40 KB (10 s at 32 kbps).
        const bytes = paddedClip(2, 40_000);
        const { run, transcribeAudio } = setup({ bytes });

        // Act
        await run();

        // Assert
        const request = (transcribeAudio.mock.calls[0] as unknown as [Record<string, unknown>])[0];
        expect(request.durationHintSeconds).toBeCloseTo((bytes.byteLength * 8) / 32_000, 5);
        expect(request.durationHintSeconds as number).toBeGreaterThan(10);
    });

    it('rejects 1,800 s of DTX packets behind a 100 s granule, untranscribed (review B1)', async () => {
        // Arrange: ~46 KB, under every byte cap and byte estimate.
        const bytes = oggPacketStream({
            granuleSeconds: 100,
            packet: new Uint8Array([0x1b, 0x02]),
            packetCount: 15_000
        });
        const { run, transcribeAudio } = setup({ bytes });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('meters on the packet duration when it exceeds the granule', async () => {
        // Arrange: 500 x 120 ms DTX packets = 60 s behind a 5 s granule.
        const bytes = oggPacketStream({
            granuleSeconds: 5,
            packet: new Uint8Array([0x1b, 0x02]),
            packetCount: 500
        });
        const { run, transcribeAudio } = setup({ bytes });

        // Act
        await run();

        // Assert
        const request = (transcribeAudio.mock.calls[0] as unknown as [Record<string, unknown>])[0];
        expect(request.durationHintSeconds).toBeCloseTo(60, 1);
    });

    it('answers daily_limit at the default cap, before any download (review M3)', async () => {
        // Arrange
        const { run, media, transcribeAudio, dailyCap } = setup({
            usedToday: DEFAULT_DAILY_TRANSCRIPTIONS_PER_USER
        });

        // Act
        const outcome = await run();

        // Assert: counted over the local (UTC-3) day of NOW.
        expect(DEFAULT_DAILY_TRANSCRIPTIONS_PER_USER).toBe(30);
        expect(outcome).toEqual({ kind: 'daily_limit' });
        expect(dailyCap.countReserved).toHaveBeenCalledWith({
            userId: 'user-1',
            limit: 30,
            from: new Date('2026-12-09T03:00:00.000Z'),
            to: new Date('2026-12-10T03:00:00.000Z')
        });
        expect(media.getMediaInfo).not.toHaveBeenCalled();
        expect(dailyCap.reserve).not.toHaveBeenCalled();
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('honours the configured dailyLimitPerUser, including 0', async () => {
        // Arrange
        const under = setup({ dailyLimit: 5, usedToday: 4 });
        const atLimit = setup({ dailyLimit: 5, usedToday: 5 });
        const disabled = setup({ dailyLimit: 0, usedToday: 0 });

        // Act + Assert
        expect(await under.run()).toMatchObject({ kind: 'ok' });
        expect(await atLimit.run()).toEqual({ kind: 'daily_limit' });
        expect(await disabled.run()).toEqual({ kind: 'daily_limit' });
    });

    it('takes the slot atomically right before the provider call', async () => {
        // Arrange
        const { run, dailyCap, transcribeAudio } = setup();

        // Act
        await run();

        // Assert
        expect(dailyCap.reserve).toHaveBeenCalledWith({
            userId: 'user-1',
            limit: 30,
            from: new Date('2026-12-09T03:00:00.000Z'),
            to: new Date('2026-12-10T03:00:00.000Z'),
            inboundId: 'in-1',
            now: NOW
        });
        expect(dailyCap.reserve.mock.invocationCallOrder[0]).toBeLessThan(
            transcribeAudio.mock.invocationCallOrder[0] ?? 0
        );
    });

    it('answers daily_limit when a concurrent note took the last slot (reservation refused)', async () => {
        // Arrange: the early count still saw a free slot; the locked check did not.
        const { run, transcribeAudio } = setup({ usedToday: 29, reserveGranted: false });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'daily_limit' });
        expect(transcribeAudio).not.toHaveBeenCalled();
    });

    it('keeps the slot when the provider fails (the ports have no release path)', async () => {
        // Arrange
        const { run, dailyCap } = setup({ transcribeError: new Error('provider down') });

        // Act
        await run();

        // Assert: the reservation was taken once and nothing undoes it.
        expect(dailyCap.reserve).toHaveBeenCalledOnce();
        expect(Object.keys(dailyCap)).not.toContain('release');
    });

    it('never hands a stub-provider transcript to the agent (review minor 7)', async () => {
        // Arrange
        const { run } = setup({ provider: 'stub', transcript: 'texto inventado' });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'not_understood' });
    });

    it('fails closed on an empty or malformed MIME type, without downloading (review minor 6)', async () => {
        // Arrange
        const { run, media } = setup({ mimeType: '' });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'not_understood' });
        expect(media.downloadMedia).not.toHaveBeenCalled();
        for (const value of ['', ';', ' ; codecs=opus', 'audio', 'audio/', '/ogg', 'audio/og g']) {
            expect(bareMediaType(value), value).toBe('');
        }
        expect(bareMediaType('Audio/OGG; codecs=opus')).toBe('audio/ogg');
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
            dailyCap: { loadLimit: vi.fn(), countReserved: vi.fn(), reserve: vi.fn() },
            now: () => NOW
        });

        // Act + Assert
        expect(
            await transcribe({ inbound: { id: 'in-1', mediaId: 'm' }, userId: 'user-1' })
        ).toEqual({ kind: 'unavailable' });
    });
});
