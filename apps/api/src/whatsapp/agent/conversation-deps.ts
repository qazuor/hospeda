/**
 * Real ports of the conversation handler (HOS-2185 T-047).
 *
 * Kept apart from the handler so importing the handler (and its tests) does not
 * load the AI service factory, the actor builder or the gate. Every port
 * resolves its real dependency lazily, on first use.
 *
 * @module whatsapp/agent/conversation-deps
 */

import {
    checkCostCeiling,
    composeSystemPrompt,
    recordAiUsage,
    resolveConfig,
    resolveSystemPrompt
} from '@repo/ai-core';
import {
    countTranscriptionReservations,
    reserveTranscription,
    whatsappInboundMessageModel,
    whatsappOutboundMessageModel,
    whatsappPendingActionModel,
    whatsappQuotaConsumptionModel
} from '@repo/db';
import { findActiveUserForActor } from '../../middlewares/active-user-lookup';
import { buildActorForUser } from '../../middlewares/actor';
import { createAiCostThresholdAlertHook } from '../../services/ai-cost-alert.service';
import { createConfiguredAiService } from '../../services/ai-service.factory';
import { warnMissingModelRate } from '../../utils/ai-missing-model-rate';
import { loadModelRateOverrides } from '../../utils/ai-rate-overrides';
import { env } from '../../utils/env';
import {
    createDefaultWhatsAppClient,
    type OutboundKind,
    sendWhatsAppMessage
} from '../channel/outbound-sender';
import {
    createWhatsAppMediaClient,
    type WhatsAppMediaClient
} from '../channel/whatsapp-media-client';
import { createMenuReplyBrake } from '../gate/fixed-reply-brake';
import { evaluateWhatsAppGate } from '../gate/whatsapp-assistant-gate';
import { attributeWhatsAppInteraction } from '../gate/whatsapp-quota-attribution';
import type { ConversationPort, InboundProcessorDeps } from '../processing/inbound-processor';
import { resolveButtonReply } from './confirmation-resolver';
import {
    type ConversationHandlerDeps,
    createConversationPort,
    WHATSAPP_INTERACTION_FEATURE
} from './conversation-handler';
import {
    appendNote,
    appendTurn,
    getOrCreateConversation,
    loadRecentMessages
} from './history-store';
import { createWhatsAppPresencePort } from './presence';
import { buildAgentTools } from './tool-adapter';
import { createVoiceNoteTranscriber, WHATSAPP_TRANSCRIPTION_FEATURE } from './voice-note';

/**
 * Kinds that mean "this inbound message got its answer". `confirmation` is the
 * answer of a write tool (preview and buttons): a turn that left one already
 * ran the agent and must not be run again by a recovery pass.
 */
const ANSWER_KINDS: ReadonlySet<OutboundKind> = new Set([
    'reply',
    'confirmation',
    'expired_action',
    'not_in_plan',
    'quota_cut_off',
    'quota_limit_reply'
]);

/** Delivery states in which an answer certainly left. */
const DELIVERED_STATUSES: ReadonlySet<string> = new Set(['sent', 'delivered', 'read']);

/**
 * The media client of the WhatsApp channel (HOS-2923), or `null` when its env
 * is not set (the transcriber then answers `unavailable`).
 */
const createDefaultMediaClient = (): WhatsAppMediaClient | null => {
    const accessToken = env?.HOSPEDA_WHATSAPP_ACCESS_TOKEN;
    const graphVersion = env?.HOSPEDA_WHATSAPP_GRAPH_API_VERSION;
    if (!accessToken || !graphVersion) return null;
    return createWhatsAppMediaClient({ accessToken, graphVersion });
};

/**
 * Builds the real {@link ConversationHandlerDeps}.
 *
 * @param input - `sendReply`: the processor's reply sender.
 * @returns The production ports.
 */
