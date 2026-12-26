import {
    REFERRAL_CODE_MAX_LENGTH,
    REFERRAL_REWARD_KIND_VALUES,
    REFERRAL_REWARD_STATUS_VALUES,
    REFERRAL_STATUS_VALUES,
    REFERRAL_VOID_REASON_VALUES
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import {
    boolean,
    check,
    foreignKey,
    index,
    integer,
    pgTable,
    smallint,
    text,
    timestamp,
    unique,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { trials } from '../trial/trial.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { courtesyGrants } from './courtesy-grant.dbschema.ts';
import { manualPayments } from './manual-payment.dbschema.ts';
import { payments } from './payment.dbschema.ts';
import { promoCodes, promoRedemptions } from './promo.dbschema.ts';
import { quotedList } from './quoted-list.ts';

/**
 * Customer referral program configuration (HOS-3054 spec §8, owner decision D4).
 *
 * Exactly one row (`id = 1`, CHECK). Every value is NOT NULL with NO column
 * default: the values are seed data (baseline + data-migration), never code
 * (G7). A hold of 0 days is allowed so the staging smoke can shorten it.
 */
export const referralPrograms = pgTable(
    'referral_program',
    {
        id: smallint('id').primaryKey(),
        /** Months granted per qualified referral. */
        rewardMonths: integer('reward_months').notNull(),
        /** Days after the first charge before a clean referral qualifies. */
        holdDays: integer('hold_days').notNull(),
        /** Rewarded months per referrer per rolling year. */
        annualCapMonths: integer('annual_cap_months').notNull(),
        /** Lifetime of the `hospeda_ref` attribution cookie. */
        cookieDays: integer('cookie_days').notNull(),
        /** Program switch. */
        enabled: boolean('enabled').notNull(),
        /**
         * HOS-3104: the system promo code (`system_purpose = 'REFERRAL_REFEREE'`) a
         * referee gets on the first payment of a monthly plan. NULL = no referee
         * discount. Changing the discount means creating another code and pointing
         * here, never editing a code in force.
         */
        refereePromoCodeId: uuid('referee_promo_code_id').references(() => promoCodes.id),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
        /** Admin who last edited the values; NULL for the seeded row. */
        updatedBy: uuid('updated_by').references(() => users.id)
    },
    (t) => ({
        singleRow: check('ck_referral_program_single_row', sql`${t.id} = 1`),
        rewardMonthsCheck: check('ck_referral_program_reward_months', sql`${t.rewardMonths} > 0`),
        holdDaysCheck: check('ck_referral_program_hold_days', sql`${t.holdDays} >= 0`),
        annualCapCheck: check(
            'ck_referral_program_annual_cap_months',
            sql`${t.annualCapMonths} > 0`
        ),
        cookieDaysCheck: check('ck_referral_program_cookie_days', sql`${t.cookieDays} > 0`)
    })
);

/**
 * A referrer's personal, opaque code (spec §7.2). One code per user, unique
 * across users. Generated lazily by HOS-3056; never derived from `users.slug`.
 */
export const referralCodes = pgTable(
    'referral_code',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id),
        code: varchar('code', { length: REFERRAL_CODE_MAX_LENGTH }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        userUnique: unique('uq_referral_code_user_id').on(t.userId),
        codeUnique: unique('uq_referral_code_code').on(t.code)
    })
);

/**
 * One referee brought by one referrer (spec §7.1, §8). A referee has at most
 * one referral (unique `referee_user_id`) and can never refer themselves
 * (CHECK). `VOIDED` and `voided_at` go together, and so do `voided_at` and
 * `voided_reason`; `voided_by` is NULL when the system voided it.
 */
export const referrals = pgTable(
    'referral',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        referrerUserId: uuid('referrer_user_id')
            .notNull()
            .references(() => users.id),
        refereeUserId: uuid('referee_user_id')
            .notNull()
            .references(() => users.id),
        /** The code the referee arrived with, kept even if the referrer's code changes. */
        code: varchar('code', { length: REFERRAL_CODE_MAX_LENGTH }).notNull(),
        status: varchar('status', { length: 16 }).notNull(),
        /** The referee's first credited charge (HOS-3057). */
        firstChargePaymentId: uuid('first_charge_payment_id').references(() => payments.id),
        /** First registered installment of a MANUAL agreement payer. */
        firstChargeManualPaymentId: uuid('first_charge_manual_payment_id').references(
            () => manualPayments.id
        ),
        firstChargeAt: timestamp('first_charge_at', { withTimezone: true }),
        qualifiedAt: timestamp('qualified_at', { withTimezone: true }),
        rewardedAt: timestamp('rewarded_at', { withTimezone: true }),
        voidedAt: timestamp('voided_at', { withTimezone: true }),
        voidedReason: varchar('voided_reason', { length: 24 }),
        voidedBy: uuid('voided_by').references(() => users.id),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        refereeUnique: unique('uq_referral_referee_user_id').on(t.refereeUserId),
        firstChargeOneSource: check(
            'ck_referral_first_charge_one_source',
            sql`${t.firstChargePaymentId} IS NULL OR ${t.firstChargeManualPaymentId} IS NULL`
        ),
        firstChargeManualPaymentUnique: uniqueIndex('idx_referral_first_charge_manual_payment_id')
            .on(t.firstChargeManualPaymentId)
            .where(sql`${t.firstChargeManualPaymentId} IS NOT NULL`),
        /** Target of `fk_referral_reward_referral_referrer` (reward referrer = referral referrer). */
        idReferrerUnique: unique('uq_referral_id_referrer_user_id').on(t.id, t.referrerUserId),
        /** A payment is the first charge of at most one referee; the void path reads by it. */
        firstChargePaymentUnique: uniqueIndex('idx_referral_first_charge_payment_id')
            .on(t.firstChargePaymentId)
            .where(sql`${t.firstChargePaymentId} IS NOT NULL`),
        referrerIdx: index('idx_referral_referrer_user_id').on(t.referrerUserId),
        statusIdx: index('idx_referral_status').on(t.status),
        notSelf: check('ck_referral_not_self', sql`${t.referrerUserId} <> ${t.refereeUserId}`),
        statusCheck: check(
            'ck_referral_status',
            sql`${t.status} IN (${quotedList(REFERRAL_STATUS_VALUES)})`
        ),
        voidedReasonCheck: check(
            'ck_referral_voided_reason',
            sql`${t.voidedReason} IS NULL OR ${t.voidedReason} IN (${quotedList(REFERRAL_VOID_REASON_VALUES)})`
        ),
        voidedTogether: check(
            'ck_referral_voided_together',
            sql`(${t.status} = 'VOIDED') = (${t.voidedAt} IS NOT NULL) AND (${t.voidedAt} IS NULL) = (${t.voidedReason} IS NULL)`
        )
    })
);

