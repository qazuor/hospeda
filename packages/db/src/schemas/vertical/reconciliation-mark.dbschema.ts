import { sql } from 'drizzle-orm';
import {
    check,
    index,
    integer,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { addonInstances } from './addon-product.dbschema.ts';
import { billingDeadlineVersions } from './billing-deadline-version.dbschema.ts';
import { quotedList } from './quoted-list.ts';
import {
    ADDON_INSTANCE_MARK_REASONS,
    CHARGEBACK_OUTCOMES,
    RECONCILIATION_MARK_REASONS
} from './reconciliation-mark-reasons.ts';
import { subscriptions } from './subscription.dbschema.ts';

/** A separate reconciliation mark with a closed MOT:1–MOT:24 reason (B3.md AC:B3:13–16). */
export const reconciliationMarks = pgTable(
    'reconciliation_mark',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** suscripción */
        subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
        /** instancia de addon UNA_VEZ: MOT:23, MOT:5, MOT:20 (HOS-2179) o MOT:17 (HOS-2391) */
        addonInstanceId: uuid('addon_instance_id').references(() => addonInstances.id),
        /** motivo */
        reason: varchar('reason', { length: 64 }).notNull(),
        /** puesta_en */
        placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
        /** levantada_en */
        liftedAt: timestamp('lifted_at', { withTimezone: true }),
        /** quién la levantó */
        liftedBy: uuid('lifted_by').references(() => users.id),
        /** versión optimista de la marca (cap. 03 §10.3) */
        version: integer('version').notNull().default(1),
        /** Version of billing deadlines captured when opened; null marks pre-HOS-1607 rows and reads the current version. */
        deadlinesVersion: integer('deadlines_version').references(
            () => billingDeadlineVersions.version
        ),
        /** Instant this open mark escalated; null means it has not escalated. */
        escalatedAt: timestamp('escalated_at', { withTimezone: true }),
        /** How a lifted `CONTRACARGO` mark ended (HOS-2780 D-6); null for every other reason and while open. */
        chargebackOutcome: varchar('chargeback_outcome', { length: 16 })
    },
    (t) => ({
        reasonCheck: check(
            'ck_reconciliation_mark_reason',
            sql`${t.reason} IN (${quotedList(RECONCILIATION_MARK_REASONS)})`
        ),
        oneReference: check(
            'ck_reconciliation_mark_one_reference',
            sql`(${t.subscriptionId} IS NOT NULL) <> (${t.addonInstanceId} IS NOT NULL)`
        ),
        /**
         * MOT:23 always hangs from an addon instance, and an addon instance carries only the
         * reasons a one-time purchase can raise: MOT:23, plus MOT:5 (DIVERGENCIA_DE_MONTO, AC-8)
         * and MOT:20 (COBRO_DUPLICADO, AC-11) since HOS-2179 (owner: "relax the CHECK"), and
         * MOT:17 (CONTRACARGO) since HOS-2391: a chargeback on the payment that activated it.
         */
        instanceReasons: check(
            'ck_reconciliation_mark_instance_reasons',
            sql`(${t.reason} <> 'ORDEN_PAGADA_SIN_INSTANCIA' OR ${t.addonInstanceId} IS NOT NULL) AND (${t.addonInstanceId} IS NULL OR ${t.reason} IN (${quotedList(ADDON_INSTANCE_MARK_REASONS)}))`
        ),
        liftedPair: check(
            'ck_reconciliation_mark_lifted_pair',
            sql`(${t.liftedAt} IS NULL) = (${t.liftedBy} IS NULL)`
        ),
        versionPositive: check('ck_reconciliation_mark_version_positive', sql`${t.version} >= 1`),
        /** The outcome is one of the closed values (HOS-2780 D-6). */
        chargebackOutcomeValue: check(
            'ck_reconciliation_mark_chargeback_outcome_value',
            sql`${t.chargebackOutcome} IS NULL OR ${t.chargebackOutcome} IN (${quotedList(CHARGEBACK_OUTCOMES)})`
        ),
        /**
         * Only a `CONTRACARGO` mark carries an outcome, and a lifted one always does (HOS-2780 D-6).
         * Every lift path checks this before writing, so the CHECK is a backstop, never the gate.
         */
        chargebackOutcomeReason: check(
            'ck_reconciliation_mark_chargeback_outcome_reason',
            sql`(${t.chargebackOutcome} IS NULL OR ${t.reason} = 'CONTRACARGO') AND (${t.reason} <> 'CONTRACARGO' OR ${t.liftedAt} IS NULL OR ${t.chargebackOutcome} IS NOT NULL)`
        ),
        openSubscriptionReason: uniqueIndex('uq_reconciliation_mark_open_subscription_reason')
            .on(t.subscriptionId, t.reason)
            .where(sql`${t.liftedAt} IS NULL`),
        openAddonInstanceReason: uniqueIndex('uq_reconciliation_mark_open_addon_instance_reason')
            .on(t.addonInstanceId, t.reason)
            .where(sql`${t.liftedAt} IS NULL`),
        openUnescalated: index('ix_reconciliation_mark_open_unescalated')
            .on(t.placedAt)
            .where(sql`${t.liftedAt} IS NULL AND ${t.escalatedAt} IS NULL`)
    })
);

/** Insert shape of a reconciliation mark (B3.md AC:B3:13–16). */
export type InsertReconciliationMark = typeof reconciliationMarks.$inferInsert;
/** Selected reconciliation mark (B3.md AC:B3:13–16). */
export type SelectReconciliationMark = typeof reconciliationMarks.$inferSelect;
