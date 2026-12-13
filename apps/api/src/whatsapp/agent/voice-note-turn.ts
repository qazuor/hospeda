/**
 * The voice-note step of a WhatsApp conversation turn (HOS-2923, spec 8.3
 * steps 3-6). Runs AFTER the 24 h window and the gate, so an audio that will
 * not be answered is never downloaded nor paid for (AC-3).
 *
 * Every refusal is a fixed reply that is NOT an interaction: no agent, no
 * `whatsapp_assistant` row, no quota (AC-4, AC-6). A transcription that cannot
 * run at all (cost ceiling, kill switch) answers like an agent run that cannot
 * start (AC-9). Past the per-user daily cap the note gets the "write it as
 * text" reply (`nonText`).
 *
 * @module whatsapp/agent/voice-note-turn
 */

import { apiLogger } from '../../utils/logger';
import { WHATSAPP_COPY } from '../copy';
import { neutralizeSystemMarker } from './conversation-context';
import { errorText, sendBestEffort, type Turn } from './conversation-turn';
import { removeVoiceNoteReaction } from './presence';

/**
 * Turns the turn's voice note into the text the agent receives.
 *
 * A row that already holds a transcript (a recovery pass after a crash) is
 * reused without transcribing again. A fresh transcript is written to the
 * row's `body`; that write is best effort, so a failure only costs a second
 * transcription on a later retry.
 *
 * @param turn - The current turn; `turn.inbound.type` is `audio`.
 * @returns The text for the agent, or `null` when a fixed reply was sent
 *   instead and the turn is over.
 */
export async function hearVoiceNote(turn: Turn): Promise<string | null> {
    const { deps, inbound, userId } = turn;
    const stored = inbound.body?.trim() ?? '';
    if (stored.length > 0) return neutralizeSystemMarker({ text: stored });

    let outcome: Awaited<ReturnType<typeof deps.voiceNotes.transcribe>>;
    try {
        outcome = await deps.voiceNotes.transcribe({
            inbound: { id: inbound.id, mediaId: inbound.mediaId },
            userId
        });
    } catch (error) {
        // The turn fails, so the 👀 must not stay on an audio that gets no answer.
        removeVoiceNoteReaction({ turn });
        throw error;
    }
    if (outcome.kind !== 'ok') {
        // The 👀 went on when the turn was allowed; a refused audio takes it back.
        removeVoiceNoteReaction({ turn });
        const text =
            outcome.kind === 'too_long'
                ? WHATSAPP_COPY.audioTooLong
                : outcome.kind === 'unavailable'
                  ? WHATSAPP_COPY.internalFailure
                  : outcome.kind === 'daily_limit'
                    ? WHATSAPP_COPY.audioDailyLimit
                    : WHATSAPP_COPY.audioNotUnderstood;
        await sendBestEffort({ turn, kind: 'reply', text });
        return null;
    }

    try {
        await deps.voiceNotes.saveTranscript({ id: inbound.id, text: outcome.text });
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp voice-note transcript not stored on the inbound row',
            inboundId: inbound.id,
            error: errorText(error)
        });
    }
    return neutralizeSystemMarker({ text: outcome.text });
}
