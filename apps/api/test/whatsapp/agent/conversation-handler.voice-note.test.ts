/**
 * HOS-2923: voice notes through the conversation handler. The transcriber is a
 * fake port, except in AC-5 where the REAL transcriber and the REAL ai-core
 * capability run over a fake media client and the stub provider, so the
 * `whatsapp_transcription` metering row is the one production would write.
 */
import {
    AiFeatureDisabledError,
    calculateCostMicroUsd,
    executeTranscribeAudio,
    StubProvider
} from '@repo/ai-core';
import { describe, expect, it, vi } from 'vitest';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import { createVoiceNoteTranscriber } from '../../../src/whatsapp/agent/voice-note';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import { oggClip } from '../channel/ogg-fixture';
import {
    type HarnessOptions,
    inbound,
    interactionRows,
    LINK,
    makeHarness,
    NOW
} from './conversation-handler.fixtures';

const audio = (overrides: Record<string, unknown> = {}) =>
    inbound({ type: 'audio', body: null, mediaId: 'media-1', ...overrides } as never);

async function run(options: HarnessOptions = {}, row = audio()) {
    const h = makeHarness(options);
    await handleLinkedMessage({ link: LINK, inbound: row, deps: h.deps });
    return h;
}

describe('handleLinkedMessage: voice notes', () => {
    it('hands the transcript to the agent, stores it and counts one interaction (AC-5)', async () => {
        // Act
        const h = await run();

        // Assert
        expect(h.calls.indexOf('gate')).toBeLessThan(h.calls.indexOf('transcribe'));
        expect(h.calls.indexOf('transcribe')).toBeLessThan(h.calls.indexOf('runAgent'));
        const lastMessage = h.requests[0]?.messages.at(-1);
        expect(lastMessage).toEqual({ role: 'user', content: '¿cuántas consultas tengo?' });
        expect(h.saveTranscript).toHaveBeenCalledWith({
            id: 'in-1',
            text: '¿cuántas consultas tengo?'
        });
        expect(h.appended[0]?.userText).toBe('¿cuántas consultas tengo?');
        expect(interactionRows(h.usage)).toHaveLength(1);
        expect(h.sent.at(-1)?.kind).toBe('reply');
    });

    it('meters the transcription with its seconds and a positive cost through the real path (AC-5)', async () => {
        // Arrange: real transcriber + real capability; media and model are fakes.
        const holder: {
            recordUsage?: Parameters<
                typeof createVoiceNoteTranscriber
            >[0]['metering']['recordUsage'];
        } = {};
        const transcribe = createVoiceNoteTranscriber({
            getMedia: () => ({
                getMediaInfo: async () => ({
                    ok: true,
                    url: 'https://lookaside.fbsbx.com/x',
                    mimeType: 'audio/ogg; codecs=opus',
                    fileSize: 4_000
                }),
                downloadMedia: async () => ({ ok: true, bytes: oggClip(12) })
            }),
            getAiService: async () => ({
                transcribeAudio: (request) =>
                    executeTranscribeAudio({
                        // A stub answering as `openai`: a `stub` transcript is refused.
                        provider: Object.assign(
                            new StubProvider({ transcript: '¿cuántas consultas tengo?' }),
                            { id: 'openai' as const }
                        ),
                        request: { ...request, model: 'gpt-transcribe' }
                    })
            }),
            metering: {
                recordUsage: (input) => holder.recordUsage?.(input) ?? Promise.resolve(),
                checkCeiling: async () => undefined,
                loadRateOverrides: async () => undefined
            },
            dailyCap: {
                loadLimit: async () => undefined,
                countReserved: async () => 0,
                reserve: async () => true
            },
            now: () => NOW
        });

        // Act
        const h = makeHarness({ transcribe });
        holder.recordUsage = h.deps.metering.recordUsage;
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps: h.deps });

        // Assert
        const row = h.usage.find((u) => u.feature === 'whatsapp_transcription');
        expect(row).toMatchObject({ model: 'gpt-transcribe', status: 'success' });
        expect(row?.audioSeconds).toBeCloseTo(12, 5);
        const { costMicroUsd } = calculateCostMicroUsd({
            provider: row?.provider ?? '',
            model: row?.model ?? '',
            promptTokens: row?.promptTokens ?? 0,
            completionTokens: row?.completionTokens ?? 0,
            audioSeconds: row?.audioSeconds
        });
        expect(costMicroUsd).toBeGreaterThan(0);
        expect(interactionRows(h.usage)).toHaveLength(1);
    });

    it('tells the write tools the turn came from a voice note (AC-8), and only then', async () => {
        // Arrange
        const voice = makeHarness();
        const typed = makeHarness();
        const voiceSpy = vi.spyOn(voice.deps, 'buildTools');
        const typedSpy = vi.spyOn(typed.deps, 'buildTools');

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps: voice.deps });
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps: typed.deps });

        // Assert
        expect(voiceSpy.mock.calls[0]?.[0]).toMatchObject({ fromVoiceNote: true });
        expect(typedSpy.mock.calls[0]?.[0]).toMatchObject({ fromVoiceNote: false });
    });

    it('never downloads or transcribes when the gate denies (AC-3)', async () => {
        // Act
        const h = await run({
            gate: {
                decision: 'deny_not_in_plan',
                notice: { kind: 'reply', text: 'Tu plan no incluye el asistente.' }
            } as never
        });

        // Assert
        expect(h.transcribe).not.toHaveBeenCalled();
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.usage).toHaveLength(0);
    });

    it('never transcribes when the gate stays silent (AC-3)', async () => {
        const h = await run({ gate: { decision: 'silent', reason: 'x' } as never });
        expect(h.transcribe).not.toHaveBeenCalled();
    });

    it('never transcribes a note past the 24 h window', async () => {
        const h = await run({}, audio({ receivedAt: new Date(NOW.getTime() - 25 * 3_600_000) }));
        expect(h.transcribe).not.toHaveBeenCalled();
        expect(h.sent).toHaveLength(0);
    });

    it('answers audioTooLong, with no agent and no interaction (AC-4)', async () => {
        // Act
        const h = await run({ voiceNote: { kind: 'too_long' } });

        // Assert
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.audioTooLong })
        ]);
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(interactionRows(h.usage)).toHaveLength(0);
        expect(h.saveTranscript).not.toHaveBeenCalled();
    });

    it('answers audioNotUnderstood, with no agent and no interaction (AC-6)', async () => {
        // Act
        const h = await run({ voiceNote: { kind: 'not_understood' } });

        // Assert
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.audioNotUnderstood })
        ]);
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(interactionRows(h.usage)).toHaveLength(0);
    });

    it('answers the "write it as text" copy past the daily cap, uncounted (review M3)', async () => {
        // Act
        const h = await run({ voiceNote: { kind: 'daily_limit' } });

        // Assert
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.audioDailyLimit })
        ]);
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(interactionRows(h.usage)).toHaveLength(0);
    });

    it('answers internalFailure when transcription is unavailable, e.g. ceiling hit (AC-9)', async () => {
        // Act
        const h = await run({ voiceNote: { kind: 'unavailable' } });

        // Assert
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.internalFailure })
        ]);
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('maps a real kill-switched transcription to internalFailure (AC-9)', async () => {
        // Arrange
        const transcribe = createVoiceNoteTranscriber({
            getMedia: () => ({
                getMediaInfo: async () => ({
                    ok: true,
                    url: 'https://lookaside.fbsbx.com/x',
                    mimeType: 'audio/ogg',
                    fileSize: 4_000
                }),
                downloadMedia: async () => ({ ok: true, bytes: oggClip(5) })
            }),
            getAiService: async () => ({
                transcribeAudio: vi.fn(async () => {
                    throw new AiFeatureDisabledError('whatsapp_transcription');
                })
            }),
            metering: {
                recordUsage: vi.fn(),
                checkCeiling: vi.fn(),
                loadRateOverrides: async () => undefined
            },
            dailyCap: {
                loadLimit: async () => undefined,
                countReserved: async () => 0,
                reserve: async () => true
            },
            now: () => NOW
        });

        // Act
        const h = await run({ transcribe });

        // Assert
        expect(h.sent.at(-1)?.text).toBe(WHATSAPP_COPY.internalFailure);
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('reuses a transcript already stored on the row instead of transcribing again', async () => {
        // Act
        const h = await run({}, audio({ body: 'ya transcripto' }));

        // Assert
        expect(h.transcribe).not.toHaveBeenCalled();
        expect(h.requests[0]?.messages.at(-1)?.content).toBe('ya transcripto');
    });

    it('still answers when storing the transcript fails', async () => {
        // Act
        const h = await run({ saveTranscriptError: new Error('db down') });

        // Assert
        expect(h.runAgent).toHaveBeenCalledOnce();
        expect(interactionRows(h.usage)).toHaveLength(1);
    });

    it('keeps answering an empty text with non_text (no transcription for texts)', async () => {
        // Act
        const h = await run({}, inbound({ body: '   ' }));

        // Assert
        expect(h.transcribe).not.toHaveBeenCalled();
        expect(h.sent[0]).toMatchObject({ kind: 'non_text', text: WHATSAPP_COPY.nonText });
    });
});
