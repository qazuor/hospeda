/**
 * The turn of the WhatsApp conversation handler and its side-effect helpers
 * (HOS-2185 T-047, HOS-2783): the ports, the per-message context, the
 * best-effort sends and the interaction record plus attribution. Split out of
 * `conversation-handler.ts` (which re-exports the public names) to keep both
 * files under the size limit; the behaviour is the handler's.
 *
 * @module whatsapp/agent/conversation-turn
 */

import type {
    AiService,
    AiToolCallRecord,
    RecordAiUsageInput,
    RunAgentMeteringOptions
} from '@repo/ai-core';
import type { AiMessageToolCall, SelectWhatsappLink } from '@repo/db';
import type { AiModelRate } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { apiLogger } from '../../utils/logger';
import type { OutboundKind } from '../channel/outbound-sender';
import type { WhatsAppListMessage } from '../channel/whatsapp-list';
import type { WhatsAppGateNotice, WhatsAppGateResult } from '../gate/whatsapp-assistant-gate';
import type { WhatsAppQuotaTerm } from '../gate/whatsapp-quota-terms';
import type { ReleasableReplyWindowPort } from '../linking/reply-window';
import type {
    InboundProcessorDeps,
    InboundRow,
    SendReplyResult
} from '../processing/inbound-processor';
import type { ButtonReplyResult } from './confirmation-resolver';
import {
    buildButtonOutcomeNote,
    buildQuotaNoticeNote,
    type PendingPreview
} from './conversation-context';
import type {
    appendNote,
    appendTurn,
    getOrCreateConversation,
    loadRecentMessages
} from './history-store';
import type { WhatsAppPresencePort } from './presence';
import type { buildAgentTools } from './tool-adapter';
import type { TranscribeVoiceNote } from './voice-note';

/** Feature of the ONE `ai_usage` row that counts an interaction (spec 6.7). */
export const WHATSAPP_INTERACTION_FEATURE = 'whatsapp_assistant' as const;

/** Feature every model step is recorded and ceiling-checked under (spec 6.2). */
export const WHATSAPP_STEP_FEATURE = 'whatsapp_assistant_step' as const;

/** Ports of the conversation handler; injected so tests use fakes. */
export interface ConversationHandlerDeps {
    readonly now: () => Date;
    /** Sends a fixed-copy or model text to the sender (the processor's `sendReply`). */
    readonly send: InboundProcessorDeps['sendReply'];
    /** Sends an interactive list (HOS-2971 «menu»), with the same window check as `send`. */
    readonly sendList: (input: {
        readonly userId: string;
        readonly toE164: string;
        readonly inboundId: string;
        readonly kind: OutboundKind;
        readonly list: WhatsAppListMessage;
    }) => Promise<SendReplyResult>;
    /**
     * Pilot allowlist (`HOSPEDA_WHATSAPP_PILOT_USER_IDS`), read by the «menu»
     * (HOS-2971), which skips the gate but not its pilot rule.
     */
    readonly pilotUserIds: () => readonly string[] | undefined;
    /** Rate brake of the «menu» replies (HOS-2971), keyed by number and menu target. */
    readonly menuBrake: ReleasableReplyWindowPort;
    /**
     * Builds the actor of the linked user (permission-based, never role-based).
     * `null` means the account may no longer act (banned or soft-deleted): the
     * message gets silence.
     */
    readonly buildActor: (input: { readonly userId: string }) => Promise<Actor | null>;
    /** The access gate (T-046). */
    readonly evaluateGate: (input: {
        readonly userId: string;
        readonly phone: string;
        readonly now: Date;
    }) => Promise<WhatsAppGateResult>;
    /** Resolves an Enviar / Cancelar tap without the model (T-036). */
    readonly resolveButton: (input: {
        readonly actor: Actor;
        readonly buttonId: string;
        readonly now: Date;
    }) => Promise<ButtonReplyResult>;
    /** Whether an answer to this inbound message already left (retry guard). */
    readonly wasAnswered: (input: { readonly inboundId: string }) => Promise<boolean>;
    readonly getAiService: () => Promise<Pick<AiService, 'runAgent'>>;
    /** The resolved system prompt: content plus guardrails. */
    readonly resolveSystemPrompt: () => Promise<string>;
    readonly history: {
        readonly getOrCreateConversation: typeof getOrCreateConversation;
        readonly loadRecentMessages: typeof loadRecentMessages;
        readonly appendTurn: typeof appendTurn;
        /** Records a button tap in the history (HOS-2902). */
        readonly appendNote: typeof appendNote;
    };
    /**
     * The user's previews still awaiting an Enviar / Cancelar tap (HOS-2901).
     * Read-only: the model is told about them, it can never resolve them.
     */
    readonly listPendingPreviews: (input: {
        readonly userId: string;
        readonly now: Date;
    }) => Promise<readonly PendingPreview[]>;
    readonly buildTools: typeof buildAgentTools;
    /** Global bound of one agent run; defaults to {@link WHATSAPP_AGENT_TURN_TIMEOUT_MS}. */
    readonly turnTimeoutMs?: number;
    readonly metering: {
        /**
         * Writes one `ai_usage` row (normally `recordAiUsage`) and returns it: its
         * id is what the quota attribution points at (HOS-2783 spec 6.6).
         */
        readonly recordUsage: (
            input: RecordAiUsageInput
        ) => Promise<{ readonly id: string } | null | undefined>;
        /** Throws `AiCeilingHitError` when a ceiling is reached. */
        readonly checkCeiling: RunAgentMeteringOptions['checkCeiling'];
        readonly loadRateOverrides: () => Promise<
            Readonly<Record<string, AiModelRate>> | undefined
        >;
        readonly onMissingRate?: RecordAiUsageInput['onMissingRate'];
    };
    /**
     * Attributes a recorded interaction to the quota term it consumed (HOS-2783
     * spec 6.6; normally `attributeWhatsAppInteraction`). Must never throw.
     */
    readonly attributeInteraction: (input: {
        readonly userId: string;
        readonly aiUsageId: string;
        readonly inboundMessageId: string;
        readonly terms: readonly WhatsAppQuotaTerm[];
        readonly now: Date;
    }) => Promise<unknown>;
    /**
     * Voice notes (HOS-2923): the transcriber, and the write of the transcript
     * into the audio row's `body` (for the history and for a recovery pass,
     * which then does not transcribe the same note again).
     */
    readonly voiceNotes: {
        readonly transcribe: TranscribeVoiceNote;
        readonly saveTranscript: (input: {
            readonly id: string;
            readonly text: string;
        }) => Promise<unknown>;
    };
    /**
     * Typing indicator and voice-note reaction (best effort, never awaited by
     * the turn). Absent: no presence signal is sent.
     */
    readonly presence?: WhatsAppPresencePort;
}

