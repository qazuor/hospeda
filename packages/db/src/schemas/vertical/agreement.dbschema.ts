import { sql } from 'drizzle-orm';
import {
    check,
    foreignKey,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { planVersions } from './plan-catalog.dbschema.ts';
import { quotedList } from './quoted-list.ts';
import { verticals } from './vertical.dbschema.ts';

/** Closed agreement lifecycle vocabulary. */
export const AGREEMENT_STATUSES = ['OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN'] as const;
/** Reasons persisted together with the agreement's terminal timestamp. */
export const AGREEMENT_END_REASONS = [
    'CUSTOMER_CANCELLED',
    'STAFF_CANCELLED',
    'ARREARS',
    'CHARGEBACK',
    'REVOKED',
    'PROVIDER_CANCELLED',
    'FIRST_CHARGE_DECLINED',
    'WITHDRAWN',
    'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT',
    'OFFER_EXPIRED'
] as const;
/** Agreement termination reason. */
export type AgreementEndReason = (typeof AGREEMENT_END_REASONS)[number];
/** Closed version lifecycle vocabulary. */
export const AGREEMENT_VERSION_STATUSES = [
    'OFFERED',
    'APPLYING',
    'ACTIVE',
    'SUPERSEDED',
    'WITHDRAWN',
    'FAILED',
    'ENDED'
] as const;
/** Supported version changes; composition changes create a new agreement. */
export const AGREEMENT_VERSION_CHANGE_KINDS = ['INITIAL', 'DECREASE'] as const;

/** A customer's commercial agreement, independent of its immutable terms. */
export const agreements = pgTable(
    'agreement',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        customerUserId: uuid('customer_user_id')
            .notNull()
            .references(() => users.id),
        tradeName: varchar('trade_name', { length: 120 }).notNull(),
        status: varchar('status', { length: 16 }).notNull(),
        endReason: varchar('end_reason', { length: 64 }),
        endedAt: timestamp('ended_at', { withTimezone: true }),
        internalNotes: text('internal_notes'),
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        statusCheck: check(
            'ck_agreement_status',
            sql`${t.status} IN (${quotedList(AGREEMENT_STATUSES)})`
        ),
        endReasonCheck: check(
            'ck_agreement_end_reason',
            sql`${t.endReason} IN (${quotedList(AGREEMENT_END_REASONS)})`
        ),
        endPair: check(
            'ck_agreement_end_pair',
            sql`(${t.status} IN ('ENDED','WITHDRAWN')) = (${t.endedAt} IS NOT NULL) AND (${t.endedAt} IS NULL) = (${t.endReason} IS NULL)`
        ),
        oneOffered: uniqueIndex('uq_agreement_one_offered_per_customer')
            .on(t.customerUserId)
            .where(sql`${t.status} = 'OFFERED'`),
        oneActive: uniqueIndex('uq_agreement_one_active_per_customer')
            .on(t.customerUserId)
            .where(sql`${t.status} = 'ACTIVE'`)
    })
);

