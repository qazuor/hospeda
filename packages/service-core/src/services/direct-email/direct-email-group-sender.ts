/**
 * @module direct-email-group-sender
 *
 * DirectEmailGroupSender: takes people from the active group send and writes to them one by one
 * (HOS-3828). It is the engine only: whoever schedules it calls {@link DirectEmailGroupSender.run}.
 *
 * Nobody gets the email twice because every person is taken in a transaction that commits BEFORE
 * the provider is called, and nobody in `sending` is ever taken again. So the steps of one person
 * must never share a transaction. The limit per minute and the brake after repeated failures are
 * decided by the database, never counted here.
 */

import { randomUUID } from 'node:crypto';
import {
    type ClaimedDirectEmailRecipient,
    type DirectEmailAttemptResult,
    DirectEmailAudienceModel,
    type DirectEmailGroupContent,
    DirectEmailGroupSendModel,
    DirectEmailMessageModel,
    DirectEmailSuppressionModel
} from '@repo/db';
import type { ServiceConfig, ServiceLogger } from '../../types/index.js';
import { serviceLogger } from '../../utils/service-logger.js';
import type { DirectEmailMailerPort, DirectEmailMailOutcome } from './direct-email.ports.js';
import { buildDirectEmailFromName } from './direct-email-send.helpers.js';
import { buildDirectEmailOptOutUrl } from './direct-email-token.helpers.js';

/** Past this point a run takes nobody else. */
export const DIRECT_EMAIL_GROUP_RUN_BUDGET_MS = 40_000;

/**
 * How long a run holds the send. Longer than the budget plus the slowest email in flight (the
 * mail client gives up after 10 s), and shorter than a minute: nothing releases it early, so a
 * longer one would make a run per minute find the send taken every other time.
 */
export const DIRECT_EMAIL_GROUP_LEASE_MS = 55_000;

/** Why a run ended. */
export type DirectEmailGroupRunEnd =
    /** There is no active send, or another run holds it. */
    | 'idle'
    /** Nobody was waiting: the send is finished. */
    | 'done'
    /** The provider kept failing and the send stopped itself. */
    | 'stopped'
    /** The minute is full, or the provider asked to wait. The next run goes on. */
    | 'rate_limited'
    /** The run no longer holds the send, for example because an admin stopped it. */
    | 'lost'
    /** The time of the run is over. The next run goes on. */
    | 'budget'
    /** The caller asked to end. The next run goes on. */
    | 'aborted'
    /** Something failed on our side. The error is in the log. */
    | 'failed';

/** What a run did. */
export interface DirectEmailGroupRunResult {
    /** `null` when the run took no send. */
    readonly messageId: string | null;
    readonly endedBy: DirectEmailGroupRunEnd;
    /** Results saved by this run. Only `accepted` was sent. */
    readonly results: Readonly<Record<DirectEmailAttemptResult['outcome'], number>>;
}

/** Constructor options of {@link DirectEmailGroupSender}. */
export interface DirectEmailGroupSenderOptions {
    /** Sends one email. It must not retry: a retry after a timeout can send it twice. */
    readonly mailer: Pick<DirectEmailMailerPort, 'send'>;
    /** Web origin the opt-out page lives on. */
    readonly siteUrl: string;
    readonly now?: () => Date;
    readonly groupSendModel?: DirectEmailGroupSendModel;
    readonly messageModel?: DirectEmailMessageModel;
    readonly suppressionModel?: DirectEmailSuppressionModel;
    readonly audienceModel?: DirectEmailAudienceModel;
}

/** Translates the answer of the mailer. Without proof that it was not sent, it is `uncertain`. */
function resultOf(outcome: DirectEmailMailOutcome): DirectEmailAttemptResult {
    // The recipient allowlist of a test environment dropped it.
    if (outcome.skipped) return { outcome: 'skipped', reason: 'not_allowed' };
    if (outcome.success) {
        return { outcome: 'accepted', providerMessageId: outcome.messageId ?? null };
    }
    return { outcome: outcome.failure ?? 'uncertain' };
}

/**
 * Sends the active group send, a run at a time. Several runs at once are safe.
 *
 * @example
 * ```ts
 * const sender = new DirectEmailGroupSender({ logger }, { mailer, siteUrl });
 * const { endedBy, results } = await sender.run({ signal });
 * ```
 */
export class DirectEmailGroupSender {
    private readonly logger: ServiceLogger;
    private readonly mailer: DirectEmailGroupSenderOptions['mailer'];
    private readonly siteUrl: string;
    private readonly now: () => Date;
    private readonly groupSendModel: DirectEmailGroupSendModel;
    private readonly messageModel: DirectEmailMessageModel;
    private readonly suppressionModel: DirectEmailSuppressionModel;
    private readonly audienceModel: DirectEmailAudienceModel;

    constructor(config: ServiceConfig, options: DirectEmailGroupSenderOptions) {
        this.logger = config.logger ?? serviceLogger;
        this.mailer = options.mailer;
        this.siteUrl = options.siteUrl;
        this.now = options.now ?? (() => new Date());
        this.groupSendModel = options.groupSendModel ?? new DirectEmailGroupSendModel();
        this.messageModel = options.messageModel ?? new DirectEmailMessageModel();
        this.suppressionModel = options.suppressionModel ?? new DirectEmailSuppressionModel();
        this.audienceModel = options.audienceModel ?? new DirectEmailAudienceModel();
    }