/** Input of {@link handleLinkedMessage}. */
export interface HandleLinkedMessageInput {
    /** The sender's active link. */
    readonly link: Pick<SelectWhatsappLink, 'userId' | 'phoneE164'>;
    /** The claimed inbound row. */
    readonly inbound: InboundRow;
    readonly deps: ConversationHandlerDeps;
}

/** Everything one step of the flow needs. */
export interface Turn {
    readonly userId: string;
    readonly actor: Actor;
    readonly toE164: string;
    readonly inbound: InboundRow;
    readonly deps: ConversationHandlerDeps;
}

/** A loggable message for any thrown value. */
export const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/** Maps the run's tool calls to what the history stores (never raw tool output). */
export function toStoredToolCalls(records: readonly AiToolCallRecord[]): AiMessageToolCall[] {
    return records.map((record) => {
        const input =
            typeof record.input === 'object' && record.input !== null
                ? (record.input as Record<string, unknown>)
                : {};
        const base = { toolName: record.toolName, stepIndex: record.stepIndex, input };
        if (record.status === 'error') {
            return { ...base, status: 'error', errorMessage: record.error };
        }
        // The adapter hands a refusal (not found, validation) to the model as data.
        const refusal = record.output as { status?: unknown; message?: unknown } | null;
        if (refusal?.status === 'error') {
            return {
                ...base,
                status: 'error',
                errorMessage: typeof refusal.message === 'string' ? refusal.message : 'refused'
            };
        }
        return { ...base, status: 'ok' };
    });
}

/**
 * Sends a reply that must not fail the row: a failure is logged only.
 *
 * @returns Whether the reply left.
 */
export async function sendBestEffort(input: {
    readonly turn: Turn;
    readonly kind: OutboundKind;
    readonly text: string;
    /** HOS-2783: the quota-set identity a quota notice is stored with. */
    readonly quotaKey?: string;
}): Promise<boolean> {
    const { turn, kind, text, quotaKey } = input;
    try {
        const sent = await turn.deps.send({
            userId: turn.userId,
            toE164: turn.toE164,
            inboundId: turn.inbound.id,
            kind,
            text,
            ...(quotaKey ? { quotaKey } : {})
        });
        if (sent.ok) return true;
        apiLogger.warn({
            message: 'WhatsApp reply not sent',
            inboundId: turn.inbound.id,
            kind,
            code: sent.code
        });
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp reply could not be sent',
            inboundId: turn.inbound.id,
            kind,
            error: errorText(error)
        });
    }
    return false;
}