/**
 * The referrer's reward for one referral (spec §7.4): at most one per referral
 * (unique `referral_id`), and its `referrer_user_id` is the referral's
 * (composite FK). `OVER_CAP` records a referral past the annual cap and
 * grants nothing; `PENDING_APPLICATION` is a banked month the sweep retries.
 * `VOIDED` and `voided_at` go together.
 */
export const referralRewards = pgTable(
    'referral_reward',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The referral; FK through `fk_referral_reward_referral_referrer`. */
        referralId: uuid('referral_id').notNull(),
        referrerUserId: uuid('referrer_user_id')
            .notNull()
            .references(() => users.id),
        kind: varchar('kind', { length: 24 }).notNull(),
        status: varchar('status', { length: 24 }).notNull(),
        months: integer('months').notNull(),
        /** The courtesy grant that applied a `COURTESY_MONTH`. */
        courtesyGrantId: uuid('courtesy_grant_id').references(() => courtesyGrants.id),
        /** The trial extended by a `TRIAL_EXTENSION`. */
        trialId: uuid('trial_id').references(() => trials.id),
        lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
        /** Refusal reason of the last failed application (e.g. a courtesy refusal). */
        lastRefusalReason: text('last_refusal_reason'),
        appliedAt: timestamp('applied_at', { withTimezone: true }),
        voidedAt: timestamp('voided_at', { withTimezone: true }),
        voidedBy: uuid('voided_by').references(() => users.id),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        referralUnique: unique('uq_referral_reward_referral_id').on(t.referralId),
        /** The reward's referrer is the referral's referrer, enforced by the DB. */
        referralReferrerFk: foreignKey({
            name: 'fk_referral_reward_referral_referrer',
            columns: [t.referralId, t.referrerUserId],
            foreignColumns: [referrals.id, referrals.referrerUserId]
        }),
        referrerCreatedIdx: index('idx_referral_reward_referrer_created').on(
            t.referrerUserId,
            t.createdAt
        ),
        statusIdx: index('idx_referral_reward_status').on(t.status),
        kindCheck: check(
            'ck_referral_reward_kind',
            sql`${t.kind} IN (${quotedList(REFERRAL_REWARD_KIND_VALUES)})`
        ),
        statusCheck: check(
            'ck_referral_reward_status',
            sql`${t.status} IN (${quotedList(REFERRAL_REWARD_STATUS_VALUES)})`
        ),
        monthsCheck: check('ck_referral_reward_months', sql`${t.months} > 0`),
        voidedTogether: check(
            'ck_referral_reward_voided_together',
            sql`(${t.status} = 'VOIDED') = (${t.voidedAt} IS NOT NULL)`
        )
    })
);

/**
 * HOS-3104: the referee's discount, once per user and ever (unique `user_id`),
 * tied to the referral that earned it and to the redemption that carries it.
 * A redemption moved from an abandoned attempt to a new one keeps this row.
 */
export const referralRefereeRedemptions = pgTable(
    'referral_referee_redemption',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: uuid('user_id')
            .notNull()
            .references(() => users.id),
        referralId: uuid('referral_id')
            .notNull()
            .references(() => referrals.id),
        promoRedemptionId: uuid('promo_redemption_id')
            .notNull()
            .references(() => promoRedemptions.id),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        userUnique: unique('uq_referral_referee_redemption_user_id').on(t.userId),
        referralUnique: unique('uq_referral_referee_redemption_referral_id').on(t.referralId),
        redemptionUnique: unique('uq_referral_referee_redemption_promo_redemption_id').on(
            t.promoRedemptionId
        )
    })
);

/** Insert shape for the referral program row. */
export type InsertReferralProgram = typeof referralPrograms.$inferInsert;
/** Select shape for the referral program row. */
export type SelectReferralProgram = typeof referralPrograms.$inferSelect;
/** Insert shape for a referral code. */
export type InsertReferralCode = typeof referralCodes.$inferInsert;
/** Select shape for a referral code. */
export type SelectReferralCode = typeof referralCodes.$inferSelect;
/** Insert shape for a referral. */
export type InsertReferral = typeof referrals.$inferInsert;
/** Select shape for a referral. */
export type SelectReferral = typeof referrals.$inferSelect;
/** Insert shape for a referral reward. */
export type InsertReferralReward = typeof referralRewards.$inferInsert;
/** Select shape for a referral reward. */
export type SelectReferralReward = typeof referralRewards.$inferSelect;
/** Insert shape for a referee discount record. */
export type InsertReferralRefereeRedemption = typeof referralRefereeRedemptions.$inferInsert;
/** Select shape for a referee discount record. */
export type SelectReferralRefereeRedemption = typeof referralRefereeRedemptions.$inferSelect;
