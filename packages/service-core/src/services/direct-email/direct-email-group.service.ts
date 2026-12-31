/**
 * @module direct-email-group.service
 *
 * DirectEmailGroupService: confirms a direct email to a group and leaves it in the queue
 * (HOS-3822), and reads how it goes (HOS-3835). It freezes the list the admin saw, one row per
 * person, and sends nothing: the cron that sends reads only what is stored here. It also stops
 * a send for good (HOS-3831).
 */

import { isDeepStrictEqual } from 'node:util';
import {
    DirectEmailGroupSendModel,
    DirectEmailMessageModel,
    DirectEmailRecipientModel
} from '@repo/db';
import type {
    DirectEmailAudienceChangedDetails,
    DirectEmailGroupProgress,
    DirectEmailGroupRecipient,
    SendDirectEmailGroupResponse
} from '@repo/schemas';
import {
    DIRECT_EMAIL_AUDIENCE_CHANGED_REASON,
    DIRECT_EMAIL_GROUP_MAX_RECIPIENTS,
    DirectEmailGroupRecipientSearchSchema,
    SendDirectEmailGroupRequestSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause.js';
import { checkCanSendDirectEmail, checkCanViewDirectEmail } from './direct-email.permissions.js';
import type { DirectEmailAudienceService } from './direct-email-audience.service.js';
import {
    buildDirectEmailFromName,
    requireDirectEmailSenderEmail
} from './direct-email-send.helpers.js';
import { generateDirectEmailOptOutToken } from './direct-email-token.helpers.js';

/** Length of `direct_email_message.from_name`. */
const FROM_NAME_MAX_LENGTH = 120;

/** `stop_reason` of a send that an admin stopped. */
export const DIRECT_EMAIL_GROUP_OPERATOR_REASON = 'operator';

const GroupSendIdSchema = z.object({ id: z.string().uuid() });
const ListGroupRecipientsSchema = DirectEmailGroupRecipientSearchSchema.extend(
    GroupSendIdSchema.shape
);

/** Two identical sends hit both of these at once, and PostgreSQL reports either one. */
const REPEATED_SEND_INDEXES: ReadonlySet<string | undefined> = new Set([
    'direct_email_message_idempotency_key_uidx',
    'direct_email_message_active_group_uidx'
]);

/** Constructor options of {@link DirectEmailGroupService}. */
export interface DirectEmailGroupServiceOptions {
    /** Decides who the send reaches: the same rules as the preview. */
    readonly audienceService: Pick<DirectEmailAudienceService, 'resolveAudience'>;
    /** Resolves the From address, frozen with the send. */
    readonly resolveFromEmail: () => string;
    /** Clock of the confirmation. */
    readonly now?: () => Date;
    readonly messageModel?: DirectEmailMessageModel;
    readonly recipientModel?: DirectEmailRecipientModel;
    readonly groupSendModel?: DirectEmailGroupSendModel;
}

/** A group send waiting in the queue. */
export interface EnqueuedDirectEmailGroup extends SendDirectEmailGroupResponse {
    /** `true` when a repeated key answered the send it had already created. */
    readonly isReplay: boolean;
}

/** Page of the people of a group send. */
export interface DirectEmailGroupRecipientPage {
    readonly items: readonly DirectEmailGroupRecipient[];
    readonly total: number;
}

/** A document as `jsonb` returns it: without `undefined`, whatever the order of its keys. */
const asStored = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** A group send, or the 404 that a message sent to typed addresses also gets. */
function requireGroupSend<T>(found: T | null, id: string): T {
    if (found) return found;
    throw new ServiceError(
        ServiceErrorCode.NOT_FOUND,
        `Group send not found: ${id}`,
        undefined,
        'DIRECT_EMAIL_NOT_FOUND'
    );
}

/**
 * Confirms group sends, reads their progress and stops them.
 *
 * @example
 * ```ts
 * const svc = new DirectEmailGroupService({ logger }, { audienceService, resolveFromEmail });
 * const { data } = await svc.enqueue(actor, {
 *     segment, subject, bodyJson, expectedCount, audienceRevision, idempotencyKey
 * });
 * ```
 */
export class DirectEmailGroupService extends BaseService {
    static readonly ENTITY_NAME = 'directEmailGroup';
    protected override readonly entityName = DirectEmailGroupService.ENTITY_NAME;

    private readonly audienceService: DirectEmailGroupServiceOptions['audienceService'];
    private readonly resolveFromEmail: () => string;
    private readonly now: () => Date;
    private readonly messageModel: DirectEmailMessageModel;
    private readonly recipientModel: DirectEmailRecipientModel;
    private readonly groupSendModel: DirectEmailGroupSendModel;

    constructor(config: ServiceConfig, options: DirectEmailGroupServiceOptions) {
        super(config, DirectEmailGroupService.ENTITY_NAME);
        this.audienceService = options.audienceService;
        this.resolveFromEmail = options.resolveFromEmail;
        this.now = options.now ?? (() => new Date());
        this.messageModel = options.messageModel ?? new DirectEmailMessageModel();
        this.recipientModel = options.recipientModel ?? new DirectEmailRecipientModel();
        this.groupSendModel = options.groupSendModel ?? new DirectEmailGroupSendModel();
    }

    /**
     * Freezes the list of a group send and leaves it `queued`. Requires `DIRECT_EMAIL_SEND`.
     *
     * A repeated `idempotencyKey` answers the send it already created. Refusals, by `reason`:
     * `DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT`, `DIRECT_EMAIL_GROUP_EMPTY`,
     * `DIRECT_EMAIL_GROUP_TOO_LARGE`, `DIRECT_EMAIL_AUDIENCE_CHANGED` (its details are a
     * `DirectEmailAudienceChangedDetails`) and `DIRECT_EMAIL_GROUP_IN_PROGRESS`.
     *
     * @param actor - The admin actor (its email becomes Reply-To, its name the From name)
     * @param input - Group, content, and the count and revision of the preview they saw
     * @param ctx - Optional service context
     * @returns The message id, how many people it reaches and whether it already existed
     */
    public async enqueue(
        actor: Actor,
        input: z.input<typeof SendDirectEmailGroupRequestSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<EnqueuedDirectEmailGroup>> {
        return this.runWithLoggingAndValidation({
            methodName: 'enqueue',
            input: { actor, ...input },
            schema: SendDirectEmailGroupRequestSchema,
            ctx,
            authorize: ({ actor: caller }) => checkCanSendDirectEmail(caller),
            // The subject and the body are free text: they stay out of the log.
            privateLogInput: { segment: input.segment, idempotencyKey: input.idempotencyKey },
            logOutput: ({ messageId, total, isReplay }) => ({ messageId, total, isReplay }),
            execute: async (validated, _actor, { tx }) => {
                const replay = () => this.findReplay({ actor, request: validated, tx });
                // The same key may have been stored, and even started to go out, since the first
                // look: that changes the audience, and a retry must still get its send.
                const refuse = async (error: ServiceError) => {
                    const stored = await replay();
                    if (stored) return stored;
                    throw error;
                };

                const repeated = await replay();
                if (repeated) return repeated;
                const replyToEmail = requireDirectEmailSenderEmail(actor);

                const { recipients, excluded, revision } =
                    await this.audienceService.resolveAudience({
                        segment: validated.segment,
                        now: this.now(),
                        tx
                    });
                const total = recipients.length;
                if (total === 0) {
                    return refuse(
                        new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'The group has nobody to write to.',
                            undefined,
                            'DIRECT_EMAIL_GROUP_EMPTY'
                        )
                    );
                }
                if (total > DIRECT_EMAIL_GROUP_MAX_RECIPIENTS) {
                    return refuse(
                        new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'The group has too many people for one send.',
                            { total, max: DIRECT_EMAIL_GROUP_MAX_RECIPIENTS },
                            'DIRECT_EMAIL_GROUP_TOO_LARGE'
                        )
                    );
                }
                if (total !== validated.expectedCount || revision !== validated.audienceRevision) {
                    const details: DirectEmailAudienceChangedDetails = {
                        recipientCount: total,
                        excluded,
                        audienceRevision: revision
                    };
                    return refuse(
                        new ServiceError(
                            ServiceErrorCode.ALREADY_EXISTS,
                            'The people in the group changed since the preview.',
                            details,
                            DIRECT_EMAIL_AUDIENCE_CHANGED_REASON
                        )
                    );
                }

                try {
                    const { id } = await this.messageModel.createGroupSend({
                        message: {
                            subject: validated.subject,
                            bodyJson: validated.bodyJson,
                            templateId: validated.templateId ?? null,
                            sentBy: actor.id,
                            fromEmail: this.resolveFromEmail(),
                            fromName: buildDirectEmailFromName(actor.name).slice(
                                0,
                                FROM_NAME_MAX_LENGTH
                            ),
                            replyToEmail,
                            idempotencyKey: validated.idempotencyKey,
                            segmentKey: validated.segment
                        },
                        recipients: recipients.map(({ userId, email }) => ({
                            userId,
                            email,
                            optOutToken: generateDirectEmailOptOutToken()
                        })),
                        tx
                    });
                    return { messageId: id, total, isReplay: false };
                } catch (error) {
                    const cause = extractPostgresErrorCause(error);
                    if (cause?.code !== '23505' || !REPEATED_SEND_INDEXES.has(cause.constraint)) {
                        throw error;
                    }
                    return refuse(
                        new ServiceError(
                            ServiceErrorCode.ALREADY_EXISTS,
                            'Another group send is still in progress.',
                            undefined,
                            'DIRECT_EMAIL_GROUP_IN_PROGRESS'
                        )
                    );
                }
            }
        });
    }

    /**
     * How a group send goes: its state and how many people have each result. Requires
     * `DIRECT_EMAIL_VIEW`. A message sent to typed addresses answers NOT_FOUND.
     *
     * @param actor - The admin actor
     * @param input - Message id
     * @param ctx - Optional service context
     * @returns The progress
     */
    public async getProgress(
        actor: Actor,
        input: z.input<typeof GroupSendIdSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DirectEmailGroupProgress>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getProgress',
            input: { actor, ...input },
            schema: GroupSendIdSchema,
            ctx,
            authorize: ({ actor: caller }) => checkCanViewDirectEmail(caller),
            execute: async ({ id }, _actor, { tx }) =>
                requireGroupSend(
                    await this.recipientModel.findGroupProgress({ messageId: id, tx }),
                    id
                )
        });
    }

    /**
     * One page of the people of a group send with their result, in address order. Requires
     * `DIRECT_EMAIL_VIEW`. A message sent to typed addresses answers NOT_FOUND.
     *
     * @param actor - The admin actor
     * @param input - Message id, page and optional result to filter by
     * @param ctx - Optional service context
     * @returns The page and the total that matches
     */
    public async listRecipients(
        actor: Actor,
        input: z.input<typeof ListGroupRecipientsSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DirectEmailGroupRecipientPage>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listRecipients',
            input: { actor, ...input },
            schema: ListGroupRecipientsSchema,
            ctx,
            authorize: ({ actor: caller }) => checkCanViewDirectEmail(caller),
            // The rows carry addresses: they stay out of the log.
            logOutput: ({ items, total }) => ({ items: items.length, total }),
            execute: async ({ id, ...page }, _actor, { tx }) =>
                requireGroupSend(
                    await this.recipientModel.findGroupPage({ messageId: id, ...page, tx }),
                    id
                )
        });
    }

    /**
     * Stops a group send for good: whoever was waiting gets nothing, and the email already on
     * its way ends and keeps its result. Requires `DIRECT_EMAIL_SEND`.
     *
     * A message sent to typed addresses answers NOT_FOUND. One that already finished or stopped
     * answers `DIRECT_EMAIL_GROUP_ALREADY_OVER`.
     *
     * @param actor - The admin actor
     * @param input - Message id
     * @param ctx - Optional service context
     * @returns The new state of the send
     */
    public async stop(
        actor: Actor,
        input: z.input<typeof GroupSendIdSchema>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ readonly groupStatus: 'stopped' }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'stop',
            input: { actor, ...input },
            schema: GroupSendIdSchema,
            ctx,
            authorize: ({ actor: caller }) => checkCanSendDirectEmail(caller),
            execute: async ({ id }, _actor, { tx }) => {
                const stopped = await this.groupSendModel.stop({
                    messageId: id,
                    reason: DIRECT_EMAIL_GROUP_OPERATOR_REASON,
                    now: this.now(),
                    tx
                });
                if (stopped) return { groupStatus: 'stopped' as const };
                // Asked after the refusal, not before: a send that is over never goes back, so
                // nothing can change between the two answers.
                requireGroupSend(
                    await this.recipientModel.findGroupProgress({ messageId: id, tx }),
                    id
                );
                throw new ServiceError(
                    ServiceErrorCode.ALREADY_EXISTS,
                    'The group send already finished or was stopped.',
                    undefined,
                    'DIRECT_EMAIL_GROUP_ALREADY_OVER'
                );
            }
        });
    }

    /** The send this key already created, `null` for a new key; throws if it was another one. */
    private async findReplay(input: {
        readonly actor: Actor;
        readonly request: z.infer<typeof SendDirectEmailGroupRequestSchema>;
        readonly tx: ServiceContext['tx'];
    }): Promise<EnqueuedDirectEmailGroup | null> {
        const { actor, request, tx } = input;
        const existing = await this.messageModel.findSendIdentity({
            idempotencyKey: request.idempotencyKey,
            tx
        });
        if (!existing) return null;
        const sameSend =
            existing.sentBy === actor.id &&
            existing.segmentKey === request.segment &&
            existing.subject === request.subject &&
            isDeepStrictEqual(asStored(existing.bodyJson), asStored(request.bodyJson));
        if (!sameSend) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'That send key belongs to another message.',
                undefined,
                'DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT'
            );
        }
        return { messageId: existing.id, total: existing.audienceTotal ?? 0, isReplay: true };
    }
}
