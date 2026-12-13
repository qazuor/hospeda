/**
 * Shared harness of the conversation-handler tests (HOS-2185 T-047). Not a test
 * file. Every port is an in-memory fake; the agent loop is the REAL ai-core
 * capability (`executeRunAgent`: injection guard, per-step metering, ceiling
 * stop) driven by the scripted `StubProvider`, so the model is the only fake.
 */

import {
    AiCeilingHitError,
    AiMeteringRequiredError,
    type AiServiceRunAgentRequest,
    composeSystemPrompt,
    DEFAULT_PROMPTS,
    DEFAULT_RULES,
    executeRunAgent,
    type RecordAiUsageInput,
    type StubAgentStep,
    StubProvider
} from '@repo/ai-core';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { vi } from 'vitest';
import { z } from 'zod';
import { defineTool } from '../../../src/mcp/tools/tool-definition';
import type { ButtonReplyResult } from '../../../src/whatsapp/agent/confirmation-resolver';
import type { ConversationHandlerDeps } from '../../../src/whatsapp/agent/conversation-handler';
import type { HistoryMessage } from '../../../src/whatsapp/agent/history-store';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';
import type { TranscribeVoiceNote, VoiceNoteOutcome } from '../../../src/whatsapp/agent/voice-note';
import type { WhatsAppGateResult } from '../../../src/whatsapp/gate/whatsapp-assistant-gate';
import type { WhatsAppQuotaTerm } from '../../../src/whatsapp/gate/whatsapp-quota-terms';
import type {
    InboundRow,
    SendReplyResult
} from '../../../src/whatsapp/processing/inbound-processor';

export const NOW = new Date('2026-12-05T12:00:00Z');
export const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
export const PHONE = '+5493442123456';
export const OWN_LISTING = '11111111-2222-4333-8444-555555555555';
export const FOREIGN_LISTING = '99999999-2222-4333-8444-555555555555';
export const LINK = { userId: USER_ID, phoneE164: PHONE } as const;

const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;

/** A claimed inbound row. */
export const inbound = (overrides: Partial<InboundRow> = {}): InboundRow =>
    ({
        id: 'in-1',
        wamid: 'wamid.A',
        fromPhone: PHONE,
        userId: USER_ID,
        type: 'text',
        body: '¿Cuántas vistas tuvo mi cabaña este mes?',
        buttonPayload: null,
        receivedAt: NOW,
        ...overrides
    }) as InboundRow;

/** A scripted run that asks the stats tool and then answers with its numbers. */
export const STATS_SCRIPT: readonly StubAgentStep[] = [
    { toolCalls: [{ name: 'get_listing_stats', input: { listingId: OWN_LISTING } }] },
    { text: 'Tu cabaña tuvo 120 vistas este mes.' }
];

/** Ceiling error as the real `checkCostCeiling` throws it. */
export const ceilingError = (): AiCeilingHitError =>
    new AiCeilingHitError({
        scope: 'feature',
        feature: 'whatsapp_assistant_step',
        spentMicroUsd: 10,
        ceilingMicroUsd: 5
    });

export interface HarnessOptions {
    readonly gate?: WhatsAppGateResult;
    readonly script?: readonly StubAgentStep[];
    readonly history?: readonly HistoryMessage[];
    readonly wasAnswered?: boolean;
    /** What `buildActor` resolves; `null` is a banned or deleted account. Default: a HOST actor. */
    readonly actor?: Actor | null;
    /** Thrown by `runAgent` before any step (e.g. a ceiling hit by the service pre-check). */
    readonly agentError?: Error;
    /** The step-level ceiling check throws {@link ceilingError} from this call on. */
    readonly ceilingAfterFirstStep?: boolean;
    /** Results of consecutive `send` calls; the last one repeats. Default: ok. */
    readonly sendResults?: readonly SendReplyResult[];
    readonly button?: ButtonReplyResult;
    readonly interactionRecordError?: Error;
    /** HOS-2783: makes the attribution port throw (it must not, but the handler survives). */
    readonly attributeError?: Error;
    readonly appendError?: Error;
    /** HOS-2901: previews still awaiting a tap. Default: none. */
    readonly pending?: readonly { readonly toolName: string }[];
    /** HOS-2901: makes the pending-previews read throw. */
    readonly pendingError?: Error;
    /** HOS-2902: makes the history note write throw. */
    readonly noteError?: Error;
    /** HOS-2923: what the voice-note transcriber answers. Default: a transcript. */
    readonly voiceNote?: VoiceNoteOutcome;
    /** HOS-2923: replaces the transcriber (e.g. the real one over fakes). */
    readonly transcribe?: TranscribeVoiceNote;
    /** HOS-2923: makes the transcript write throw. */
    readonly saveTranscriptError?: Error;
    /** HOS-2971: result of every `sendList` call. Default: ok. */
    readonly listResult?: SendReplyResult;
    /** HOS-2971: makes `sendList` throw. */
    readonly listError?: Error;
    /** HOS-2971: the pilot allowlist. Default: unset (everyone passes). */
    readonly pilotUserIds?: readonly string[];
}

