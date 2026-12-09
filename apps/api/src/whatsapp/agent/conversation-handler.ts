/**
 * Conversation handler of the WhatsApp assistant (HOS-2185 T-047, spec 6.5
 * steps 2-6, 6.7, G-1, AC-7, AC-10, AC-11, AC-12).
 *
 * Runs after linking, for a sender that has an active link. Order:
 *
 * 1. A message already answered (a retry after a crash) does nothing. Neither
 *    does one from an account that may no longer act (banned or soft-deleted):
 *    silence, no gate, no model, no tool, row finished.
 * 2. A button reply goes to {@link ConversationHandlerDeps.resolveButton}: no
 *    model, no gate, never counted. Its text is never given to the model, not
 *    even when the payload is missing.
 * 3. A text whose 24 h reply window already closed (a late recovery) finishes
 *    without a gate or a model call. Otherwise it goes through the gate
 *    (T-046): silent sends nothing, a deny sends its notice, and the agent is
 *    not called for either.
 *    A voice note is transcribed only past both (HOS-2923, `voice-note-turn.ts`).
 * 4. The agent runs with the stored history and the tools the user may use.
 *    Every model step is metered (`whatsapp_assistant_step`).
 * 5. The answer is sent, the turn is stored, and ONE `ai_usage` row
 *    (`whatsapp_assistant`, zero tokens) counts the interaction. The 80%
 *    warning, when the gate asked for it, goes last.
 *
 * Failure model (see the processor): a returned promise marks the row `done`,
 * a thrown error leaves it for the recovery cron.
 * - The agent failing, hitting a cost ceiling, ending with no text or being
 *   blocked by the injection guard is ANSWERED with a friendly text and is not
 *   an interaction: nothing is counted or stored.
 * - Once the agent ran, nothing is thrown: its steps are metered and a write
 *   tool may already have stored a pending action and sent its confirmation
 *   buttons, so a recovery pass would repeat them. A final reply that cannot
 *   be delivered (any reason) is logged and finishes the row uncounted and
 *   unstored. Only reads BEFORE the agent (gate, actor, history) throw.
 * - After the answer left, storing the history or counting failing is logged
 *   and never thrown: a retry would send the answer twice.
 * - Button results and notices never throw on a send failure: the button
 *   already ran and the notice is best effort.
 *
 * Logs carry ids only, never message bodies or phone numbers.
 *
 * @module whatsapp/agent/conversation-handler
 */

import {
    AiCeilingHitError,
    type AiToolCallRecord,
    type RunAgentMeteringOptions
} from '@repo/ai-core';
import { type AiMessageToolCall, type WhatsappLinkModel, whatsappLinkModel } from '@repo/db';
import type { AiMessage } from '@repo/schemas';
import { apiLogger } from '../../utils/logger';
import { WHATSAPP_WINDOW_MS } from '../channel/outbound-sender';
import { InvalidWhatsAppPhoneError, normalizeWhatsAppPhone } from '../channel/phone';
import { WHATSAPP_COPY } from '../copy';
import type { WhatsAppGateNotice } from '../gate/whatsapp-assistant-gate';
import type { ConversationPort } from '../processing/inbound-processor';
import { buildWhatsAppToolContext } from './channel-context';
import type { ButtonReplyResult } from './confirmation-resolver';
import {
    buildButtonOutcomeNote,
    buildPendingContext,
    buildQuotaNoticeNote,
    neutralizeSystemMarker
} from './conversation-context';
import {
    type ConversationHandlerDeps,
    errorText,
    type HandleLinkedMessageInput,
    recordInteraction,
    releaseNoticeSlot,
    sendBestEffort,
    sendFinalReply,
    type Turn,
    WHATSAPP_STEP_FEATURE
} from './conversation-turn';
import { hearVoiceNote } from './voice-note-turn';

export {
    type ConversationHandlerDeps,
    type HandleLinkedMessageInput,
    WHATSAPP_INTERACTION_FEATURE,
    WHATSAPP_STEP_FEATURE
} from './conversation-turn';

/** Max model steps of one agent run. */
export const WHATSAPP_AGENT_MAX_STEPS = 8;