/** Immutable terms; extras permit only lifecycle and timestamp updates. */
export const agreementVersions = pgTable(
    'agreement_version',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        agreementId: uuid('agreement_id')
            .notNull()
            .references(() => agreements.id),
        versionNumber: integer('version_number').notNull(),
        paymentMethod: varchar('payment_method', { length: 16 }).notNull(),
        amountMinor: integer('amount_minor').notNull(),
        currency: varchar('currency', { length: 3 }).notNull().default('ARS'),
        cycle: varchar('cycle', { length: 16 }).notNull(),
        graceDays: integer('grace_days'),
        changeKind: varchar('change_kind', { length: 16 }).notNull(),
        status: varchar('status', { length: 16 }).notNull(),
        activatedAt: timestamp('activated_at', { withTimezone: true }),
        closedAt: timestamp('closed_at', { withTimezone: true }),
        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        numberUnique: uniqueIndex('uq_agreement_version_number').on(t.agreementId, t.versionNumber),
        paymentMethodCheck: check(
            'ck_agreement_version_payment_method',
            sql`${t.paymentMethod} IN ('CARD','MANUAL')`
        ),
        statusCheck: check(
            'ck_agreement_version_status',
            sql`${t.status} IN (${quotedList(AGREEMENT_VERSION_STATUSES)})`
        ),
        changeKindCheck: check(
            'ck_agreement_version_change_kind',
            sql`${t.changeKind} IN (${quotedList(AGREEMENT_VERSION_CHANGE_KINDS)})`
        ),
        kindStatus: check(
            'ck_agreement_version_kind_status',
            sql`NOT (${t.changeKind} = 'INITIAL' AND ${t.status} = 'APPLYING') AND NOT (${t.changeKind} = 'DECREASE' AND ${t.status} = 'OFFERED')`
        ),
        closedAtCheck: check(
            'ck_agreement_version_closed_at',
            sql`(${t.status} IN ('SUPERSEDED','WITHDRAWN','FAILED','ENDED')) = (${t.closedAt} IS NOT NULL)`
        ),
        activatedAtCheck: check(
            'ck_agreement_version_activated_at',
            sql`(${t.status} IN ('ACTIVE','SUPERSEDED','ENDED')) = (${t.activatedAt} IS NOT NULL)`
        ),
        amountCheck: check(
            'ck_agreement_version_amount',
            sql`${t.amountMinor} > 0 AND (${t.paymentMethod} <> 'CARD' OR ${t.amountMinor} BETWEEN 1500 AND 200000000)`
        ),
        currencyCheck: check('ck_agreement_version_currency', sql`${t.currency} = 'ARS'`),
        cycleCheck: check('ck_agreement_version_cycle', sql`${t.cycle} IN ('monthly','annual')`),
        graceDaysCheck: check('ck_agreement_version_grace_days', sql`${t.graceDays} >= 0`),
        graceMethod: check(
            'ck_agreement_version_grace_method',
            sql`(${t.paymentMethod} = 'CARD') = (${t.graceDays} IS NOT NULL)`
        ),
        graceBelowCycle: check(
            'ck_agreement_version_grace_below_cycle',
            sql`(${t.cycle} = 'monthly' AND ${t.graceDays} < 28) OR (${t.cycle} = 'annual' AND ${t.graceDays} < 365)`
        ),
        oneOffered: uniqueIndex('uq_agreement_version_one_offered')
            .on(t.agreementId)
            .where(sql`${t.status} = 'OFFERED'`),
        oneApplying: uniqueIndex('uq_agreement_version_one_applying')
            .on(t.agreementId)
            .where(sql`${t.status} = 'APPLYING'`),
        oneActive: uniqueIndex('uq_agreement_version_one_active')
            .on(t.agreementId)
            .where(sql`${t.status} = 'ACTIVE'`)
    })
);

/** One private plan per vertical in a version. */
export const agreementVersionLines = pgTable(
    'agreement_version_line',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        agreementVersionId: uuid('agreement_version_id')
            .notNull()
            .references(() => agreementVersions.id),
        vertical: varchar('vertical', { length: 32 })
            .notNull()
            .references(() => verticals.id),
        planVersionId: uuid('plan_version_id').notNull(),
        planVisibility: varchar('plan_visibility', { length: 16 }).notNull().default('PRIVATE')
    },
    (t) => ({
        verticalUnique: uniqueIndex('uq_agreement_version_line_vertical').on(
            t.agreementVersionId,
            t.vertical
        ),
        privateCheck: check('ck_agreement_line_private', sql`${t.planVisibility} = 'PRIVATE'`),
        versionVerticalFk: foreignKey({
            name: 'fk_agreement_line_version_vertical',
            columns: [t.planVersionId, t.vertical],
            foreignColumns: [planVersions.id, planVersions.vertical]
        }),
        versionVisibilityFk: foreignKey({
            name: 'fk_agreement_line_version_visibility',
            columns: [t.planVersionId, t.planVisibility],
            foreignColumns: [planVersions.id, planVersions.visibility]
        })
    })
);

/** Ordered free-text benefits, fulfilled outside the system. */
export const agreementVersionItems = pgTable(
    'agreement_version_item',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        agreementVersionId: uuid('agreement_version_id')
            .notNull()
            .references(() => agreementVersions.id),
        position: integer('position').notNull(),
        text: varchar('text', { length: 300 }).notNull()
    },
    (t) => ({
        positionUnique: uniqueIndex('uq_agreement_version_item_position').on(
            t.agreementVersionId,
            t.position
        )
    })
);
