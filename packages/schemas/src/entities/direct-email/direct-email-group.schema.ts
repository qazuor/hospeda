/**
 * @module entities/direct-email/direct-email-group.schema
 *
 * Request and response of a direct email to a group (HOS-3822).
 */

import { z } from 'zod';
import { DirectEmailBodySchema, DirectEmailSubjectSchema } from './direct-email.schema.js';
import {
    DirectEmailAudiencePreviewSchema,
    DirectEmailSegmentKeySchema
} from './direct-email-segment.schema.js';

/** Most people one group send reaches. */
export const DIRECT_EMAIL_GROUP_MAX_RECIPIENTS = 2000;

/** Confirmation of a group send. */
export const SendDirectEmailGroupRequestSchema = z
    .object({
        segment: DirectEmailSegmentKeySchema,
        subject: DirectEmailSubjectSchema,
        bodyJson: DirectEmailBodySchema,
        /** Template the admin started from, kept for the history only. */
        templateId: z.string().uuid().nullish(),
        /** Number of recipients the admin typed to confirm. */
        expectedCount: z.number().int().min(0),
        /** `audienceRevision` of the preview the admin saw. */
        audienceRevision: DirectEmailAudiencePreviewSchema.shape.audienceRevision,
        /** Client UUID of the compose session. A repeated one answers the send it created. */
        idempotencyKey: z.string().uuid()
    })
    .strict();

/** TypeScript type inferred from {@link SendDirectEmailGroupRequestSchema}. */
export type SendDirectEmailGroupRequest = z.infer<typeof SendDirectEmailGroupRequestSchema>;

/** A group send waiting in the queue, or the one a repeated key already created. */
export const SendDirectEmailGroupResponseSchema = z.object({
    messageId: z.string().uuid(),
    /** People the frozen list has. */
    total: z.number().int().min(0)
});

/** TypeScript type inferred from {@link SendDirectEmailGroupResponseSchema}. */
export type SendDirectEmailGroupResponse = z.infer<typeof SendDirectEmailGroupResponseSchema>;

/**
 * Details of the 409 `DIRECT_EMAIL_AUDIENCE_CHANGED`: the new preview without its sample. Error
 * details end up in logs, so they never carry names or addresses.
 */
export const DirectEmailAudienceChangedDetailsSchema = DirectEmailAudiencePreviewSchema.omit({
    sample: true
});

/** TypeScript type inferred from {@link DirectEmailAudienceChangedDetailsSchema}. */
export type DirectEmailAudienceChangedDetails = z.infer<
    typeof DirectEmailAudienceChangedDetailsSchema
>;