/**
 * Global bound of one agent run. The inbound row's lease (`INBOUND_LEASE_MS`)
 * has no renewal operation, so the run must end well inside it: past this the
 * loop stops at its next step boundary and the user gets the failure copy. The
 * lease is kept at least 3x this value so sending, storing and counting fit in
 * the margin.
 */
export const WHATSAPP_AGENT_TURN_TIMEOUT_MS = 90_000;

/** A button reply: resolved without the model, not counted (spec 6.5 step 5, 6.7). */
async function handleButton(turn: Turn): Promise<void> {
    const { deps, inbound, actor } = turn;
    // Only the payload names the action. A missing one reads as an expired action.
    const result = await deps.resolveButton({
        actor,
        buttonId: inbound.buttonPayload ?? '',
        now: deps.now()
    });
    // The action already ran: a failed send must not trigger a second resolve.
    await sendBestEffort({ turn, kind: result.kind, text: result.text });
    await recordButtonOutcome({ turn, result });
}

/**
 * Stores one assistant-side note in the history so the next turn knows what
 * happened outside the model (HOS-2902 button taps, HOS-2903 quota notices).
 * Best effort: whatever the note records already happened, so a failure here is
 * logged only.
 */
async function storeNote(input: {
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
async function recordButtonOutcome(input: {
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
async function sendQuotaNotice(input: {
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

/**
 * The system prompt plus, while previews wait for a tap, the block that tells
 * the model so (HOS-2901). A failed read degrades to the plain prompt.
 */
async function systemWithPendingContext(turn: Turn): Promise<string> {
    const { deps } = turn;
    const system = await deps.resolveSystemPrompt();
    try {
        const pending = await deps.listPendingPreviews({
            userId: turn.userId,
            now: deps.now()
        });
        const context = buildPendingContext({ pending });
        return context.length > 0 ? `${system}\n\n${context}` : system;
    } catch (error) {
        apiLogger.warn({
            message: 'WhatsApp pending previews could not be read; prompt left plain',
            inboundId: turn.inbound.id,
            error: errorText(error)
        });
        return system;
    }
}

/** Maps the run's tool calls to what the history stores (never raw tool output). */
function toStoredToolCalls(records: readonly AiToolCallRecord[]): AiMessageToolCall[] {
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

/** Runs the model for one text. Returns `null` when the run itself failed. */
async function runAgentTurn(input: {
    readonly turn: Turn;
    readonly text: string;
    readonly fromVoiceNote: boolean;
}) {
    const { turn, text, fromVoiceNote } = input;
    const { deps, userId, toE164, inbound, actor } = turn;

    // Infrastructure reads before any send: an error here propagates for a retry.
    const { conversationId } = await deps.history.getOrCreateConversation({ userId });
    const stored = await deps.history.loadRecentMessages({ conversationId });
    const rateOverrides = await deps.metering.loadRateOverrides();
    const messages: AiMessage[] = [
        ...stored.messages
            .filter((message) => message.content.length > 0)
            .map((message) => ({
                role: message.role,
                content:
                    message.role === 'user'
                        ? neutralizeSystemMarker({ text: message.content })
                        : message.content
            })),
        { role: 'user', content: text }
    ];
    const tools = deps.buildTools({
        actor,
        context: buildWhatsAppToolContext({ locale: 'es' }),
        now: deps.now,
        reply: { toE164, inboundId: inbound.id },
        fromVoiceNote
    });

    const startedAt = deps.now();
    const turnTimeoutMs = deps.turnTimeoutMs ?? WHATSAPP_AGENT_TURN_TIMEOUT_MS;
    const deadline = startedAt.getTime() + turnTimeoutMs;
    // The ceiling check runs before every model step: past the deadline it stops
    // the loop there, so a run that outlived the timeout cannot keep calling the
    // model or its tools after the row was finished.
    const checkCeiling: RunAgentMeteringOptions['checkCeiling'] = async (args) => {
        if (deps.now().getTime() >= deadline) {
            throw new AiCeilingHitError({
                scope: 'feature',
                feature: args.feature,
                spentMicroUsd: 0,
                ceilingMicroUsd: 0
            });
        }
        return deps.metering.checkCeiling(args);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const system = await systemWithPendingContext(turn);
        const aiService = await deps.getAiService();
        const running = aiService.runAgent({
            feature: WHATSAPP_STEP_FEATURE,
            userId,
            system,
            messages,
            tools,
            maxSteps: WHATSAPP_AGENT_MAX_STEPS,
            metering: {
                stepFeature: WHATSAPP_STEP_FEATURE,
                now: deps.now,
                recordUsage: deps.metering.recordUsage,
                checkCeiling,
                ...(rateOverrides ? { rateOverrides } : {}),
                ...(deps.metering.onMissingRate
                    ? { onMissingRate: deps.metering.onMissingRate }
                    : {}),
                onRecordError: ({ error, stepIndex }) =>
                    apiLogger.warn({
                        message: 'WhatsApp agent step usage not recorded',
                        inboundId: inbound.id,
                        stepIndex,
                        error: errorText(error)
                    })
            }
        });
        // A call that never returns (a hung provider) must not hold the row.
        const timeout = new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
                () => reject(new Error(`agent turn timed out after ${turnTimeoutMs} ms`)),
                turnTimeoutMs
            );
        });
        // The abandoned run may still reject later; that must not go unhandled.
        running.catch(() => undefined);
        const result = await Promise.race([running, timeout]);
        return { conversationId, startedAt, rateOverrides, result };
    } catch (error) {
        // A ceiling hit before the first step, a kill switch, a provider outage:
        // all answered with the same friendly text. Not an interaction.
        apiLogger.error({
            message: 'WhatsApp agent run failed',
            inboundId: inbound.id,
            error: errorText(error)
        });
        return null;
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

/**
 * A text or a voice note: gate, (transcription), agent, answer, history, count
 * (spec 6.5 steps 3-6; HOS-2923 spec 8.3 for the voice note).
 */
async function handleText(turn: Turn): Promise<void> {
    const { deps, inbound, userId } = turn;
    const isVoiceNote = inbound.type === 'audio';
    let text = neutralizeSystemMarker({ text: inbound.body?.trim() ?? '' });
    if (!isVoiceNote && text.length === 0) {
        await sendBestEffort({ turn, kind: 'non_text', text: WHATSAPP_COPY.nonText });
        return;
    }

    // A recovered turn can outlive the customer-service window: nothing can be
    // sent any more, so do not pay for a model run (or claim a notice slot) whose
    // answer the sender would refuse. Same bound as the sender's own check.
    if (deps.now().getTime() - inbound.receivedAt.getTime() > WHATSAPP_WINDOW_MS) {
        apiLogger.warn({
            message: 'WhatsApp message past the 24 h window; row finished without a reply',
            inboundId: inbound.id
        });
        return;
    }

    const gate = await deps.evaluateGate({ userId, phone: turn.toE164, now: deps.now() });
    if (gate.decision === 'silent') {
        apiLogger.info({
            message: 'WhatsApp gate stayed silent',
            inboundId: inbound.id,
            reason: gate.reason
        });
        return;
    }
    if (gate.decision === 'deny_limit') {
        // A failed notice is not counted by the gate, so it is retried next message.
        await sendQuotaNotice({ turn, notice: gate.notice });
        return;
    }
    if (gate.decision === 'deny_not_in_plan' || gate.decision === 'deny_limit_reply') {
        // A fixed reply: no agent, no usage row, no quota consumption (HOS-2921).
        const delivered = await sendBestEffort({
            turn,
            kind: gate.notice.kind,
            text: gate.notice.text,
            // The fixed limit reply is stored with the quota set of its cut-off.
            ...(gate.notice.quotaKey ? { quotaKey: gate.notice.quotaKey } : {})
        });
        // The slot was claimed before the send: a notice that never left must
        // not cost the user the next 10 minutes of it.
        if (!delivered) await releaseNoticeSlot({ turn, release: gate.release });
        return;
    }

    if (isVoiceNote) {
        // Past the window and the gate only: an unanswered audio is never paid for.
        const heard = await hearVoiceNote(turn);
        if (heard === null) return;
        text = heard;
    }

    const run = await runAgentTurn({ turn, text, fromVoiceNote: isVoiceNote });
    const fail = async (): Promise<void> => {
        await sendBestEffort({ turn, kind: 'reply', text: WHATSAPP_COPY.internalFailure });
    };
    if (run === null) return fail();

    const { result, conversationId, startedAt, rateOverrides } = run;
    if (result.blocked) {
        apiLogger.warn({
            message: 'WhatsApp message blocked by the injection guard',
            inboundId: inbound.id
        });
        await sendBestEffort({ turn, kind: 'reply', text: WHATSAPP_COPY.messageBlocked });
        return;
    }
    if (result.outcome === 'ceiling_reached' || result.text.trim().length === 0) {
        apiLogger.warn({
            message: 'WhatsApp agent produced no answer',
            inboundId: inbound.id,
            outcome: result.outcome
        });
        return fail();
    }

    // The agent already ran (its steps are metered and a write tool may have
    // stored a pending action and sent its buttons). Never throw from here on:
    // a recovery pass would run the agent, and its write tools, a second time.
    if (!(await sendFinalReply({ turn, text: result.text }))) return;

    try {
        await deps.history.appendTurn({
            conversationId,
            userText: text,
            assistantText: result.text,
            toolCalls: toStoredToolCalls(result.toolCalls)
        });
    } catch (error) {
        apiLogger.error({
            message: 'WhatsApp turn not stored; the answer was already sent',
            inboundId: inbound.id,
            error: errorText(error)
        });
    }
    await recordInteraction({
        turn,
        terms: gate.terms,
        provider: result.provider,
        model: result.model,
        startedAt,
        rateOverrides
    });
    if (gate.decision === 'allow_with_warning') {
        await sendQuotaNotice({ turn, notice: gate.notice });
    }
}

/**
 * Handles one inbound message of a linked sender.
 *
 * @param input - See {@link HandleLinkedMessageInput}
 * @throws When an infrastructure read fails before the agent started. The
 *   processor leaves the row for the recovery cron. Never after the agent ran.
 */
export async function handleLinkedMessage(input: HandleLinkedMessageInput): Promise<void> {
    const { link, inbound, deps } = input;
    if (await deps.wasAnswered({ inboundId: inbound.id })) {
        apiLogger.info({
            message: 'WhatsApp inbound already answered; skipped',
            inboundId: inbound.id
        });
        return;
    }
    // A banned or soft-deleted user keeps a live link: silence, row finished.
    const actor = await deps.buildActor({ userId: link.userId });
    if (!actor) {
        apiLogger.warn({
            message: 'WhatsApp message from an account that may no longer act; ignored',
            inboundId: inbound.id
        });
        return;
    }
    const turn: Turn = { userId: link.userId, actor, toE164: link.phoneE164, inbound, deps };
    if (inbound.type === 'interactive') return handleButton(turn);
    return handleText(turn);
}

/**
 * Builds the conversation port the inbound processor composes in: finds the
 * sender's active link and hands the message to {@link handleLinkedMessage}.
 *
 * @param input - The handler ports and, optionally, the link model (resolved
 *   lazily so importing this module needs no database).
 * @returns A {@link ConversationPort}.
 */
export function createConversationPort(input: {
    readonly deps: ConversationHandlerDeps;
    readonly links?: Pick<WhatsappLinkModel, 'findActiveByPhone'>;
}): ConversationPort {
    return {
        async handle({ inbound }) {
            let phoneE164: string;
            try {
                phoneE164 = normalizeWhatsAppPhone({ raw: inbound.fromPhone }).e164;
            } catch (error) {
                if (!(error instanceof InvalidWhatsAppPhoneError)) throw error;
                return;
            }
            const links = input.links ?? whatsappLinkModel;
            const link = await links.findActiveByPhone({ phoneE164 });
            if (!link) {
                apiLogger.warn({
                    message: 'WhatsApp link revoked before the conversation ran',
                    inboundId: inbound.id
                });
                return;
            }
            await handleLinkedMessage({ link, inbound, deps: input.deps });
        }
    };
}
