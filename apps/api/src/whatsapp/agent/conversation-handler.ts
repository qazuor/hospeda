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
    type AiService,
    type AiToolCallRecord,
    type RecordAiUsageInput,
    type RunAgentMeteringOptions
} from '@repo/ai-core';
import {
    type AiMessageToolCall,
    type SelectWhatsappLink,
    type WhatsappLinkModel,
    whatsappLinkModel
} from '@repo/db';
import type { AiMessage, AiModelRate } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { apiLogger } from '../../utils/logger';
import { type OutboundKind, WHATSAPP_WINDOW_MS } from '../channel/outbound-sender';
import { InvalidWhatsAppPhoneError, normalizeWhatsAppPhone } from '../channel/phone';
import { WHATSAPP_COPY } from '../copy';
import type { WhatsAppGateResult } from '../gate/whatsapp-assistant-gate';
import type { WhatsAppQuotaTerm } from '../gate/whatsapp-quota-terms';
import type {
    ConversationPort,
    InboundProcessorDeps,
    InboundRow
} from '../processing/inbound-processor';
import { buildWhatsAppToolContext } from './channel-context';
import type { ButtonReplyResult } from './confirmation-resolver';
import type { appendTurn, getOrCreateConversation, loadRecentMessages } from './history-store';
import type { buildAgentTools } from './tool-adapter';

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

/** Feature of the ONE `ai_usage` row that counts an interaction (spec 6.7). */
export const WHATSAPP_INTERACTION_FEATURE = 'whatsapp_assistant' as const;

/** Feature every model step is recorded and ceiling-checked under (spec 6.2). */
export const WHATSAPP_STEP_FEATURE = 'whatsapp_assistant_step' as const;

/** Ports of the conversation handler; injected so tests use fakes. */
export interface ConversationHandlerDeps {
    readonly now: () => Date;
    /** Sends a fixed-copy or model text to the sender (the processor's `sendReply`). */
    readonly send: InboundProcessorDeps['sendReply'];
    /**
     * Builds the actor of the linked user (permission-based, never role-based).
     * `null` means the account may no longer act (banned or soft-deleted): the
     * message gets silence.
     */
    readonly buildActor: (input: { readonly userId: string }) => Promise<Actor | null>;
    /** The access gate (T-046). */
    readonly evaluateGate: (input: {
        readonly userId: string;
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
    };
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
interface Turn {
    readonly userId: string;
    readonly actor: Actor;
    readonly toE164: string;
    readonly inbound: InboundRow;
    readonly deps: ConversationHandlerDeps;
}

const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

/**
 * Sends a reply that must not fail the row: a failure is logged only.
 *
 * @returns Whether the reply left.
 */
async function sendBestEffort(input: {
    readonly turn: Turn;
    readonly kind: OutboundKind;
    readonly text: string;
}): Promise<boolean> {
    const { turn, kind, text } = input;
    try {
        const sent = await turn.deps.send({
            userId: turn.userId,
            toE164: turn.toE164,
            inboundId: turn.inbound.id,
            kind,
            text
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
async function releaseNoticeSlot(input: {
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
async function runAgentTurn(input: { readonly turn: Turn; readonly text: string }) {
    const { turn, text } = input;
    const { deps, userId, toE164, inbound, actor } = turn;

    // Infrastructure reads before any send: an error here propagates for a retry.
    const { conversationId } = await deps.history.getOrCreateConversation({ userId });
    const stored = await deps.history.loadRecentMessages({ conversationId });
    const rateOverrides = await deps.metering.loadRateOverrides();
    const messages: AiMessage[] = [
        ...stored.messages
            .filter((message) => message.content.length > 0)
            .map((message) => ({ role: message.role, content: message.content })),
        { role: 'user', content: text }
    ];
    const tools = deps.buildTools({
        actor,
        context: buildWhatsAppToolContext({ locale: 'es' }),
        now: deps.now,
        reply: { toE164, inboundId: inbound.id }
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
        const system = await deps.resolveSystemPrompt();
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
 * Counts one interaction and attributes it to a quota term (HOS-2783). Never
 * throws: the answer already left. An attribution that fails leaves the
 * interaction counted as monthly, logged by the attribution itself.
 */
async function recordInteraction(input: {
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
async function sendFinalReply(input: {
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

/** A text message: gate, agent, answer, history, count (spec 6.5 steps 3-6). */
async function handleText(turn: Turn): Promise<void> {
    const { deps, inbound, userId } = turn;
    const text = inbound.body?.trim() ?? '';
    if (text.length === 0) {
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

    const gate = await deps.evaluateGate({ userId, now: deps.now() });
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
        await sendBestEffort({ turn, kind: gate.notice.kind, text: gate.notice.text });
        return;
    }
    if (gate.decision === 'deny_not_in_plan') {
        const delivered = await sendBestEffort({
            turn,
            kind: gate.notice.kind,
            text: gate.notice.text
        });
        // The slot was claimed before the send: a notice that never left must
        // not cost the user the next 24 hours of it.
        if (!delivered) await releaseNoticeSlot({ turn, release: gate.release });
        return;
    }

    const run = await runAgentTurn({ turn, text });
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
        await sendBestEffort({ turn, kind: gate.notice.kind, text: gate.notice.text });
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
