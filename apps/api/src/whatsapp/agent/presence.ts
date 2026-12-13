/**
 * Presence signals of the WhatsApp assistant: the typing indicator while a turn
 * runs, and the 👀 reaction on a voice note (put on at once, taken back if the audio is refused).
 *
 * Both are BEST EFFORT. They are fired and forgotten: the turn never awaits
 * them, so they add no latency to the reply, and a failure is logged (warn,
 * inbound id and error code only, never a phone number or a body) and never
 * fails the turn.
 *
 * The typing indicator (Cloud API: `status: read` plus `typing_indicator`) is
 * hidden by Meta when the next message is sent or after about 25 s. A turn can
 * run longer (transcription plus a 90 s agent bound), so it is re-sent every
 * {@link TYPING_REFRESH_MS}, at most {@link MAX_TYPING_REFRESHES} times, and
 * stops as soon as the turn sends anything or ends.
 *
 * @module whatsapp/agent/presence
 */

import { apiLogger } from '../../utils/logger';
import { toGraphRecipient } from '../channel/phone';
import type { WhatsAppClient } from '../channel/whatsapp-client';
import { type ConversationHandlerDeps, errorText, type Turn } from './conversation-turn';

/** Interval between typing-indicator refreshes: under Meta's ~25 s display time. */
export const TYPING_REFRESH_MS = 20_000;

/**
 * Refreshes after the first indicator. With it they cover about 105 s: the
 * 90 s agent bound plus a short transcription. Past that the turn is failing
 * anyway, and the indicator is left to expire.
 */
export const MAX_TYPING_REFRESHES = 4;

/** Reaction put on a voice note as soon as the turn is allowed to run. */
export const VOICE_NOTE_REACTION_EMOJI = '👀';

/** Presence port of the conversation handler. Both calls may reject; callers swallow it. */
export interface WhatsAppPresencePort {
    /** Marks the inbound message read and shows the typing indicator. */
    readonly showTyping: (input: { readonly wamid: string }) => Promise<void>;
    /** Reacts to the inbound message with one emoji. */
    readonly react: (input: {
        readonly toE164: string;
        readonly wamid: string;
        readonly emoji: string;
    }) => Promise<void>;
    /** Takes back the reaction this business put on the inbound message. */
    readonly unreact: (input: { readonly toE164: string; readonly wamid: string }) => Promise<void>;
}

/** A running typing indicator. */
export interface TypingIndicator {
    /** The same turn, except that every `send` stops the indicator first. */
    readonly turn: Turn;
    /** Stops the refreshes. Idempotent. */
    readonly stop: () => void;
}

