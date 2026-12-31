import { DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { and, asc, count, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { directEmailMessages } from '../../schemas/direct-email/direct_email_message.dbschema.ts';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../schemas/direct-email/direct_email_recipient.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { logQuery } from '../../utils/logger.ts';
import { failIntegrationModel } from '../integration/integration-model-error.ts';

/** Most attempts in any {@link DIRECT_EMAIL_GROUP_RATE_WINDOW_MS}, over every group send. */
export const DIRECT_EMAIL_GROUP_RATE_LIMIT = 50;

/** Length of the window of {@link DIRECT_EMAIL_GROUP_RATE_LIMIT}. */
export const DIRECT_EMAIL_GROUP_RATE_WINDOW_MS = 60_000;

const ENTITY = 'directEmailGroupSend';
const { PENDING, SENDING, NOT_SENT } = DirectEmailRecipientStatusEnum;

/** Input of {@link DirectEmailGroupSendModel.acquire}. */
export interface AcquireDirectEmailGroupSendInput {
    /** Identifier of the run that takes the send. */
    readonly owner: string;
    /** How long the run holds it, in milliseconds. */
    readonly leaseMs: number;
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** The run that holds a send, at a moment. */
export interface DirectEmailGroupSendHolder {
    readonly messageId: string;
    readonly owner: string;
    /** The real current time: a run that slept must not pass the time it started at. */
    readonly now: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link DirectEmailGroupSendModel.stop}. */
export interface StopDirectEmailGroupSendInput {
    readonly messageId: string;
    /** Why it stopped, up to 40 characters. */
    readonly reason: string;
    /** Defaults to the current time. */
    readonly now?: Date;
    readonly tx?: DrizzleClient;
}

/** A person whose email must go out now. */
export interface ClaimedDirectEmailRecipient {
    readonly id: string;
    readonly userId: string | null;
    readonly email: string;
    readonly optOutToken: string;
}

/** Outcome of {@link DirectEmailGroupSendModel.claimNext}. */
export type ClaimNextDirectEmailResult =
    | {
          readonly status: 'claimed';
          readonly attemptId: string;
          readonly recipient: ClaimedDirectEmailRecipient;
      }
    /** The last minute is full: try again later. */
    | { readonly status: 'rate_limited' }
    /** The run no longer holds the send, or the send is over: it must not send anything. */
    | { readonly status: 'lost' }
    /** Nobody is waiting. */
    | { readonly status: 'empty' };

/**
 * The transitions of a group send (HOS-3825). Every operation locks the row of the message
 * first, so sending, finishing and stopping never overlap.
 *
 * A recipient in `sending` never goes back to `pending` because time passed: if the process
 * died, nobody knows whether the email left. This is the opposite of `email_outbox`.
 */
export class DirectEmailGroupSendModel {
    /**
     * Takes the active send, if no run holds it, and moves it to `sending`.
     *
     * @param input - The run, its lease and the current time
     * @returns The send taken, or `null` when there is none or another run holds it
     */
    async acquire(
        input: AcquireDirectEmailGroupSendInput
    ): Promise<{ readonly messageId: string } | null> {
        const { owner, leaseMs, now } = input;
        return this.run('acquire', { owner, leaseMs }, input.tx, async (tx) => {
            const [message] = await tx
                .select({ id: directEmailMessages.id })
                .from(directEmailMessages)
                .where(
                    and(
                        inArray(directEmailMessages.groupStatus, ['queued', 'sending']),
                        or(
                            isNull(directEmailMessages.lockedUntil),
                            lte(directEmailMessages.lockedUntil, now)
                        )
                    )
                )
                .limit(1)
                .for('update');
            if (!message) return null;
            await tx
                .update(directEmailMessages)
                .set({
                    groupStatus: 'sending',
                    lockedBy: owner,
                    lockedUntil: new Date(now.getTime() + leaseMs),
                    updatedAt: now
                })
                .where(eq(directEmailMessages.id, message.id));
            return { messageId: message.id };
        });
    }

    /**
     * Takes the next person and records the attempt, in one short transaction. The email goes
     * out after it commits: a crash in between leaves the person in `sending`, never repeated.
     *
     * The limit counts attempts, not people, and those of every group send.
     *
     * @param input - The send, the run and the current time
     * @returns The person with the id of the attempt, or why there is none
     */
    async claimNext(input: DirectEmailGroupSendHolder): Promise<ClaimNextDirectEmailResult> {
        const { messageId, owner, now } = input;
        return this.run('claimNext', { messageId, owner }, input.tx, async (tx) => {
            if (!(await this.lockHeld(tx, input))) return { status: 'lost' };

            const [recent] = await tx
                .select({ attempts: count() })
                .from(directEmailGroupAttempts)
                .where(
                    gt(
                        directEmailGroupAttempts.attemptedAt,
                        new Date(now.getTime() - DIRECT_EMAIL_GROUP_RATE_WINDOW_MS)
                    )
                );
            if ((recent?.attempts ?? 0) >= DIRECT_EMAIL_GROUP_RATE_LIMIT) {
                return { status: 'rate_limited' };
            }

            const [recipient] = await tx
                .select({
                    id: directEmailRecipients.id,
                    userId: directEmailRecipients.userId,
                    email: directEmailRecipients.email,
                    optOutToken: directEmailRecipients.optOutToken
                })
                .from(directEmailRecipients)
                .where(
                    and(
                        eq(directEmailRecipients.messageId, messageId),
                        eq(directEmailRecipients.status, PENDING)
                    )
                )
                .orderBy(asc(directEmailRecipients.id))
                .limit(1)
                .for('update');
            if (!recipient) return { status: 'empty' };
            await tx
                .update(directEmailRecipients)
                .set({ status: SENDING })
                .where(eq(directEmailRecipients.id, recipient.id));
            const [attempt] = await tx
                .insert(directEmailGroupAttempts)
                .values({ messageId, recipientId: recipient.id, attemptedAt: now })
                .returning({ id: directEmailGroupAttempts.id });
            if (!attempt) throw new Error('Attempt insert returned no row');
            return { status: 'claimed', attemptId: attempt.id, recipient };
        });
    }

    /**
     * Moves a send to `done`. Only the run that holds it can, and only when nobody is waiting:
     * a run that lost it could otherwise close it while another one is still sending.
     *
     * @param input - The send, the run and the current time
     * @returns Whether the send is now `done` because of this call
     */
    async finish(input: DirectEmailGroupSendHolder): Promise<boolean> {
        const { messageId, owner, now } = input;
        return this.run('finish', { messageId, owner }, input.tx, async (tx) => {
            if (!(await this.lockHeld(tx, input))) return false;
            const [waiting] = await tx
                .select({ id: directEmailRecipients.id })
                .from(directEmailRecipients)
                .where(
                    and(
                        eq(directEmailRecipients.messageId, messageId),
                        eq(directEmailRecipients.status, PENDING)
                    )
                )
                .limit(1);
            if (waiting) return false;
            await tx
                .update(directEmailMessages)
                .set({
                    groupStatus: 'done',
                    finishedAt: now,
                    lockedBy: null,
                    lockedUntil: null,
                    updatedAt: now
                })
                .where(eq(directEmailMessages.id, messageId));
            return true;
        });
    }

    /**
     * Stops a send for good: whoever was waiting becomes `not_sent`. Whoever is already in
     * `sending` is left alone: that email is on its way.
     *
     * @param input - The send, the reason and the current time
     * @returns Whether this call stopped it; `false` when it was already over or does not exist
     */
    async stop(input: StopDirectEmailGroupSendInput): Promise<boolean> {
        const { messageId, reason, now = new Date() } = input;
        return this.run('stop', { messageId, reason }, input.tx, async (tx) => {
            const message = await this.lock(tx, messageId);
            if (message?.groupStatus !== 'queued' && message?.groupStatus !== 'sending') {
                return false;
            }
            await tx
                .update(directEmailMessages)
                .set({
                    groupStatus: 'stopped',
                    stopReason: reason,
                    finishedAt: now,
                    lockedBy: null,
                    lockedUntil: null,
                    updatedAt: now
                })
                .where(eq(directEmailMessages.id, messageId));
            await tx
                .update(directEmailRecipients)
                .set({ status: NOT_SENT })
                .where(
                    and(
                        eq(directEmailRecipients.messageId, messageId),
                        eq(directEmailRecipients.status, PENDING)
                    )
                );
            return true;
        });
    }

    /** Locks the row of a message until the transaction ends, and reads its state after that. */
    private async lock(tx: DrizzleClient, messageId: string) {
        const [message] = await tx
            .select({
                groupStatus: directEmailMessages.groupStatus,
                lockedBy: directEmailMessages.lockedBy,
                lockedUntil: directEmailMessages.lockedUntil
            })
            .from(directEmailMessages)
            .where(eq(directEmailMessages.id, messageId))
            .for('update');
        return message;
    }

    /** Locks the message and tells whether `owner` still holds it, in `sending`, at `now`. */
    private async lockHeld(tx: DrizzleClient, input: DirectEmailGroupSendHolder): Promise<boolean> {
        const message = await this.lock(tx, input.messageId);
        return (
            message?.groupStatus === 'sending' &&
            message.lockedBy === input.owner &&
            message.lockedUntil !== null &&
            message.lockedUntil > input.now
        );
    }

    /** Runs one operation in a transaction. Neither the log nor the error carries an address. */
    private async run<T>(
        method: string,
        context: Readonly<Record<string, unknown>>,
        tx: DrizzleClient | undefined,
        work: (tx: DrizzleClient) => Promise<T>
    ): Promise<T> {
        try {
            const result = await (tx ? work(tx) : getDb().transaction(work));
            logQuery(ENTITY, method, context, null);
            return result;
        } catch (error) {
            return failIntegrationModel({ entity: ENTITY, method, context, error, redact: true });
        }
    }
}

/** Shared instance of {@link DirectEmailGroupSendModel}. */
export const directEmailGroupSendModel = new DirectEmailGroupSendModel();
