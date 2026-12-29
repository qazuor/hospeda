import { z } from 'zod';
import {
    ReferralCodeValueSchema,
    ReferralRewardKindSchema,
    ReferralRewardStatusSchema,
    ReferralStatusSchema
} from './referral.schema.js';

/**
 * The referrer's own view of the referral program, served by
 * `GET /api/v1/protected/referrals/me` (HOS-3058, HOS-3054 spec §7.5).
 *
 * The referee is never identified beyond a masked first name: no email, no
 * surname, no user id.
 */

/** One referral as its referrer sees it. */
export const MyReferralItemSchema = z.strictObject({
    /** The referral id (stable list key; reveals nothing about the referee). */
    id: z.uuid(),
    status: ReferralStatusSchema,
    createdAt: z.iso.datetime(),
    qualifiedAt: z.iso.datetime().nullable(),
    /** `null` while no reward exists for the referral. */
    rewardKind: ReferralRewardKindSchema.nullable(),
    /** `null` while no reward exists for the referral. */
    rewardStatus: ReferralRewardStatusSchema.nullable(),
    /** The referee's first name only, or `null` when the account has none. */
    refereeDisplayName: z.string().min(1).nullable(),
    /**
     * True when the referral changed (signup, first charge, reward applied or
     * banked) after the referrer last opened Mi cuenta > Referidos, measured
     * against the marker as it stood BEFORE this read (HOS-3144).
     */
    isNew: z.boolean()
});
export type MyReferralItem = z.infer<typeof MyReferralItemSchema>;

/** Month totals of the referrer's rewards. */
export const MyReferralsSummarySchema = z.strictObject({
    /** Months already applied (courtesy months and trial extensions). */
    monthsApplied: z.number().int().nonnegative(),
    /** Months earned but waiting to be applied (`PENDING_APPLICATION`). */
    monthsBanked: z.number().int().nonnegative(),
    /** Months still rewardable within the rolling 365-day cap window. */
    capRemainingMonths: z.number().int().nonnegative()
});
export type MyReferralsSummary = z.infer<typeof MyReferralsSummarySchema>;

/** The program values the screen explains itself with (read from `referral_program`). */
export const MyReferralsProgramSchema = z.strictObject({
    rewardMonths: z.number().int().positive(),
    annualCapMonths: z.number().int().positive()
});
export type MyReferralsProgram = z.infer<typeof MyReferralsProgramSchema>;

/** What every answer that shows the referrals list carries. */
const myReferralsHistoryShape = {
    program: MyReferralsProgramSchema,
    /**
     * The server instant this answer was read at (HOS-3144). The referrals
     * island sends it back to `POST /me/seen`, so a change committed after
     * this read is never marked seen without having been shown.
     */
    readAt: z.iso.datetime(),
    referrals: z.array(MyReferralItemSchema),
    summary: MyReferralsSummarySchema
} as const;

/**
 * The answer for a user whose only title is a commercial agreement (HOS-3437,
 * D33): the past referrals and month totals, never a `code` or a `link`.
 */
export const MyReferralsAgreementOnlySchema = z.strictObject({
    eligible: z.literal(false),
    enabled: z.literal(true),
    reason: z.literal('AGREEMENT_ONLY'),
    ...myReferralsHistoryShape
});
export type MyReferralsAgreementOnly = z.infer<typeof MyReferralsAgreementOnlySchema>;

/**
 * Response of `GET /api/v1/protected/referrals/me`. An ineligible user gets
 * `eligible: false` and nothing else but `enabled`: no code is generated for
 * them (AC-19). The one ineligible answer with content is
 * {@link MyReferralsAgreementOnlySchema}, told apart by its `reason`.
 *
 * `enabled` is `referral_program.enabled` (HOS-3101): the visibility surfaces
 * (Mi Cuenta card, post-payment call to action) show nothing when it is
 * `false`. An eligible answer is always `enabled: true`, since a disabled
 * program has no eligible users.
 *
 * A plain union: a discriminated one needs a distinct `eligible` per option.
 */
export const MyReferralsResponseSchema = z.union([
    z.strictObject({ eligible: z.literal(false), enabled: z.boolean() }),
    MyReferralsAgreementOnlySchema,
    z.strictObject({
        eligible: z.literal(true),
        enabled: z.literal(true),
        code: ReferralCodeValueSchema,
        link: z.url(),
        ...myReferralsHistoryShape
    })
]);
export type MyReferralsResponse = z.infer<typeof MyReferralsResponseSchema>;

/**
 * Body of `POST /api/v1/protected/referrals/me/seen` (HOS-3144): the `readAt`
 * of the `GET /me` answer the page rendered. The server stores the later of
 * the current marker and this value, never past its own clock.
 */
export const MyReferralsSeenBodySchema = z.strictObject({
    readAt: z.iso.datetime()
});
export type MyReferralsSeenBody = z.infer<typeof MyReferralsSeenBodySchema>;

/**
 * Response of `POST /api/v1/protected/referrals/me/seen` (HOS-3144): the instant
 * the referrer's «referrals last seen» marker holds after the call.
 */
export const MyReferralsSeenResponseSchema = z.strictObject({
    seenAt: z.iso.datetime()
});
export type MyReferralsSeenResponse = z.infer<typeof MyReferralsSeenResponseSchema>;
