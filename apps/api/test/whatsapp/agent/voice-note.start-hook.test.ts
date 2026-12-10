/**
 * The transcription start hook of the voice-note transcriber: called once,
 * right before the paid speech-to-text call, and never for a refusal. It is
 * what puts the 👀 reaction on an accepted voice note.
 */
import { describe, expect, it, vi } from 'vitest';
import {
    createVoiceNoteTranscriber,
    VOICE_NOTE_MAX_BYTES
} from '../../../src/whatsapp/agent/voice-note';
import { oggClip } from '../channel/ogg-fixture';

function setup(options: { readonly fileSize?: number; readonly usedToday?: number } = {}) {
    const order: string[] = [];
    const transcribeAudio = vi.fn(async () => {
        order.push('transcribeAudio');
        return { text: 'hola', model: 'gpt-transcribe', provider: 'openai' as const };
    });
    const transcribe = createVoiceNoteTranscriber({
        getMedia: () => ({
            getMediaInfo: async () => ({
                ok: true,
                url: 'https://lookaside.fbsbx.com/x',
                mimeType: 'audio/ogg; codecs=opus',
                fileSize: options.fileSize ?? 20_000
            }),
            downloadMedia: async () => ({ ok: true, bytes: oggClip(12) })
        }),
        getAiService: async () => ({ transcribeAudio }),
        metering: {
            recordUsage: vi.fn(async () => ({ id: 'u-1' })),
            checkCeiling: vi.fn(async () => undefined),
            loadRateOverrides: vi.fn(async () => undefined)
        },
        dailyCap: {
            loadLimit: async () => 5,
            countReserved: async () => options.usedToday ?? 0,
            reserve: async ({ limit }) => (options.usedToday ?? 0) < limit
        },
        now: () => new Date('2026-12-09T12:00:00Z')
    });
    const onTranscriptionStart = vi.fn(() => {
        order.push('start');
    });
    const run = () =>
        transcribe({
            inbound: { id: 'in-1', mediaId: 'media-1' },
            userId: 'u',
            onTranscriptionStart
        });
    return { run, onTranscriptionStart, transcribeAudio, order };
}

describe('createVoiceNoteTranscriber: start hook', () => {
    it('fires once, right before the speech-to-text call', async () => {
        // Arrange
        const { run, onTranscriptionStart, order } = setup();

        // Act
        const outcome = await run();

        // Assert
        expect(outcome).toEqual({ kind: 'ok', text: 'hola' });
        expect(onTranscriptionStart).toHaveBeenCalledTimes(1);
        expect(order).toEqual(['start', 'transcribeAudio']);
    });

    it('does not fire for a note over the size cap', async () => {
        // Arrange
        const { run, onTranscriptionStart } = setup({ fileSize: VOICE_NOTE_MAX_BYTES + 1 });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'too_long' });
        expect(onTranscriptionStart).not.toHaveBeenCalled();
    });

    it('does not fire past the daily cap', async () => {
        // Arrange
        const { run, onTranscriptionStart } = setup({ usedToday: 5 });

        // Act + Assert
        expect(await run()).toEqual({ kind: 'daily_limit' });
        expect(onTranscriptionStart).not.toHaveBeenCalled();
    });

    it('still transcribes when the hook throws', async () => {
        // Arrange
        const { run, onTranscriptionStart, transcribeAudio } = setup();
        onTranscriptionStart.mockImplementation(() => {
            throw new Error('boom');
        });

        // Act
        const outcome = await run();

        // Assert
        expect(outcome).toEqual({ kind: 'ok', text: 'hola' });
        expect(transcribeAudio).toHaveBeenCalledTimes(1);
    });
});
