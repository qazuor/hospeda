import { NewsletterScheduleOptOutModel } from '@repo/db';
import type {
    NewsletterScheduleOptOutListSchema,
    NewsletterScheduleOptOutResponseSchema,
    NewsletterScheduleOptOutRevertSchema
} from '@repo/schemas';
import {
    NewsletterScheduleOptOutBodySchema,
    NewsletterScheduleOptOutParamsSchema,
    NewsletterSubscriberStatusEnumSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import type { z } from 'zod';
import type { Actor, ServiceOutput } from '../../../types/index.js';
import { verifyScheduleOptOutToken } from '../newsletter-token.helpers.js';

const invalidToken = { reason: 'NEWSLETTER_TOKEN_INVALID', message: 'Invalid newsletter token' };
const notFound = {
    code: ServiceErrorCode.NOT_FOUND,
    message: 'Newsletter preference target not found'
};
const unauthorized = { code: ServiceErrorCode.UNAUTHORIZED, message: 'Authentication required' };

type Confirmation = z.infer<typeof NewsletterScheduleOptOutResponseSchema>;
type Reversion = z.infer<typeof NewsletterScheduleOptOutRevertSchema>;

async function persist<T>(operation: () => Promise<ServiceOutput<T>>): Promise<ServiceOutput<T>> {
    try {
        return await operation();
    } catch {
        // Never expose database details or the bearer token to the caller.
        return {
            error: {
                code: ServiceErrorCode.INTERNAL_ERROR,
                message: 'Newsletter preference operation failed'
            }
        };
    }
}

/** Manage per-template opt-outs independently of the global subscription. */
export class NewsletterScheduleOptOutService {
    constructor(
        private readonly options: {
            readonly secret?: string;
            readonly secretPrev?: string;
            readonly model?: NewsletterScheduleOptOutModel;
        } = {}
    ) {}

    private get model() {
        return this.options.model ?? new NewsletterScheduleOptOutModel();
    }

    /** Confirm a preference using a scoped, signed footer token. */
    async optOutByToken(input: { readonly token: string }): Promise<ServiceOutput<Confirmation>> {
        const parsed = NewsletterScheduleOptOutBodySchema.safeParse(input);
        if (!parsed.success)
            return { error: { code: ServiceErrorCode.VALIDATION_ERROR, ...invalidToken } };
        const { secret, secretPrev } = this.options;
        if (!secret)
            return {
                error: {
                    code: ServiceErrorCode.SERVICE_UNAVAILABLE,
                    message: 'Newsletter service is not available'
                }
            };
        let target: ReturnType<typeof verifyScheduleOptOutToken>;
        try {
            target = verifyScheduleOptOutToken({ token: parsed.data.token, secret, secretPrev });
            if (
                !NewsletterScheduleOptOutParamsSchema.shape.scheduleId.safeParse(
                    target.subscriberId
                ).success
            ) {
                return { error: { code: ServiceErrorCode.UNAUTHORIZED, ...invalidToken } };
            }
        } catch {
            return { error: { code: ServiceErrorCode.UNAUTHORIZED, ...invalidToken } };
        }
        return persist<Confirmation>(async () => {
            const record = await this.model.record(target);
            return record
                ? {
                      data: {
                          status: record.inserted ? 'opted_out' : 'already_opted_out',
                          publicName: record.publicName
                      }
                  }
                : { error: notFound };
        });
    }

    /** List preferences owned by the authenticated actor. */
    async listOwn({
        actor
    }: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<z.infer<typeof NewsletterScheduleOptOutListSchema>>> {
        if (!actor.id) return { error: unauthorized };
        return persist(async () => {
            const rows = await this.model.listOwn({ userId: actor.id });
            return {
                data: rows.map((row) => ({
                    ...row,
                    subscriberStatus: NewsletterSubscriberStatusEnumSchema.parse(
                        row.subscriberStatus
                    ),
                    optedOutAt: row.optedOutAt.toISOString()
                }))
            };
        });
    }

    /** Clear a preference if it belongs to the authenticated actor. */
    async revertOwn(input: {
        readonly actor: Actor;
        readonly scheduleId: string;
    }): Promise<ServiceOutput<Reversion>> {
        if (!input.actor.id) return { error: unauthorized };
        if (!NewsletterScheduleOptOutParamsSchema.safeParse(input).success) {
            return {
                error: { code: ServiceErrorCode.VALIDATION_ERROR, message: 'Invalid schedule id' }
            };
        }
        return persist<Reversion>(async () =>
            (await this.model.revertOwn({ userId: input.actor.id, scheduleId: input.scheduleId }))
                ? { data: { status: 'reverted' } }
                : { error: notFound }
        );
    }

    /** Count opt-outs for the authorized admin schedule detail. */
    async countBySchedule(input: {
        readonly actor: Actor;
        readonly scheduleId: string;
    }): Promise<ServiceOutput<number>> {
        if (!input.actor.id) return { error: unauthorized };
        if (!input.actor.permissions.includes(PermissionEnum.NEWSLETTER_SCHEDULE_VIEW)) {
            return {
                error: {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Schedule view permission required'
                }
            };
        }
        if (!NewsletterScheduleOptOutParamsSchema.safeParse(input).success) {
            return {
                error: { code: ServiceErrorCode.VALIDATION_ERROR, message: 'Invalid schedule id' }
            };
        }
        return persist(async () => ({
            data: await this.model.countBySchedule({ scheduleId: input.scheduleId })
        }));
    }
}