/** Hands the not-in-plan slot back. Never throws: the row is finished either way. */
export async function releaseNoticeSlot(input: {
    readonly turn: Turn;
    readonly release: () => Promise<void>;
}): Promise<void> {
    try {
        await input.release();
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp not-in-plan slot could not be released',
            inboundId: input.turn.inbound.id,
            error: errorText(error)
        });
    }
}

/**
 * Counts one interaction and attributes it to a quota term (HOS-2783). Never
 * throws: the answer already left. An attribution that fails leaves the
 * interaction counted as monthly, logged by the attribution itself.
 */
export async function recordInteraction(input: {
    readonly turn: Turn;
    /** The quota terms the gate saw, in consumption order. */
    readonly terms: readonly WhatsAppQuotaTerm[];
    readonly provider: string;
    readonly model: string;
    readonly startedAt: Date;
    readonly rateOverrides: Readonly<Record<string, AiModelRate>> | undefined;
}): Promise<void> {
    const { turn, startedAt, rateOverrides } = input;
    const { deps } = turn;
    let aiUsageId: string | undefined;
    try {
        const row = await deps.metering.recordUsage({
            userId: turn.userId,
            feature: WHATSAPP_INTERACTION_FEATURE,
            provider: input.provider,
            model: input.model,
            // Spend is on the step rows; this row only counts the interaction.
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: Math.max(0, deps.now().getTime() - startedAt.getTime()),
            status: 'success',
            ...(rateOverrides ? { rateOverrides } : {}),
            ...(deps.metering.onMissingRate ? { onMissingRate: deps.metering.onMissingRate } : {})
        });
        aiUsageId = row?.id;
    } catch (error) {
        apiLogger.error({
            message: 'WhatsApp interaction not recorded; the answer was already sent',
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
        return;
    }
    if (!aiUsageId) return;
    try {
        await deps.attributeInteraction({
            userId: turn.userId,
            aiUsageId,
            inboundMessageId: turn.inbound.id,
            terms: input.terms,
            now: deps.now()
        });
    } catch (error) {
        // The port must not throw; this is the belt for a port that does.
        apiLogger.error({
            message: 'WhatsApp interaction not attributed; it counts as monthly',
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
    }
}

/**
 * Sends the model's answer. Never throws.
 *
 * @returns Whether the answer left. When it did not, the row is finished
 *   anyway (uncounted, unstored): the failure is logged for the operator.
 */
export async function sendFinalReply(input: {
    readonly turn: Turn;
    readonly text: string;
}): Promise<boolean> {
    const { turn, text } = input;
    try {
        const sent = await turn.deps.send({
            userId: turn.userId,
            toE164: turn.toE164,
            inboundId: turn.inbound.id,
            kind: 'reply',
            text
        });
        if (sent.ok) return true;
        apiLogger.warn({
            message: 'WhatsApp answer could not be delivered; row finished uncounted',
            inboundId: turn.inbound.id,
            code: sent.code
        });
    } catch (error) {
        apiLogger.error({
            message: 'WhatsApp answer could not be sent; row finished uncounted',
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
    }
    return false;
}

/**
 * Stores one assistant-side note in the history so the next turn knows what
 * happened outside the model (HOS-2902 button taps, HOS-2903 quota notices).
 * Best effort: whatever the note records already happened, so a failure here is
 * logged only.
 */
export async function storeNote(input: {
    readonly turn: Turn;
    readonly text: string;
    readonly failure: string;
}): Promise<void> {
    const { turn, text, failure } = input;
    try {
        const { conversationId } = await turn.deps.history.getOrCreateConversation({
            userId: turn.userId
        });
        await turn.deps.history.appendNote({ conversationId, text });
    } catch (error) {
        apiLogger.warn({
            message: failure,
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
    }
}

/** Stores the tap in the history so the next turn knows it happened (HOS-2902). */
export async function recordButtonOutcome(input: {
    readonly turn: Turn;
    readonly result: ButtonReplyResult;
}): Promise<void> {
    const { turn, result } = input;
    await storeNote({
        turn,
        text: buildButtonOutcomeNote({ outcome: result.outcome, toolName: result.toolName }),
        failure: 'WhatsApp button outcome not stored in the history'
    });
}

/**
 * Sends a quota notice (80% warning or cut-off) and, when it left, stores it in
 * the history (HOS-2903): the model never saw these, so asked "what is 40 of
 * 50?" it could not tell it was the system's own notice.
 */
export async function sendQuotaNotice(input: {
    readonly turn: Turn;
    readonly notice: WhatsAppGateNotice;
}): Promise<void> {
    const { turn, notice } = input;
    const delivered = await sendBestEffort({ turn, ...notice });
    if (!delivered) return;
    await storeNote({
        turn,
        text: buildQuotaNoticeNote({ noticeText: notice.text }),
        failure: 'WhatsApp quota notice not stored in the history'
    });
}
