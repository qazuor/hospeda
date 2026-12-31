/**
 * @module entities/direct-email/direct-email-group.schema
 *
 * Request and response of a direct email to a group (HOS-3822), and its progress (HOS-3835).
 */

import { z } from 'zod';
import { AdminSearchBaseSchema } from '../../common/admin-search.schema.js';
import { DirectEmailRecipientStatusEnum } from '../../enums/direct-email-recipient-status.enum.js';
import {
    DirectEmailBodySchema,
    DirectEmailGroupStatusSchema,
    DirectEmailRecipientSchema,
    DirectEmailSubjectSchema
} from './direct-email.schema.js';
import {
    DirectEmailAudiencePreviewSchema,
    DirectEmailSegmentKeySchema
} from './direct-email-segment.schema.js';

/** Most people one group send reaches. */
export const DIRECT_EMAIL_GROUP_MAX_RECIPIENTS = 2000;

/** Most people written to per minute, over every group send. */
export const DIRECT_EMAIL_GROUP_RATE_LIMIT = 50;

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

/** `error.reason` of a confirmation whose group changed since the preview. */
export const DIRECT_EMAIL_AUDIENCE_CHANGED_REASON = 'DIRECT_EMAIL_AUDIENCE_CHANGED';

/**
 * Details of the 409 {@link DIRECT_EMAIL_AUDIENCE_CHANGED_REASON}: the new preview without its sample. Error
 * details end up in logs, so they never carry names or addresses.
 */
export const DirectEmailAudienceChangedDetailsSchema = DirectEmailAudiencePreviewSchema.omit({
    sample: true
});

/** TypeScript type inferred from {@link DirectEmailAudienceChangedDetailsSchema}. */
export type DirectEmailAudienceChangedDetails = z.infer<
    typeof DirectEmailAudienceChangedDetailsSchema
>;

/**
 * Result of one person of a group send: the stored status, plus `uncertain` for whoever was
 * being sent to when the provider did not answer, or when the send ended without their result.
 * Those are never counted as `sending`.
 */
export const DirectEmailGroupRecipientStatusSchema = z.enum({
    ...DirectEmailRecipientStatusEnum,
    UNCERTAIN: 'uncertain'
} as const);

/** TypeScript type inferred from {@link DirectEmailGroupRecipientStatusSchema}. */
export type DirectEmailGroupRecipientStatus = z.infer<typeof DirectEmailGroupRecipientStatusSchema>;

/** Response of `GET /admin/direct-emails/{id}/progress`. */
export const DirectEmailGroupProgressSchema = z.object({
    groupStatus: DirectEmailGroupStatusSchema,
    /** Why it stopped; `null` unless it did. */
    stopReason: z.string().nullable(),
    /** A plain string, not the closed catalogue: a retired group must still open. */
    segment: z.string(),
    /** People the frozen list has. The counts add up to it. */
    total: z.number().int().min(0),
    /** People by result. Every result is present, with 0 when nobody has it. */
    counts: z.record(DirectEmailGroupRecipientStatusSchema, z.number().int().min(0)),
    finishedAt: z.coerce.date().nullable()
});

/** TypeScript type inferred from {@link DirectEmailGroupProgressSchema}. */
export type DirectEmailGroupProgress = z.infer<typeof DirectEmailGroupProgressSchema>;

/** Query of `GET /admin/direct-emails/{id}/recipients`. */
export const DirectEmailGroupRecipientSearchSchema = AdminSearchBaseSchema.pick({
    page: true,
    pageSize: true
}).extend({
    status: DirectEmailGroupRecipientStatusSchema.optional()
});

/** TypeScript type inferred from {@link DirectEmailGroupRecipientSearchSchema}. */
export type DirectEmailGroupRecipientSearch = z.infer<typeof DirectEmailGroupRecipientSearchSchema>;

/** One row of `GET /admin/direct-emails/{id}/recipients`. Never the opt-out token. */
export const DirectEmailGroupRecipientSchema = DirectEmailRecipientSchema.extend({
    status: DirectEmailGroupRecipientStatusSchema
});

/** TypeScript type inferred from {@link DirectEmailGroupRecipientSchema}. */
export type DirectEmailGroupRecipient = z.infer<typeof DirectEmailGroupRecipientSchema>;
