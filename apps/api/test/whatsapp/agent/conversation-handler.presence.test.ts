/**
 * Presence signals of the conversation handler: the typing indicator while the
 * agent answers (refreshed on a long turn, stopped by the reply) and the 👀
 * reaction on a voice note (first, then removed if the audio is refused). Both are best effort:
 * a failing presence call never costs the reply.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConversationHandlerDeps } from '../../../src/whatsapp/agent/conversation-handler';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import {
    MAX_TYPING_REFRESHES,
    TYPING_REFRESH_MS,
    VOICE_NOTE_REACTION_EMOJI,
    type WhatsAppPresencePort
} from '../../../src/whatsapp/agent/presence';
import type { TranscribeVoiceNote } from '../../../src/whatsapp/agent/voice-note';
import type { WhatsAppGateResult } from '../../../src/whatsapp/gate/whatsapp-assistant-gate';
import {
    type HarnessOptions,
    inbound,
    LINK,
    makeHarness,
    PHONE
} from './conversation-handler.fixtures';

const audio = () =>
    inbound({ type: 'audio', body: null, mediaId: 'media-1' } as Partial<
        Parameters<typeof inbound>[0]
    >);

/** A transcriber that accepts the audio and answers with a transcript. */
const acceptingTranscriber: TranscribeVoiceNote = async () => {
    return { kind: 'ok', text: '¿cuántas consultas tengo?' };
};

function presenceSpies(overrides: Partial<WhatsAppPresencePort> = {}) {
    return {
        showTyping: vi.fn(overrides.showTyping ?? (async () => undefined)),
        react: vi.fn(overrides.react ?? (async () => undefined)),
        unreact: vi.fn(overrides.unreact ?? (async () => undefined))
    };
}

function setup(options: HarnessOptions = {}, presence = presenceSpies()) {
    const h = makeHarness(options);
    const deps: ConversationHandlerDeps = { ...h.deps, presence };
    return { h, deps, presence };
}

/** A deferred agent: `runAgent` waits for `release()` before running the script. */
function deferAgent(h: ReturnType<typeof makeHarness>, deps: ConversationHandlerDeps) {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const slowDeps: ConversationHandlerDeps = {
        ...deps,
        getAiService: async () => ({
            runAgent: async (request) => {
                await gate;
                return h.runAgent(request);
            }
        })
    };
    return { slowDeps, release };
}

afterEach(() => {
    vi.useRealTimers();
});