/** Builds the deps, with spies and an ordered call log. */
export function makeHarness(options: HarnessOptions = {}) {
    const calls: string[] = [];
    const usage: RecordAiUsageInput[] = [];
    const attributions: Parameters<ConversationHandlerDeps['attributeInteraction']>[0][] = [];
    const sent: Array<{ kind: string; text: string; toE164: string; userId: string | null }> = [];
    /** Every send input as received, with `inboundId` and `quotaKey` (HOS-2921). */
    const sentFull: Array<Record<string, unknown>> = [];
    const requests: AiServiceRunAgentRequest[] = [];
    const appended: Array<Parameters<ConversationHandlerDeps['history']['appendTurn']>[0]> = [];
    const notes: Array<{ conversationId: string; text: string }> = [];
    const toolHandler = vi.fn();
    /** HOS-2971: every list sent, as received. */
    const lists: Array<Parameters<ConversationHandlerDeps['sendList']>[0]> = [];
    let sendIndex = 0;

    const statsTool = defineTool({
        name: 'get_listing_stats',
        title: 'Stats',
        description: 'stats of one listing',
        inputSchema: z.object({ listingId: z.uuid() }).strict(),
        isWrite: false,
        emailUnverifiedOperation: 'READ_OWN',
        handler: async ({ input }: { input: { listingId: string } }) => {
            toolHandler(input);
            if (input.listingId !== OWN_LISTING) {
                return { error: { code: ServiceErrorCode.NOT_FOUND, message: 'foreign' } };
            }
            return { data: { views: 120 } };
        }
    });

    const runAgent = vi.fn(async (request: AiServiceRunAgentRequest) => {
        calls.push('runAgent');
        requests.push(request);
        if (options.agentError) throw options.agentError;
        if (!request.metering) throw new AiMeteringRequiredError(request.feature);
        const metering = options.ceilingAfterFirstStep
            ? {
                  ...request.metering,
                  checkCeiling: async () => {
                      throw ceilingError();
                  }
              }
            : request.metering;
        return executeRunAgent({
            provider: new StubProvider({ agentScript: options.script ?? STATS_SCRIPT }),
            request: { ...request, metering, locale: request.locale ?? 'es' }
        });
    });
    const getAiService = vi.fn(async () => ({ runAgent }));

    const send = vi.fn(
        async (input: {
            kind: string;
            text: string;
            toE164: string;
            userId: string | null;
            inboundId?: string;
            quotaKey?: string;
        }) => {
            calls.push(`send:${input.kind}`);
            sentFull.push({ ...input });
            sent.push({
                kind: input.kind,
                text: input.text,
                toE164: input.toE164,
                userId: input.userId
            });
            const results = options.sendResults ?? [{ ok: true as const }];
            const result = results[Math.min(sendIndex, results.length - 1)] as SendReplyResult;
            sendIndex += 1;
            return result;
        }
    );

    const sendList = vi.fn(async (input: Parameters<ConversationHandlerDeps['sendList']>[0]) => {
        calls.push(`sendList:${input.kind}`);
        lists.push(input);
        if (options.listError) throw options.listError;
        return options.listResult ?? { ok: true as const };
    });

    /** HOS-2971: an in-memory menu brake, one slot per subject for the whole harness. */
    const brakeSlots = new Set<string>();
    const menuBrake = {
        claim: vi.fn(async ({ subject }: { subject: string; now: Date }) => {
            if (brakeSlots.has(subject)) return { first: false };
            brakeSlots.add(subject);
            return { first: true };
        }),
        release: vi.fn(async ({ subject }: { subject: string }) => {
            brakeSlots.delete(subject);
        })
    };

    const evaluateGate = vi.fn(async () => {
        calls.push('gate');
        return options.gate ?? ({ decision: 'allow', terms: DEFAULT_TERMS } as WhatsAppGateResult);
    });
    const resolveButton = vi.fn(async () => {
        calls.push('button');
        return (
            options.button ?? {
                outcome: 'sent' as const,
                kind: 'reply' as const,
                text: 'Listo, ya está hecho.'
            }
        );
    });
    const recordUsage = vi.fn(async (input: RecordAiUsageInput) => {
        calls.push(`usage:${input.feature}`);
        if (input.feature === 'whatsapp_assistant' && options.interactionRecordError) {
            throw options.interactionRecordError;
        }
        usage.push(input);
        return { id: `usage-${usage.length}` };
    });
    const attributeInteraction = vi.fn(
        async (input: Parameters<ConversationHandlerDeps['attributeInteraction']>[0]) => {
            calls.push('attribute');
            attributions.push(input);
            if (options.attributeError) throw options.attributeError;
        }
    );

    const transcribe = vi.fn(async (input: Parameters<TranscribeVoiceNote>[0]) => {
        calls.push('transcribe');
        if (options.transcribe) return options.transcribe(input);
        return options.voiceNote ?? { kind: 'ok' as const, text: '¿cuántas consultas tengo?' };
    });
    const saveTranscript = vi.fn(async (_input: { id: string; text: string }) => {
        calls.push('saveTranscript');
        if (options.saveTranscriptError) throw options.saveTranscriptError;
    });

    const deps: ConversationHandlerDeps = {
        now: () => NOW,
        send: send as unknown as ConversationHandlerDeps['send'],
        sendList,
        pilotUserIds: () => options.pilotUserIds,
        menuBrake,
        buildActor: vi.fn(async () => (options.actor === undefined ? actor : options.actor)),
        evaluateGate,
        resolveButton,
        wasAnswered: vi.fn(async () => options.wasAnswered ?? false),
        getAiService,
        resolveSystemPrompt: vi.fn(async () =>
            composeSystemPrompt({
                content: DEFAULT_PROMPTS.whatsapp_assistant,
                rules: DEFAULT_RULES.whatsapp_assistant
            })
        ),
        history: {
            getOrCreateConversation: vi.fn(async () => ({ conversationId: 'conv-1' })),
            loadRecentMessages: vi.fn(async () => ({ messages: options.history ?? [] })),
            appendTurn: vi.fn(async (input) => {
                calls.push('append');
                if (options.appendError) throw options.appendError;
                appended.push(input);
            }),
            appendNote: vi.fn(async (input) => {
                calls.push('note');
                if (options.noteError) throw options.noteError;
                notes.push(input);
            })
        },
        listPendingPreviews: vi.fn(async () => {
            if (options.pendingError) throw options.pendingError;
            return options.pending ?? [];
        }),
        buildTools: (input) => buildAgentTools({ ...input, definitions: [statsTool] }),
        metering: {
            recordUsage,
            checkCeiling: vi.fn(async () => undefined),
            loadRateOverrides: vi.fn(async () => undefined)
        },
        attributeInteraction,
        voiceNotes: { transcribe, saveTranscript }
    };
    return {
        transcribe,
        saveTranscript,
        deps,
        calls,
        usage,
        sent,
        sentFull,
        requests,
        appended,
        notes,
        toolHandler,
        runAgent,
        getAiService,
        send,
        sendList,
        lists,
        menuBrake,
        evaluateGate,
        resolveButton,
        recordUsage,
        attributeInteraction,
        attributions
    };
}

/** The terms a plain `allow` gate hands back: a trial with room, then the month. */
export const DEFAULT_TERMS: readonly WhatsAppQuotaTerm[] = [
    {
        id: 'trial:accommodation',
        kind: 'trial',
        vertical: 'accommodation' as WhatsAppQuotaTerm['vertical'],
        limit: 50,
        used: 10,
        remaining: 40,
        window: {
            from: new Date('2026-11-10T03:00:00.000Z'),
            to: new Date('2026-12-10T03:00:00.000Z')
        }
    },
    {
        id: 'monthly',
        kind: 'monthly',
        vertical: null,
        limit: 0,
        used: 0,
        remaining: 0,
        window: {
            from: new Date('2026-12-01T03:00:00.000Z'),
            to: new Date('2027-01-01T03:00:00.000Z')
        }
    }
];

export const interactionRows = (usage: readonly RecordAiUsageInput[]) =>
    usage.filter((row) => row.feature === 'whatsapp_assistant');
export const stepRows = (usage: readonly RecordAiUsageInput[]) =>
    usage.filter((row) => row.feature === 'whatsapp_assistant_step');
