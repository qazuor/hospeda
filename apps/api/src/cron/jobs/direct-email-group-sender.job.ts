/**
 * Sender of the direct emails to a group (HOS-3827, AC-F7b-16.5, 16.6).
 *
 * Every minute it runs {@link DirectEmailGroupSender} once. This file only wires it and turns
 * what it did into the run history: who gets the email, the limit of 50 per minute and the
 * brake live in the engine and in the database, so a manual run obeys them too.
 *
 * @module cron/jobs/direct-email-group-sender
 */

import { DirectEmailRecipientModel } from '@repo/db';
import type { DirectEmailGroupRunResult, DirectEmailGroupSender } from '@repo/service-core';
import { getDirectEmailGroupSender } from '../../routes/direct-email/_singletons.js';
import type { CronJobContext, CronJobDefinition, CronJobResult } from '../types.js';

/**
 * Every minute, never more often: a run holds the send for 55 seconds and any other one inside
 * that time finds it taken.
 */
export const DIRECT_EMAIL_GROUP_SENDER_SCHEDULE = '* * * * *';

/**
 * Longer than the slowest run (40 s taking people, 10 s of the email in flight, 3 s of late
 * notices) and shorter than the minute.
 */
export const DIRECT_EMAIL_GROUP_SENDER_TIMEOUT_MS = 58_000;

/** Input of {@link createDirectEmailGroupSenderJob}. */
export interface CreateDirectEmailGroupSenderJobInput {
    /** The engine, or `null` when this environment cannot send email. */
    readonly getSender: () => Pick<DirectEmailGroupSender, 'run'> | null;
    /** People still waiting in the active send. Defaults to the database. */
    readonly countWaiting?: () => Promise<number>;
}

/** The kind of an error. Its text can quote an address, and the history stores what we return. */
const kindOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');

/** The history entry of a run of the engine. */
function summarize(input: {
    readonly run: DirectEmailGroupRunResult;
    /** `null` when it could not be read. */
    readonly waiting: number | null;
}): Omit<CronJobResult, 'durationMs'> {
    const { run, waiting } = input;
    const { accepted, rejected, uncertain, rate_limited, skipped } = run.results;
    const broken = run.endedBy === 'failed';
    return {
        success: !broken,
        message: `Ended by ${run.endedBy}: sent ${accepted}, failed ${rejected}, unconfirmed ${uncertain}, skipped ${skipped}, waiting ${waiting ?? 'unknown'}`,
        processed: accepted + rejected + uncertain + skipped,
        errors: rejected + uncertain + (broken ? 1 : 0),
        details: {
            messageId: run.messageId,
            endedBy: run.endedBy,
            sent: accepted,
            failed: rejected,
            unconfirmed: uncertain,
            skipped,
            rateLimited: rate_limited,
            waiting
        }
    };
}

/**
 * Builds the job. Exported so tests can inject the engine.
 *
 * @param input - The engine and the reader of who is waiting
 * @returns The job definition
 */
export function createDirectEmailGroupSenderJob(
    input: CreateDirectEmailGroupSenderJobInput
): CronJobDefinition {
    const countWaiting =
        input.countWaiting ?? (() => new DirectEmailRecipientModel().countGroupWaiting());

    /** Only for the history: failing to read it must not hide what the run did. */
    const readWaiting = async (ctx: CronJobContext): Promise<number | null> => {
        try {
            return await countWaiting();
        } catch (error) {
            ctx.logger.warn('Direct email group sender: could not count who is waiting', {
                error: kindOf(error)
            });
            return null;
        }
    };

    const execute = async (ctx: CronJobContext): Promise<Omit<CronJobResult, 'durationMs'>> => {
        if (ctx.dryRun) {
            const waiting = await countWaiting();
            return {
                success: true,
                message: `Dry run - ${waiting} people waiting, nobody was written to`,
                processed: 0,
                errors: 0,
                details: { dryRun: true, waiting }
            };
        }
        const sender = input.getSender();
        if (!sender) {
            const waiting = await readWaiting(ctx);
            ctx.logger.warn('Direct email group sender has no provider key; send left untouched', {
                waiting
            });
            return {
                success: true,
                message: 'No email provider configured; nothing sent',
                processed: 0,
                errors: 0,
                details: { waiting }
            };
        }
        const run = await sender.run({ signal: ctx.signal });
        return summarize({ run, waiting: await readWaiting(ctx) });
    };

    return {
        name: 'direct-email-group-sender',
        description:
            'Send the active group email, at most 50 people per minute, and apply the delivery notices that arrived before their email was saved',
        schedule: DIRECT_EMAIL_GROUP_SENDER_SCHEDULE,
        enabled: true,
        timeoutMs: DIRECT_EMAIL_GROUP_SENDER_TIMEOUT_MS,
        handler: async (ctx) => {
            const durationMs = () => Date.now() - ctx.startedAt.getTime();
            try {
                return { ...(await execute(ctx)), durationMs: durationMs() };
            } catch (error) {
                const message = `Direct email group sender failed: ${kindOf(error)}`;
                ctx.logger.error(message);
                return {
                    success: false,
                    message,
                    processed: 0,
                    errors: 1,
                    durationMs: durationMs()
                };
            }
        }
    };
}

/** The registered job. */
export const directEmailGroupSenderJob: CronJobDefinition = createDirectEmailGroupSenderJob({
    getSender: getDirectEmailGroupSender
});