export function createDefaultConversationDeps(input: {
    readonly sendReply: InboundProcessorDeps['sendReply'];
}): ConversationHandlerDeps {
    const now = (): Date => new Date();
    const metering: ConversationHandlerDeps['metering'] = {
        recordUsage: recordAiUsage,
        checkCeiling: ({ feature, now: at }) =>
            checkCostCeiling({
                feature,
                now: at,
                onThresholdAlert: createAiCostThresholdAlertHook()
            }),
        loadRateOverrides: loadModelRateOverrides,
        onMissingRate: warnMissingModelRate
    };
    return {
        now,
        send: input.sendReply,
        sendList: async ({ userId, toE164, inboundId, kind, list }) => {
            const result = await sendWhatsAppMessage({
                userId,
                toE164,
                kind,
                inboundId,
                content: { type: 'list', ...list }
            });
            return result.ok ? { ok: true } : { ok: false, code: result.error.code };
        },
        // Read lazily: `env` is a live binding.
        pilotUserIds: () => env?.HOSPEDA_WHATSAPP_PILOT_USER_IDS,
        menuBrake: createMenuReplyBrake(),
        buildActor: async ({ userId }) => {
            // A link outlives the account state: a banned or soft-deleted user
            // resolves to no actor, exactly as for a `/mcp` bearer token.
            const user = await findActiveUserForActor({ userId });
            return user ? buildActorForUser({ user }) : null;
        },
        evaluateGate: ({ userId, phone, now }) => evaluateWhatsAppGate({ userId, phone, now }),
        resolveButton: ({ actor, buttonId, now }) => resolveButtonReply({ actor, buttonId, now }),
        wasAnswered: async ({ inboundId }) => {
            const { items } = await whatsappOutboundMessageModel.findAll({ inboundId });
            return items.some(
                (row) => ANSWER_KINDS.has(row.kind) && DELIVERED_STATUSES.has(row.status)
            );
        },
        getAiService: createConfiguredAiService,
        resolveSystemPrompt: async () => {
            const { content, rules } = await resolveSystemPrompt({
                feature: WHATSAPP_INTERACTION_FEATURE
            });
            return composeSystemPrompt({ content, rules });
        },
        history: { getOrCreateConversation, loadRecentMessages, appendTurn, appendNote },
        listPendingPreviews: async ({ userId, now }) => {
            const rows = await whatsappPendingActionModel.listActiveByUser({ userId, now });
            return rows.map((row) => ({ toolName: row.toolName }));
        },
        buildTools: buildAgentTools,
        metering,
        attributeInteraction: (attribution) =>
            attributeWhatsAppInteraction({
                ...attribution,
                consumption: whatsappQuotaConsumptionModel
            }),
        voiceNotes: {
            transcribe: createVoiceNoteTranscriber({
                getMedia: createDefaultMediaClient,
                getAiService: createConfiguredAiService,
                metering,
                dailyCap: {
                    loadLimit: loadTranscriptionDailyLimit,
                    countReserved: ({ userId, from, to }) =>
                        countTranscriptionReservations({ userId, from, to }),
                    reserve: ({ inboundId, userId, limit, from, to, now: at }) =>
                        reserveTranscription({ id: inboundId, userId, limit, from, to, now: at })
                },
                now
            }),
            saveTranscript: ({ id, text }) =>
                whatsappInboundMessageModel.setTranscript({ id, text })
        },
        presence: createWhatsAppPresencePort({ getClient: createDefaultWhatsAppClient })
    };
}

/**
 * The `dailyLimitPerUser` of the transcription feature, read through the
 * cached `resolveConfig()`. A settings read failure degrades to the default
 * cap (`undefined`) instead of refusing every voice note.
 */
async function loadTranscriptionDailyLimit(): Promise<number | undefined> {
    try {
        const config = await resolveConfig();
        return config.features[WHATSAPP_TRANSCRIPTION_FEATURE]?.dailyLimitPerUser;
    } catch {
        return undefined;
    }
}

/**
 * Builds the conversation port the inbound processor uses by default.
 *
 * @param input - `sendReply`: the processor's reply sender.
 * @returns The production {@link ConversationPort}.
 */
export function createDefaultConversationPort(input: {
    readonly sendReply: InboundProcessorDeps['sendReply'];
}): ConversationPort {
    return createConversationPort({ deps: createDefaultConversationDeps(input) });
}
