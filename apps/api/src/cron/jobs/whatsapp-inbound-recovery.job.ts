/**
 * WhatsApp Inbound Recovery Job (HOS-2185 T-026; spec 6.3, AC-4, R-6)
 *
 * Backstop for the fire-and-forget processing of inbound WhatsApp messages. A
 * deploy or a crash can leave a row `pending`, or `processing` under a lease
 * that nobody will renew. Every minute this job:
 *
 * 1. Finishes the rows that reached the attempt cap: `markFailed`, then ONE
 *    apology if the 24 h customer-service window is still open. The apology is
 *    sent only when `markFailed` actually moved the row, and a failed row is no
 *    longer listed, so a customer never gets it twice. A crash between the two
 *    steps loses the apology rather than repeating it (at most once).
 * 2. Re-runs `processInbound` over the recoverable rows, oldest first and one
 *    at a time (messages of one sender keep their order). The processor takes
 *    its own lease through `claimForProcessing`, so a row another worker just
 *    claimed is a harmless `lost_claim`. A row whose processing failed keeps its
 *    lease until it expires (the model has no release operation); the next run
 *    after that retries it.
 *
 * Rows younger than {@link PENDING_GRACE_MS} are left to the in-process path
 * that the webhook started: racing it would not double-process (the claim is
 * atomic) but could run a sender's second message before its first.
 *
 * It does nothing while `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED` is off. Logs carry
 * ids and counts only, never message bodies or phone numbers.
 *
 * @module cron/jobs/whatsapp-inbound-recovery
 */

import type { WhatsappInboundMessageModel } from '@repo/db';
import { env } from '../../utils/env.js';
import type {
    InboundRow,
    ProcessInboundResult,
    SendReplyResult
} from '../../whatsapp/processing/inbound-processor.js';
import type { CronJobContext, CronJobDefinition, CronJobResult } from '../types.js';

/** Attempts after which an open row is failed instead of retried. */
export const MAX_INBOUND_ATTEMPTS = 5;

/** Rows younger than this are left to the in-process path of the webhook. */
export const PENDING_GRACE_MS = 30_000;

/** Rows listed per query and run; the rest waits for the next minute. */
const BATCH_LIMIT = 20;

/** Send failures a retry cannot fix, so the apology is skipped, not an error. */
const SKIPPABLE_APOLOGY_CODES: ReadonlySet<string> = new Set([
    'window_closed',
    'invalid_recipient'
]);

/** Everything the recovery pass depends on. */
export interface WhatsAppRecoveryDeps {
    readonly inbound: Pick<
        WhatsappInboundMessageModel,
        'findRecoverable' | 'findExhausted' | 'markFailed'
    >;
    readonly processInbound: (input: {
        readonly inboundId: string;
    }) => Promise<ProcessInboundResult>;
    /** Sends the single apology; the sender enforces the 24 h window. */
    readonly sendApology: (input: { readonly row: InboundRow }) => Promise<SendReplyResult>;
}

/** Counters of one recovery pass. */
export interface WhatsAppRecoveryResult {
    /** Rows `processInbound` finished. */
    readonly recovered: number;
    /** Rows another worker claimed first. */
    readonly lostClaims: number;
    /** Rows moved to `failed` at the attempt cap. */
    readonly failed: number;
    readonly apologiesSent: number;
    /** Capped rows whose apology was not sent because the window is closed. */
    readonly apologiesSkipped: number;
    /** Rows that errored again (left for the next lease expiry) or failed to apologise. */
    readonly errors: number;
}

/** Real dependencies, resolved lazily so importing this module needs no DB. */
async function createDefaultDeps(): Promise<WhatsAppRecoveryDeps> {
    const { whatsappInboundMessageModel } = await import('@repo/db');
    const { processInbound } = await import('../../whatsapp/processing/inbound-processor.js');
    const { sendWhatsAppMessage } = await import('../../whatsapp/channel/outbound-sender.js');
    const { WHATSAPP_COPY } = await import('../../whatsapp/copy.js');
    return {
        inbound: whatsappInboundMessageModel,
        processInbound,
        sendApology: async ({ row }) => {
            const sent = await sendWhatsAppMessage({
                userId: row.userId ?? null,
                toE164: row.fromPhone,
                kind: 'apology',
                inboundId: row.id,
                content: { type: 'text', body: WHATSAPP_COPY.apology }
            });
            return sent.ok ? { ok: true } : { ok: false, code: sent.error.code };
        }
    };
}