    /**
     * Writes to as many people as the time and the limit per minute allow.
     *
     * It never throws. If a result cannot be saved the run ends there: that person stays in
     * `sending`, shown as unconfirmed, and is not tried again.
     *
     * @param input.signal - Ends the run before the next person; the email in flight finishes
     * @returns Why it ended and the results it saved
     */
    public async run(
        input: { readonly signal?: AbortSignal } = {}
    ): Promise<DirectEmailGroupRunResult> {
        const { signal } = input;
        const owner = randomUUID();
        const startedAt = this.now();
        const results = { accepted: 0, rejected: 0, uncertain: 0, rate_limited: 0, skipped: 0 };
        let messageId: string | null = null;
        let step = 'acquire';
        const end = (endedBy: DirectEmailGroupRunEnd): DirectEmailGroupRunResult => ({
            messageId,
            endedBy,
            results
        });

        try {
            if (signal?.aborted) return end('aborted');
            const send = await this.groupSendModel.acquire({
                owner,
                leaseMs: DIRECT_EMAIL_GROUP_LEASE_MS,
                now: startedAt
            });
            if (!send) return end('idle');
            messageId = send.messageId;
            step = 'content';
            const content = await this.messageModel.findGroupContent(send);
            if (!content) throw new Error('Group send without content');

            for (;;) {
                // Both before taking somebody: a person taken and not sent to is never retried.
                if (signal?.aborted) return end('aborted');
                if (
                    this.now().getTime() - startedAt.getTime() >=
                    DIRECT_EMAIL_GROUP_RUN_BUDGET_MS
                ) {
                    return end('budget');
                }
                const holder = { messageId: send.messageId, owner };
                step = 'claim';
                const claim = await this.groupSendModel.claimNext({ ...holder, now: this.now() });
                if (claim.status === 'empty') {
                    step = 'finish';
                    const finished = await this.groupSendModel.finish({
                        ...holder,
                        now: this.now()
                    });
                    return end(finished ? 'done' : 'lost');
                }
                if (claim.status !== 'claimed') return end(claim.status);

                const { recipient, attemptId } = claim;
                const { result, broken } = await this.attempt({ ...send, recipient, content });
                step = 'settle';
                const { recorded, stopped } = await this.groupSendModel.settle({
                    ...result,
                    recipientId: recipient.id,
                    attemptId,
                    now: this.now()
                });
                if (!recorded) throw new Error('Attempt result not recorded');
                results[result.outcome] += 1;
                if (stopped) return end('stopped');
                if (broken) return end('failed');
                if (result.outcome === 'rate_limited') return end('rate_limited');
            }
        } catch (error) {
            this.logFailure({ messageId, step, error });
            return end('failed');
        }
    }

    /** Checks and writes to one person. `broken`: our own check failed, so the run must end. */
    private async attempt(input: {
        readonly messageId: string;
        readonly recipient: ClaimedDirectEmailRecipient;
        readonly content: DirectEmailGroupContent;
    }): Promise<{ readonly result: DirectEmailAttemptResult; readonly broken: boolean }> {
        const { messageId, recipient, content } = input;
        try {
            const reason = await this.exclusionOf(recipient);
            if (reason) return { result: { outcome: 'skipped', reason }, broken: false };
        } catch (error) {
            // It was surely not sent, so not `uncertain`. Back to waiting would take the same
            // person forever if the check always fails; `rejected` counts for the brake.
            this.logFailure({ messageId, step: 'check', error });
            return { result: { outcome: 'rejected' }, broken: true };
        }
        try {
            const outcome = await this.mailer.send({
                to: recipient.email,
                subject: content.subject,
                bodyJson: content.bodyJson,
                optOutUrl: buildDirectEmailOptOutUrl({
                    siteUrl: this.siteUrl,
                    token: recipient.optOutToken
                }),
                isTest: false,
                fromEmail: content.fromEmail,
                fromName: content.fromName ?? buildDirectEmailFromName(undefined),
                replyTo: content.replyToEmail
            });
            return { result: resultOf(outcome), broken: false };
        } catch (error) {
            // The port promises not to throw: nobody knows how far it got.
            this.logFailure({ messageId, step: 'send', error });
            return { result: { outcome: 'uncertain' }, broken: false };
        }
    }

    /**
     * Why somebody of the frozen list must not get the email any more, or `null`. Same rules as
     * the audience, except the cooldown: this very attempt would count for it. The newsletter is
     * never looked at.
     */
    private async exclusionOf(
        recipient: ClaimedDirectEmailRecipient
    ): Promise<'opted_out' | 'not_allowed' | null> {
        const suppressed = await this.suppressionModel.findSuppressedEmails([recipient.email]);
        if (suppressed.length > 0) return 'opted_out';
        if (!recipient.userId) return 'not_allowed';
        const [account] = await this.audienceModel.findCandidates({
            userIds: [recipient.userId],
            now: this.now()
        });
        if (!account) return 'not_allowed';
        if (account.optedOut) return 'opted_out';
        const allowed =
            !account.deleted &&
            !account.banned &&
            !account.internal &&
            account.verified &&
            !account.bounced &&
            // The frozen address is no longer the one this account verified.
            account.email === recipient.email;
        return allowed ? null : 'not_allowed';
    }

    /** Only the kind of error: its text can quote an address or an opt-out token. */
    private logFailure(input: {
        readonly messageId: string | null;
        readonly step: string;
        readonly error: unknown;
    }): void {
        const { messageId, step, error } = input;
        this.logger.error(
            { messageId, step, error: error instanceof Error ? error.name : 'unknown' },
            'Direct email group send failed'
        );
    }
}
