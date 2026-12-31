import { z } from 'zod';
import { EntityRefSchema } from '../../common/entity-ref.schema.js';
import { CancellationReasonSchema } from '../../enums/cancellation-reason.schema.js';
import {
    type SubscriptionCancellationParamsSchema,
    SubscriptionCancellationPreviewResponseSchema
} from './subscription-self-cancel.schema.js';

/** Origins the admin may confirm before cancelling a subscription. */
export const AdminSubscriptionCancellationExpectedOriginSchema = z.enum([
    'ACTIVE',
    'GRACE_PERIOD',
    'SUSPENDED'
]);

/**
 * What the owner sees before cancelling, plus whose subscription it is (HOS-4573). Only the admin
 * route answers the reference: the owner's own preview keeps its contract.
 */
export const AdminSubscriptionCancellationPreviewResponseSchema = z.intersection(
    SubscriptionCancellationPreviewResponseSchema,
    z.object({ subscription: EntityRefSchema })
);

/** Request body for administrative cancellation without a refund. */
export const AdminSubscriptionCancellationRequestSchema = z.strictObject({
    expectedOrigin: AdminSubscriptionCancellationExpectedOriginSchema,
    note: z.string().trim().min(1).max(2000).optional(),
    reason: CancellationReasonSchema.optional()
});

/** Result of administrative cancellation without a refund. */
export const AdminSubscriptionCancellationResponseSchema = z
    .object({
        subscriptionId: z.string().uuid(),
        outcome: z.enum(['SCHEDULED', 'ALREADY_SCHEDULED', 'CANCELLED', 'ALREADY_CANCELLED']),
        transition: z.enum(['S11', 'S23', 'S24']).nullable(),
        serviceEndsAt: z.string().datetime().nullable(),
        cancelCall: z
            .enum(['SENT', 'NOT_NEEDED', 'NOTICE_PENDING', 'FAILED', 'NOT_APPLICABLE'])
            .optional(),
        escalated: z.enum(['NO_RECIPIENT', 'DELIVERY_EXHAUSTED']).optional()
    })
    .superRefine((response, ctx) => {
        const already =
            response.outcome === 'ALREADY_SCHEDULED' || response.outcome === 'ALREADY_CANCELLED';
        if (already && response.transition !== null)
            ctx.addIssue({ code: 'custom', message: 'Already outcomes have no transition' });
        if (already && (response.cancelCall !== undefined || response.escalated !== undefined))
            ctx.addIssue({
                code: 'custom',
                message: 'Already outcomes omit provider call details'
            });
        if (!already && response.cancelCall === undefined)
            ctx.addIssue({ code: 'custom', message: 'Executed outcomes include cancelCall' });
    });

/** Parsed request for administrative cancellation without a refund. */
export type AdminSubscriptionCancellationRequest = z.infer<
    typeof AdminSubscriptionCancellationRequestSchema
>;
/** Origin the admin confirmed before cancellation. */
export type AdminSubscriptionCancellationExpectedOrigin = z.infer<
    typeof AdminSubscriptionCancellationExpectedOriginSchema
>;
/** Parsed response for administrative cancellation without a refund. */
export type AdminSubscriptionCancellationResponse = z.infer<
    typeof AdminSubscriptionCancellationResponseSchema
>;
/** Parsed response of the administrative cancellation preview. */
export type AdminSubscriptionCancellationPreviewResponse = z.infer<
    typeof AdminSubscriptionCancellationPreviewResponseSchema
>;
/** Reused cancellation route parameters. */
export type AdminSubscriptionCancellationParams = z.infer<
    typeof SubscriptionCancellationParamsSchema
>;
