import { z } from 'zod';

/**
 * Customer referral program vocabularies and row shapes (HOS-3054, HOS-3055).
 *
 * The closed value lists below are the single source of the persisted values:
 * `@repo/db` imports them to build the CHECK constraints of `referral` and
 * `referral_reward`. The program's VALUES (months, days, cap) are DB rows in
 * `referral_program`, never constants here (G7, owner decision D4).
 */

/** Lifecycle of a referral (spec §7.1). */
export const REFERRAL_STATUS_VALUES = [
    'SIGNED_UP',
    'QUALIFYING',
    'QUALIFIED',
    'REWARDED',
    'VOIDED'
] as const;

/** Why a referral was voided (spec §8). */
export const REFERRAL_VOID_REASON_VALUES = [
    'SELF',
    'PRIOR_SUBSCRIBER',
    'REFUNDED',
    'CHARGEBACK',
    'ADMIN'
] as const;

/** What a reward was applied (or banked) as (spec §7.4). */
export const REFERRAL_REWARD_KIND_VALUES = [
    'COURTESY_MONTH',
    'TRIAL_EXTENSION',
    'BANKED_MONTH'
] as const;

/** Lifecycle of a reward (spec §7.4). */
export const REFERRAL_REWARD_STATUS_VALUES = [
    'PENDING_APPLICATION',
    'APPLIED',
    'VOIDED',
    'OVER_CAP'
] as const;

/** One referral status. */
export const ReferralStatusSchema = z.enum(REFERRAL_STATUS_VALUES);
export type ReferralStatus = z.infer<typeof ReferralStatusSchema>;

/** One referral void reason. */
export const ReferralVoidReasonSchema = z.enum(REFERRAL_VOID_REASON_VALUES);
export type ReferralVoidReason = z.infer<typeof ReferralVoidReasonSchema>;

/** One referral reward kind. */
export const ReferralRewardKindSchema = z.enum(REFERRAL_REWARD_KIND_VALUES);
export type ReferralRewardKind = z.infer<typeof ReferralRewardKindSchema>;

/** One referral reward status. */
export const ReferralRewardStatusSchema = z.enum(REFERRAL_REWARD_STATUS_VALUES);
export type ReferralRewardStatus = z.infer<typeof ReferralRewardStatusSchema>;

/** Maximum stored length of a referral code (`referral_code.code`, `referral.code`). */
export const REFERRAL_CODE_MAX_LENGTH = 16;

/**
 * A referral code as stored and as typed in a link: uppercase letters and
 * digits only, at most {@link REFERRAL_CODE_MAX_LENGTH} characters. Input is
 * trimmed and uppercased before the check so a hand-typed link still matches.
 */
export const ReferralCodeValueSchema = z
    .string()
    .trim()
    .toUpperCase()
    .min(1)
    .max(REFERRAL_CODE_MAX_LENGTH)
    .regex(/^[A-Z0-9]+$/);
export type ReferralCodeValue = z.infer<typeof ReferralCodeValueSchema>;

/**
 * Upper bounds of the editable program values. They are validation limits, not
 * commercial values: the DB CHECKs of `referral_program` only require positive
 * numbers (and a non-negative hold), so these bounds sit strictly inside them.
 */
export const REFERRAL_PROGRAM_BOUNDS = {
    rewardMonthsMax: 12,
    holdDaysMax: 365,
    annualCapMonthsMax: 120,
    cookieDaysMax: 365
} as const;

/**
 * The editable values of the program as a plain object (owner decision D4), kept
 * apart from the cross-field rule so it can be extended and made partial. Bounds
 * mirror the CHECK constraints of `referral_program` (a hold of 0 days is allowed:
 * it is how the staging smoke shortens the hold) plus the upper bounds above.
 */
export const ReferralProgramShapeSchema = z.strictObject({
    rewardMonths: z.number().int().positive().max(REFERRAL_PROGRAM_BOUNDS.rewardMonthsMax),
    holdDays: z.number().int().nonnegative().max(REFERRAL_PROGRAM_BOUNDS.holdDaysMax),
    annualCapMonths: z.number().int().positive().max(REFERRAL_PROGRAM_BOUNDS.annualCapMonthsMax),
    cookieDays: z.number().int().positive().max(REFERRAL_PROGRAM_BOUNDS.cookieDaysMax),
    enabled: z.boolean(),
    /**
     * HOS-3104: the system promo code (`systemPurpose = 'REFERRAL_REFEREE'`) an
     * attributed referee gets on the first payment of a monthly plan; null = none.
     */
    refereePromoCodeId: z.uuid().nullable()
});

/**
 * The editable values of the program, with the cross-field rule: the annual cap
 * can never be below the months one referral earns, or no referral could ever
 * be rewarded in full.
 */
export const ReferralProgramValuesSchema = ReferralProgramShapeSchema.refine(
    (values) => values.annualCapMonths >= values.rewardMonths,
    { path: ['annualCapMonths'], message: 'annualCapMonths must be at least rewardMonths' }
);
export type ReferralProgramValues = z.infer<typeof ReferralProgramValuesSchema>;

/** The singleton `referral_program` row. */
export const ReferralProgramSchema = ReferralProgramShapeSchema.extend({
    id: z.literal(1),
    updatedAt: z.date(),
    updatedBy: z.uuid().nullable()
});
export type ReferralProgram = z.infer<typeof ReferralProgramSchema>;

/** A `referral_code` row: one stable code per referrer. */
export const ReferralCodeSchema = z.strictObject({
    id: z.uuid(),
    userId: z.uuid(),
    code: ReferralCodeValueSchema,
    createdAt: z.date()
});
export type ReferralCode = z.infer<typeof ReferralCodeSchema>;

/** A `referral` row: one per referee. */
export const ReferralSchema = z.strictObject({
    id: z.uuid(),
    referrerUserId: z.uuid(),
    refereeUserId: z.uuid(),
    code: ReferralCodeValueSchema,
    status: ReferralStatusSchema,
    firstChargePaymentId: z.uuid().nullable(),
    /** First installment of a MANUAL agreement payer; never set together with the payment. */
    firstChargeManualPaymentId: z.uuid().nullable().default(null),
    firstChargeAt: z.date().nullable(),
    qualifiedAt: z.date().nullable(),
    rewardedAt: z.date().nullable(),
    voidedAt: z.date().nullable(),
    voidedReason: ReferralVoidReasonSchema.nullable(),
    voidedBy: z.uuid().nullable(),
    createdAt: z.date(),
    updatedAt: z.date()
});
export type Referral = z.infer<typeof ReferralSchema>;

/** A `referral_reward` row: at most one per referral. */
export const ReferralRewardSchema = z.strictObject({
    id: z.uuid(),
    referralId: z.uuid(),
    referrerUserId: z.uuid(),
    kind: ReferralRewardKindSchema,
    status: ReferralRewardStatusSchema,
    months: z.number().int().positive(),
    courtesyGrantId: z.uuid().nullable(),
    trialId: z.uuid().nullable(),
    lastAttemptAt: z.date().nullable(),
    lastRefusalReason: z.string().nullable(),
    appliedAt: z.date().nullable(),
    voidedAt: z.date().nullable(),
    voidedBy: z.uuid().nullable(),
    createdAt: z.date(),
    updatedAt: z.date()
});
export type ReferralReward = z.infer<typeof ReferralRewardSchema>;