/**
 * One recovery pass: fails the capped rows (one apology each), then retries the
 * recoverable ones. Never throws for a single row; a query failure propagates.
 *
 * @param input - The reference instant, the dependencies and an optional stop signal.
 * @returns The counters of the pass.
 * @throws When listing rows fails (the job reports it).
 */
export async function recoverWhatsAppInbound(input: {
    readonly now: Date;
    readonly deps: WhatsAppRecoveryDeps;
    readonly signal?: AbortSignal;
    readonly deadlineAt?: Date;
}): Promise<WhatsAppRecoveryResult> {
    const { now, deps, signal, deadlineAt } = input;
    const counters = {
        recovered: 0,
        lostClaims: 0,
        failed: 0,
        apologiesSent: 0,
        apologiesSkipped: 0,
        errors: 0
    };
    const shouldStop = (): boolean =>
        signal?.aborted === true ||
        (deadlineAt !== undefined && Date.now() >= deadlineAt.getTime());
    const query = { now, maxAttempts: MAX_INBOUND_ATTEMPTS, limit: BATCH_LIMIT };

    for (const row of await deps.inbound.findExhausted(query)) {
        if (shouldStop()) break;
        const moved = await deps.inbound.markFailed({ id: row.id, now });
        if (!moved) continue;
        counters.failed += 1;
        try {
            const sent = await deps.sendApology({ row });
            if (sent.ok) counters.apologiesSent += 1;
            else if (SKIPPABLE_APOLOGY_CODES.has(sent.code)) counters.apologiesSkipped += 1;
            else counters.errors += 1;
        } catch {
            counters.errors += 1;
        }
    }

    const graceCutoff = now.getTime() - PENDING_GRACE_MS;
    for (const row of await deps.inbound.findRecoverable(query)) {
        if (shouldStop()) break;
        if (row.createdAt.getTime() > graceCutoff) continue;
        const { outcome } = await deps.processInbound({ inboundId: row.id });
        if (outcome === 'done') counters.recovered += 1;
        else if (outcome === 'lost_claim') counters.lostClaims += 1;
        else if (outcome !== 'ignored') counters.errors += 1;
    }

    return counters;
}

/** Builds the cron result from a finished (or skipped) pass. */
function toResult(input: {
    readonly ctx: CronJobContext;
    readonly message: string;
    readonly counters: Partial<WhatsAppRecoveryResult>;
    readonly details?: Record<string, unknown>;
}): CronJobResult {
    const { ctx, counters } = input;
    const processed =
        (counters.recovered ?? 0) + (counters.lostClaims ?? 0) + (counters.failed ?? 0);
    return {
        success: true,
        message: input.message,
        processed,
        errors: counters.errors ?? 0,
        durationMs: Date.now() - ctx.startedAt.getTime(),
        details: { dryRun: ctx.dryRun, ...counters, ...input.details }
    };
}

/** Job definition. */
export const whatsappInboundRecoveryJob: CronJobDefinition = {
    name: 'whatsapp-inbound-recovery',
    description:
        'Retry WhatsApp inbound messages left pending or stuck under an expired lease; fail those past the attempt cap with one apology (HOS-2185)',
    schedule: '* * * * *',
    enabled: true,
    exclusive: true,
    timeoutMs: 55_000,

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        if (!env?.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED) {
            return toResult({
                ctx,
                message: 'WhatsApp assistant is disabled; nothing to recover',
                counters: {},
                details: { skipped: 'flag_off' }
            });
        }
        if (dryRun) {
            logger.info('WhatsApp inbound recovery dry run', { dryRun });
            return toResult({
                ctx,
                message:
                    'Dry run - would retry open WhatsApp inbound rows and fail those past the cap',
                counters: {}
            });
        }

        try {
            const counters = await recoverWhatsAppInbound({
                now: startedAt,
                deps: await createDefaultDeps(),
                signal: ctx.signal,
                deadlineAt: ctx.deadlineAt
            });
            if (counters.recovered + counters.lostClaims + counters.failed + counters.errors > 0) {
                logger.info('WhatsApp inbound recovery completed', { ...counters });
            }
            return toResult({
                ctx,
                message: `Recovered ${counters.recovered}, failed ${counters.failed} (${counters.apologiesSent} apologies), ${counters.errors} errors`,
                counters
            });
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('WhatsApp inbound recovery failed', { error: errorMessage });
            return {
                success: false,
                message: `WhatsApp inbound recovery failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
