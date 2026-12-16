import { z } from 'zod';
import {
    ReferralProgramShapeSchema,
    ReferralRewardKindSchema,
    ReferralRewardStatusSchema,
    ReferralStatusSchema,
    ReferralVoidReasonSchema
} from './referral.schema.js';

/**
 * Admin contracts of the referral program (HOS-3059, spec §7.6).
 *
 * Dates travel as ISO strings. The money-like values of the program are never
 * constants here: they are the `referral_program` row (G7).
 */

/** Maximum length of the free-text note an admin writes when voiding. */
export const REFERRAL_ADMIN_VOID_NOTE_MAX_LENGTH = 500;

/**
 * Typed rejection reasons of the referral admin service. The route layer maps
 * each one to an HTTP answer; a 4xx is never `INTERNAL_ERROR`.
 */
export const REFERRAL_ADMIN_REJECTIONS = [
    'REFERRAL_ADMIN_FORBIDDEN',
    'REFERRAL_NOT_FOUND',
    'REFERRAL_REWARD_NOT_FOUND',
    'REFERRAL_NOT_VOIDABLE',
    'REFERRAL_REWARD_NOT_VOIDABLE',
    'REFERRAL_REWARD_IN_FLIGHT',
    'REFERRAL_PROGRAM_STALE',
    'INVALID_REFERRAL_PROGRAM_INPUT',
    'REFERRAL_REWARD_NOT_STUCK',
    'REFERRAL_REWARD_RETRY_UNSAFE',
    'REFERRAL_REWARD_CLAIM_UNREADABLE'
] as const;

/** A typed rejection reason produced by a referral admin act. */
export type ReferralAdminRejection = (typeof REFERRAL_ADMIN_REJECTIONS)[number];

/** Zod mirror of {@link REFERRAL_ADMIN_REJECTIONS}. */
export const ReferralAdminRejectionSchema = z.enum(REFERRAL_ADMIN_REJECTIONS);

/** Query of the paginated admin referral list. */
export const AdminReferralListQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: ReferralStatusSchema.optional(),
    referrerUserId: z.string().uuid().optional()
});
export type AdminReferralListQuery = z.infer<typeof AdminReferralListQuerySchema>;

/** URL parameters of the void-referral route. */
export const AdminReferralParamsSchema = z.object({ id: z.string().uuid() });

/** URL parameters of the void-reward route. */
export const AdminReferralRewardParamsSchema = z.object({ id: z.string().uuid() });

/** Body of voiding a referral: the note is required. */
export const AdminReferralVoidRequestSchema = z.strictObject({
    reason: z.string().trim().min(1).max(REFERRAL_ADMIN_VOID_NOTE_MAX_LENGTH)
});
export type AdminReferralVoidRequest = z.infer<typeof AdminReferralVoidRequestSchema>;

/** Body of voiding a reward: the note is optional. */
export const AdminReferralRewardVoidRequestSchema = z.strictObject({
    reason: z.string().trim().min(1).max(REFERRAL_ADMIN_VOID_NOTE_MAX_LENGTH).optional()
});
export type AdminReferralRewardVoidRequest = z.infer<typeof AdminReferralRewardVoidRequestSchema>;

/** The reward summary joined to a listed referral. */
export const AdminReferralRewardSummarySchema = z.object({
    id: z.string().uuid(),
    kind: ReferralRewardKindSchema,
    status: ReferralRewardStatusSchema,
    months: z.number().int().positive(),
    lastRefusalReason: z.string().nullable(),
    /** The reward is stuck in an unresolved in-flight claim and needs manual review. */
    needsReview: z.boolean(),
    appliedAt: z.string().datetime().nullable(),
    voidedAt: z.string().datetime().nullable()
});
export type AdminReferralRewardSummary = z.infer<typeof AdminReferralRewardSummarySchema>;

/** One row of the admin referral list. */
export const AdminReferralSchema = z.object({
    id: z.string().uuid(),
    referrerUserId: z.string().uuid(),
    referrerEmail: z.string().nullable(),
    refereeUserId: z.string().uuid(),
    refereeEmail: z.string().nullable(),
    code: z.string(),
    status: ReferralStatusSchema,
    firstChargeAt: z.string().datetime().nullable(),
    qualifiedAt: z.string().datetime().nullable(),
    rewardedAt: z.string().datetime().nullable(),
    voidedAt: z.string().datetime().nullable(),
    voidedReason: ReferralVoidReasonSchema.nullable(),
    voidedBy: z.string().uuid().nullable(),
    createdAt: z.string().datetime(),
    reward: AdminReferralRewardSummarySchema.nullable()
});
export type AdminReferral = z.infer<typeof AdminReferralSchema>;

/** Response of voiding a referral. */
export const AdminReferralVoidResponseSchema = z.object({
    referralId: z.string().uuid(),
    voidedAt: z.string().datetime(),
    voidedBy: z.string().uuid(),
    rewardVoided: z.boolean()
});
export type AdminReferralVoidResponse = z.infer<typeof AdminReferralVoidResponseSchema>;

/** Response of voiding a reward. */
export const AdminReferralRewardVoidResponseSchema = z.object({
    rewardId: z.string().uuid(),
    referralId: z.string().uuid(),
    voidedAt: z.string().datetime(),
    voidedBy: z.string().uuid()
});
export type AdminReferralRewardVoidResponse = z.infer<typeof AdminReferralRewardVoidResponseSchema>;

/**
 * Body of resolving a stuck reward (HOS-3105), by marking it applied or by
 * retrying it: the reason is required and goes to the audit log.
 */
export const AdminReferralRewardResolveRequestSchema = z.strictObject({
    reason: z.string().trim().min(1).max(REFERRAL_ADMIN_VOID_NOTE_MAX_LENGTH)
});
export type AdminReferralRewardResolveRequest = z.infer<
    typeof AdminReferralRewardResolveRequestSchema
>;

/**
 * Response of resolving a stuck reward (HOS-3105). `status` is `APPLIED` after
 * "mark applied" and `PENDING_APPLICATION` after "retry".
 */
export const AdminReferralRewardResolveResponseSchema = z.object({
    rewardId: z.string().uuid(),
    referralId: z.string().uuid(),
    status: ReferralRewardStatusSchema.extract(['APPLIED', 'PENDING_APPLICATION']),
    kind: ReferralRewardKindSchema,
    resolvedAt: z.string().datetime(),
    resolvedBy: z.string().uuid()
});
export type AdminReferralRewardResolveResponse = z.infer<
    typeof AdminReferralRewardResolveResponseSchema
>;

/** The program values plus who last edited them. */
export const AdminReferralProgramSchema = ReferralProgramShapeSchema.extend({
    updatedAt: z.string().datetime(),
    updatedBy: z.string().uuid().nullable()
});
export type AdminReferralProgram = z.infer<typeof AdminReferralProgramSchema>;

/**
 * Partial update of the program values. `expectedUpdatedAt` is the `updatedAt`
 * the editor loaded: a write based on a stale one is answered 409. At least one
 * value is required. The cross-field rule (cap >= reward) needs the stored
 * values, so the service checks it on the merged object (422).
 */
export const AdminReferralProgramUpdateSchema = ReferralProgramShapeSchema.partial()
    .extend({ expectedUpdatedAt: z.string().datetime() })
    .refine((body) => Object.keys(body).filter((key) => key !== 'expectedUpdatedAt').length > 0, {
        message: 'At least one program value is required'
    });
export type AdminReferralProgramUpdate = z.infer<typeof AdminReferralProgramUpdateSchema>;
