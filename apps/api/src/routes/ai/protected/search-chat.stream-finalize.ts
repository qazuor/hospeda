/**
 * Post-extraction tail of a conversational-search turn: adapts the reply
 * stream, persists the turn and meters usage (SPEC-212 T-006/T-007, HOS-328).
 *
 * Moved verbatim out of `search-chat.ts` for HOS-3049 so the accommodation
 * pipeline and the venue / experience pipeline share ONE implementation of the
 * metering + persistence contract instead of two copies that could drift.
 * The step numbers in the comments below still refer to the original handler.
 *
 * @module apps/api/routes/ai/protected/search-chat.stream-finalize
 */

import type { StreamTextFinalMeta } from '@repo/schemas';
import { meterAiUsage } from '../../../utils/ai-usage-metering.js';
import { apiLogger } from '../../../utils/logger.js';
import type { StreamTextChunk } from '../../../utils/streaming-route-factory.js';
import { persistSearchChatTurn } from './search-chat.persistence.js';

/** Best-effort persistence timeout (mirrors the chat route — SPEC-200 T-003). */
const PERSISTENCE_TIMEOUT_MS = 1500;

/** Token usage of the intent-extraction call, aggregated into the one `ai_usage` row. */
export interface SearchChatIntentUsage {
    readonly promptTokens?: number;
    readonly completionTokens?: number;
}

/** Input of {@link finalizeSearchChatStream}. */
export interface FinalizeSearchChatStreamInput {
    /** Raw reply stream returned by `aiService.streamText`. */
    readonly rawStream: AsyncIterable<{ readonly delta: string }>;
    /** Raw final-meta promise returned by `aiService.streamText`. */
    readonly rawMeta: Promise<StreamTextFinalMeta>;
    /** Usage of the intent-extraction (`generateObject`) call of the same request. */
    readonly intentUsage: SearchChatIntentUsage;
    /** Authenticated user the turn belongs to. */
    readonly userId: string;
    /** Reply locale (log context only). */
    readonly locale: string;
    /** Conversation id the client sent, when continuing a conversation. */
    readonly conversationId: string | null | undefined;
    /** The new user message of this turn (persisted verbatim). */
    readonly userMessage: string;
    /** `Date.now()` when the handler started (latency metering). */
    readonly handlerStartMs: number;
}

/** Output of {@link finalizeSearchChatStream}: what the streaming factory consumes. */
export interface FinalizeSearchChatStreamOutput {
    readonly stream: AsyncIterable<StreamTextChunk>;
    readonly meta: Promise<{ readonly conversationId: string | null }>;
}

/**
 * Wraps the reply stream so the accumulated text is persisted and the request
 * is metered once the stream drains. Never throws for persistence or metering
 * failures: both are best-effort and logged.
 *
 * @param input - See {@link FinalizeSearchChatStreamInput}.
 * @returns The `stream` + `meta` pair the streaming route factory emits.
 */