/** Runs a presence call without awaiting it; a failure (sync or async) is logged only. */
function fireAndForget(input: {
    readonly turn: Turn;
    readonly signal: 'typing indicator' | 'voice-note reaction' | 'voice-note reaction removal';
    readonly run: () => Promise<void>;
}): Promise<void> {
    const { turn, signal, run } = input;
    const log = (error: unknown): void => {
        apiLogger.warn({
            message: `WhatsApp ${signal} not shown (best effort)`,
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
    };
    try {
        return run().catch(log);
    } catch (error) {
        log(error);
        return Promise.resolve();
    }
}

/**
 * Shows the typing indicator now and keeps it alive until the turn sends a
 * message or {@link TypingIndicator.stop} is called (always call it in a
 * `finally`). Without a presence port it does nothing.
 *
 * @param input - `turn`: the turn about to be answered by the agent.
 * @returns The wrapped turn and its `stop`.
 */
export function startTypingIndicator(input: { readonly turn: Turn }): TypingIndicator {
    const { turn } = input;
    const presence = turn.deps.presence;
    if (!presence) return { turn, stop: () => undefined };

    const wamid = turn.inbound.wamid;
    const show = (): void => {
        void fireAndForget({
            turn,
            signal: 'typing indicator',
            run: () => presence.showTyping({ wamid })
        });
    };

    let timer: ReturnType<typeof setInterval> | undefined;
    let refreshes = 0;
    const stop = (): void => {
        if (timer !== undefined) clearInterval(timer);
        timer = undefined;
    };

    show();
    timer = setInterval(() => {
        refreshes += 1;
        show();
        if (refreshes >= MAX_TYPING_REFRESHES) stop();
    }, TYPING_REFRESH_MS);

    // A refresh after a reply would show "typing" again for ~25 s: any send ends it.
    const send: ConversationHandlerDeps['send'] = (args) => {
        stop();
        return turn.deps.send(args);
    };
    return { turn: { ...turn, deps: { ...turn.deps, send } }, stop };
}

/**
 * The in-flight 👀 reaction of each voice-note turn, so a removal can wait for
 * it: both are separate POSTs and an early refusal would otherwise send the
 * removal first, leaving the 👀 on a refused audio. Keyed by the inbound row.
 */
const pendingReactions = new WeakMap<object, Promise<void>>();

/**
 * Reacts with {@link VOICE_NOTE_REACTION_EMOJI} to the turn's voice note.
 * Fire and forget; without a presence port it does nothing.
 *
 * @param input - `turn`: the voice-note turn, already past the window and the gate.
 */
export function reactToVoiceNote(input: { readonly turn: Turn }): void {
    const { turn } = input;
    const presence = turn.deps.presence;
    if (!presence) return;
    pendingReactions.set(
        turn.inbound,
        fireAndForget({
            turn,
            signal: 'voice-note reaction',
            run: () =>
                presence.react({
                    toE164: turn.toE164,
                    wamid: turn.inbound.wamid,
                    emoji: VOICE_NOTE_REACTION_EMOJI
                })
        })
    );
}

/**
 * Takes the 👀 back off a voice note that was refused after all (too long, too
 * big, not understood, ...). Fire and forget; without a presence port it does
 * nothing.
 *
 * @param input - `turn`: the voice-note turn that ended in a refusal.
 */
export function removeVoiceNoteReaction(input: { readonly turn: Turn }): void {
    const { turn } = input;
    const presence = turn.deps.presence;
    if (!presence) return;
    // Never ahead of the reaction it takes back (both settle without rejecting).
    const reacted = pendingReactions.get(turn.inbound) ?? Promise.resolve();
    pendingReactions.delete(turn.inbound);
    void reacted.then(() =>
        fireAndForget({
            turn,
            signal: 'voice-note reaction removal',
            run: () => presence.unreact({ toE164: turn.toE164, wamid: turn.inbound.wamid })
        })
    );
}

/**
 * Builds the real presence port over the Cloud API client. A missing client
 * (channel not configured) does nothing; a refused call rejects with its error
 * code only, so the log never carries Meta's message text.
 *
 * @param input - `getClient`: the client factory, `null` when not configured.
 * @returns A {@link WhatsAppPresencePort}.
 */
export function createWhatsAppPresencePort(input: {
    readonly getClient: () => Pick<
        WhatsAppClient,
        'showTypingIndicator' | 'sendReaction' | 'removeReaction'
    > | null;
}): WhatsAppPresencePort {
    return {
        async showTyping({ wamid }) {
            const client = input.getClient();
            if (!client) return;
            const result = await client.showTypingIndicator({ wamid });
            if (!result.ok) throw new Error(`typing indicator refused: ${result.error.code}`);
        },
        async react({ toE164, wamid, emoji }) {
            const client = input.getClient();
            if (!client) return;
            const result = await client.sendReaction({
                to: toGraphRecipient({ e164: toE164 }),
                wamid,
                emoji
            });
            if (!result.ok) throw new Error(`reaction refused: ${result.error.code}`);
        },
        async unreact({ toE164, wamid }) {
            const client = input.getClient();
            if (!client) return;
            const result = await client.removeReaction({
                to: toGraphRecipient({ e164: toE164 }),
                wamid
            });
            if (!result.ok) throw new Error(`reaction removal refused: ${result.error.code}`);
        }
    };
}