describe('handleLinkedMessage: presence signals', () => {
    it('shows the typing indicator on the inbound wamid for a text turn, without a reaction', async () => {
        // Arrange
        const { h, deps, presence } = setup();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps });

        // Assert
        expect(presence.showTyping).toHaveBeenCalledWith({ wamid: 'wamid.A' });
        expect(presence.react).not.toHaveBeenCalled();
        expect(presence.unreact).not.toHaveBeenCalled();
        expect(h.sent.at(-1)?.kind).toBe('reply');
    });

    it('shows the typing indicator and reacts 👀 for an accepted voice note', async () => {
        // Arrange
        const { h, deps, presence } = setup({ transcribe: acceptingTranscriber });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });

        // Assert
        expect(presence.showTyping).toHaveBeenCalledWith({ wamid: 'wamid.A' });
        expect(presence.react).toHaveBeenCalledTimes(1);
        expect(presence.react).toHaveBeenCalledWith({
            toE164: PHONE,
            wamid: 'wamid.A',
            emoji: VOICE_NOTE_REACTION_EMOJI
        });
        expect(presence.unreact).not.toHaveBeenCalled();
        expect(h.sent.at(-1)?.kind).toBe('reply');
    });

    it('reacts 👀 BEFORE showing the typing indicator on a voice note', async () => {
        // Arrange: both calls record into one ordered log.
        const order: string[] = [];
        const presence = presenceSpies({
            react: async () => {
                order.push('react');
            },
            showTyping: async () => {
                order.push('typing');
            }
        });
        const { deps } = setup({ transcribe: acceptingTranscriber }, presence);

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });

        // Assert
        expect(order).toEqual(['react', 'typing']);
    });

    it('sends the removal only after the reaction settled (no race on an early refusal)', async () => {
        // Arrange: the reaction POST is slow, the refusal is immediate.
        let settleReact: () => void = () => undefined;
        const reacting = new Promise<void>((resolve) => {
            settleReact = resolve;
        });
        const presence = presenceSpies({ react: () => reacting });
        const { deps } = setup({ voiceNote: { kind: 'daily_limit' } }, presence);

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const before = presence.unreact.mock.calls.length;
        settleReact();
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Assert
        expect(before).toBe(0);
        expect(presence.unreact).toHaveBeenCalledTimes(1);
    });

    it('takes the reaction back and rethrows when the transcriber throws', async () => {
        // Arrange
        const { deps, presence } = setup({
            transcribe: async () => {
                throw new Error('stt down');
            }
        });

        // Act
        const run = handleLinkedMessage({ link: LINK, inbound: audio(), deps });
        await run.catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Assert
        expect(presence.react).toHaveBeenCalledTimes(1);
        expect(presence.unreact).toHaveBeenCalledTimes(1);
    });

    it('reacts before the audio is even transcribed (not on a transcription hook)', async () => {
        // Arrange: a transcriber that never fires the start hook.
        const { deps, presence } = setup({
            transcribe: async () => ({ kind: 'ok', text: 'hola' })
        });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });

        // Assert
        expect(presence.react).toHaveBeenCalledTimes(1);
    });

    it.each([
        'too_long',
        'daily_limit',
        'not_understood'
    ] as const)('reacts to a voice note refused as %s, then takes the reaction back', async (kind) => {
        // Arrange
        const { h, deps, presence } = setup({ voiceNote: { kind } });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });
        await Promise.resolve();

        // Assert
        expect(presence.react).toHaveBeenCalledTimes(1);
        expect(presence.unreact).toHaveBeenCalledTimes(1);
        expect(presence.unreact).toHaveBeenCalledWith({ toE164: PHONE, wamid: 'wamid.A' });
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.sent).toHaveLength(1);
    });

    it('sends no presence signal when the gate denies the message (quota)', async () => {
        // Arrange
        const gate = {
            decision: 'deny_limit',
            notice: { kind: 'quota_cut_off', text: 'Llegaste al límite.' }
        } as unknown as WhatsAppGateResult;
        const { deps, presence } = setup({ gate, transcribe: acceptingTranscriber });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });

        // Assert
        expect(presence.showTyping).not.toHaveBeenCalled();
        expect(presence.react).not.toHaveBeenCalled();
        expect(presence.unreact).not.toHaveBeenCalled();
    });

    it('refreshes the indicator during a long turn and stops once the reply left', async () => {
        // Arrange
        vi.useFakeTimers();
        const { h, deps, presence } = setup();
        const { slowDeps, release } = deferAgent(h, deps);

        // Act: the agent takes ~45 s.
        const turn = handleLinkedMessage({ link: LINK, inbound: inbound(), deps: slowDeps });
        await vi.advanceTimersByTimeAsync(TYPING_REFRESH_MS * 2 + 5_000);
        const duringTurn = presence.showTyping.mock.calls.length;
        release();
        await turn;
        await vi.advanceTimersByTimeAsync(TYPING_REFRESH_MS * 5);

        // Assert: first call + two refreshes, then nothing after the reply.
        expect(duringTurn).toBe(3);
        expect(presence.showTyping).toHaveBeenCalledTimes(3);
        expect(h.sent.at(-1)?.kind).toBe('reply');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('stops refreshing as soon as the reply is sent, before the turn ends', async () => {
        // Arrange: storing the history hangs after the reply left.
        vi.useFakeTimers();
        const { h, deps, presence } = setup();
        let releaseStore: () => void = () => undefined;
        const store = new Promise<void>((resolve) => {
            releaseStore = resolve;
        });
        const slowStore: ConversationHandlerDeps = {
            ...deps,
            history: {
                ...deps.history,
                appendTurn: async (input) => {
                    await store;
                    return deps.history.appendTurn(input);
                }
            }
        };

        // Act
        const turn = handleLinkedMessage({ link: LINK, inbound: inbound(), deps: slowStore });
        await vi.advanceTimersByTimeAsync(0);
        const atReply = presence.showTyping.mock.calls.length;
        await vi.advanceTimersByTimeAsync(TYPING_REFRESH_MS * 3);
        releaseStore();
        await turn;

        // Assert
        expect(h.sent.at(-1)?.kind).toBe('reply');
        expect(atReply).toBe(1);
        expect(presence.showTyping).toHaveBeenCalledTimes(1);
    });

    it('caps the refreshes on a turn that runs past them', async () => {
        // Arrange
        vi.useFakeTimers();
        const { h, deps, presence } = setup();
        const { slowDeps, release } = deferAgent(h, { ...deps, turnTimeoutMs: 10 * 60_000 });

        // Act
        const turn = handleLinkedMessage({ link: LINK, inbound: inbound(), deps: slowDeps });
        await vi.advanceTimersByTimeAsync(TYPING_REFRESH_MS * (MAX_TYPING_REFRESHES + 3));
        release();
        await turn;

        // Assert
        expect(presence.showTyping).toHaveBeenCalledTimes(1 + MAX_TYPING_REFRESHES);
    });

    it('stops the indicator when the turn ends in the failure copy', async () => {
        // Arrange
        vi.useFakeTimers();
        const { h, deps, presence } = setup({ agentError: new Error('provider down') });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps });
        await vi.advanceTimersByTimeAsync(TYPING_REFRESH_MS * 3);

        // Assert
        expect(presence.showTyping).toHaveBeenCalledTimes(1);
        expect(h.sent.at(-1)?.kind).toBe('reply');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('still answers when every presence call fails, async or sync', async () => {
        // Arrange
        const presence = presenceSpies({
            showTyping: async () => {
                throw new Error('typing indicator refused: unknown');
            },
            react: () => {
                throw new Error('reaction refused: rate_limited');
            },
            unreact: () => {
                throw new Error('reaction removal refused: rate_limited');
            }
        });
        const { h, deps } = setup({ transcribe: acceptingTranscriber }, presence);

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps });
        await Promise.resolve();

        // Assert
        expect(presence.showTyping).toHaveBeenCalled();
        expect(presence.react).toHaveBeenCalled();
        expect(h.runAgent).toHaveBeenCalledTimes(1);
        expect(h.sent.at(-1)?.kind).toBe('reply');
        expect(h.appended).toHaveLength(1);
    });

    it('works without a presence port (deps that do not provide one)', async () => {
        // Arrange
        const h = makeHarness({ transcribe: acceptingTranscriber });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: audio(), deps: h.deps });

        // Assert
        expect(h.sent.at(-1)?.kind).toBe('reply');
    });
});