export function finalizeSearchChatStream(
    input: FinalizeSearchChatStreamInput
): FinalizeSearchChatStreamOutput {
    const {
        rawStream,
        rawMeta,
        intentUsage,
        userId,
        locale,
        conversationId,
        userMessage,
        handlerStartMs
    } = input;

    // -----------------------------------------------------------------------
    // Step 9 (T-006): Adapt the raw engine stream into `StreamTextChunk`
    // shape. Accumulate the full reply text as chunks arrive so T-007 can
    // persist the complete assistant message after drain.
    // Mirrors the generator in chat.ts (accumulatedAssistantText pattern).
    // -----------------------------------------------------------------------
    let accumulatedReplyText = '';

    // HOS-328: the engine forwards the same `meta` promise through its
    // output-moderation wrapper, which throws AFTER the last token — so
    // `meta` also resolves on requests where the client received an SSE
    // `error` frame and no usable reply. Recording those as 'success' would
    // charge a quota unit for nothing, so track whether the stream actually
    // completed. A promise rather than a boolean: reading a flag would
    // depend on microtask ordering between this generator and `meta`, which
    // is not guaranteed. The factory always drains the stream before
    // awaiting `meta`, so awaiting this cannot deadlock, and the `finally`
    // settles it on throw and early-return alike.
    let markStreamSettled: (drainedCleanly: boolean) => void = () => {};
    const streamDrainedCleanly = new Promise<boolean>((resolve) => {
        markStreamSettled = resolve;
    });

    const stream: AsyncIterable<StreamTextChunk> = (async function* () {
        let drainedCleanly = false;
        try {
            for await (const chunk of rawStream) {
                accumulatedReplyText += chunk.delta;
                yield chunk;
            }
            drainedCleanly = true;
        } finally {
            markStreamSettled(drainedCleanly);
        }
    })();

    // HOS-328 side-channel for the case where `rawMeta` REJECTS (mid-stream
    // provider failure). Deliberately a SEPARATE branch off `rawMeta` rather
    // than a rejection arm on the `meta` chain below: `meta` must keep
    // rejecting exactly as it did before, or the factory would emit a `done`
    // frame for a stream that failed. The intent-extraction call already
    // completed and was billed by then, so its tokens are known and recorded
    // — this is the one failure path that carries real, quantified spend.
    rawMeta.catch(() =>
        meterAiUsage({
            userId,
            feature: 'search',
            provider: 'none',
            model: 'none',
            promptTokens: intentUsage.promptTokens ?? 0,
            completionTokens: intentUsage.completionTokens ?? 0,
            latencyMs: Date.now() - handlerStartMs,
            status: 'error',
            logContext: { locale, conversationId: conversationId ?? null }
        })
    );

    // -----------------------------------------------------------------------
    // Step 10 (T-007): Persist the turn after the stream drains and resolve
    // `meta` for the `done` frame.
    //
    // Best-effort contract:
    //   - Race `persistSearchChatTurn` against a 1500 ms timeout.
    //   - On success: `done.conversationId` = the persisted id.
    //   - On timeout: `done.conversationId` = null, warn logged.
    //   - On rejection: `done.conversationId` = null, error logged.
    //   - NEVER throws out of this callback — the SSE stream is already
    //     complete and the `done` frame must always be emitted.
    // -----------------------------------------------------------------------
    const meta: Promise<{ readonly conversationId: string | null }> = rawMeta.then(
        async (resolvedMeta) => {
            let resolvedConversationId: string | null = null;

            // ---------------------------------------------------------------
            // Usage metering (HOS-328). See `utils/ai-usage-metering` for why
            // the row exists at all and why the billing unit is the request.
            //
            // The two provider calls this handler makes (intent extraction +
            // reply) are summed into a SINGLE row, so a request costs the
            // caller exactly one quota unit. Provider/model are taken from the
            // reply call: both calls resolve the same `search` feature config,
            // so they agree except in the rare case where a fallback swapped
            // providers mid-request — then the intent call's tokens are priced
            // at the reply call's rate, an accepted approximation.
            //
            // Metering runs CONCURRENTLY with persistence below, not before
            // it. Both are writes on the same connection pool and both are
            // individually time-bounded (1500 ms each), so chaining them
            // would double the worst-case latency of the `done` frame — the
            // exact budget `PERSISTENCE_TIMEOUT_MS` exists to protect.
            // Running them in parallel keeps that budget at 1500 ms, and
            // keeps persistence off the metering path's dependency on the
            // stream having settled.
            //
            // NOTE: this callback runs as soon as `rawMeta` resolves — a
            // `.then` fires eagerly whether or not anyone awaits the derived
            // promise. So on a post-drain output-moderation throw, where the
            // factory emits `error` and never awaits `meta`, the row IS still
            // written (with status 'error', via `streamDrainedCleanly`).
            //
            // `rawMeta` can also REJECT: the adapter builds it as
            // `Promise.all([usage, finishReason])`, so a mid-stream provider
            // failure rejects rather than hangs. That path is covered by the
            // side-channel registered next to the stream above, which still
            // records the already-billed intent call. The remaining unmetered
            // case is a client disconnecting mid-stream, so `rawMeta` never
            // settles at all.
            //
            // The stated 1500 ms budget assumes `streamDrainedCleanly` has
            // already settled by the time `rawMeta` resolves, which holds
            // unless an output-moderation provider is configured — that runs
            // its own round-trip after the adapter resolves `meta`, and adds
            // its latency on top.
            // ---------------------------------------------------------------
            const meteringTask = streamDrainedCleanly.then((drainedCleanly) =>
                meterAiUsage({
                    userId,
                    feature: 'search',
                    provider: resolvedMeta.provider,
                    model: resolvedMeta.model,
                    promptTokens:
                        (intentUsage.promptTokens ?? 0) + (resolvedMeta.usage?.promptTokens ?? 0),
                    completionTokens:
                        (intentUsage.completionTokens ?? 0) +
                        (resolvedMeta.usage?.completionTokens ?? 0),
                    latencyMs: Date.now() - handlerStartMs,
                    status: drainedCleanly ? 'success' : 'error',
                    logContext: { locale, conversationId: conversationId ?? null }
                })
            );

            try {
                const persistPromise = persistSearchChatTurn({
                    userId,
                    conversationId: conversationId ?? null,
                    userMessage,
                    assistantMessage: accumulatedReplyText,
                    meta: resolvedMeta
                }).then((result) => result.conversationId);

                const timeoutPromise = new Promise<null>((resolve) => {
                    setTimeout(() => resolve(null), PERSISTENCE_TIMEOUT_MS);
                });

                resolvedConversationId = await Promise.race([persistPromise, timeoutPromise]);

                if (resolvedConversationId === null) {
                    apiLogger.warn(
                        { timeoutMs: PERSISTENCE_TIMEOUT_MS },
                        'search-chat: persistence timed out after 1500 ms (non-fatal)'
                    );
                }
            } catch (error) {
                apiLogger.error(
                    {
                        error: error instanceof Error ? error.message : String(error)
                    },
                    'search-chat: persistence failed (non-fatal)'
                );
            }

            // Started before the persistence race above; awaited here so the
            // two overlap instead of chaining.
            //
            // `.catch` is not redundant with `meterAiUsage`'s own guard: the
            // argument object is built INSIDE the `.then` callback, i.e.
            // outside the helper, so a malformed `usage` would reject
            // `meteringTask` and — since this await sits outside the
            // persistence try/catch — turn an already-delivered reply into an
            // SSE `error` frame with no `done` and no conversationId.
            await meteringTask.catch((meteringError: unknown) => {
                apiLogger.warn(
                    {
                        locale,
                        error:
                            meteringError instanceof Error
                                ? meteringError.message
                                : String(meteringError)
                    },
                    'search-chat: usage metering threw (non-fatal — the reply was already delivered)'
                );
            });

            return { conversationId: resolvedConversationId };
        }
    );

    return { stream, meta };
}
