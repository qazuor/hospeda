import { sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
    check,
    foreignKey,
    index,
    integer,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { agreementVersions } from './agreement.dbschema.ts';
import { billingDeadlineVersions } from './billing-deadline-version.dbschema.ts';
import { billingOptions } from './billing-option.dbschema.ts';
import { planVersions } from './plan-catalog.dbschema.ts';
import { quotedList } from './quoted-list.ts';
import { verticals } from './vertical.dbschema.ts';

export const SUBSCRIPTION_PAYMENT_METHODS = ['CARD', 'MANUAL', 'AGREEMENT'] as const;
export const SUBSCRIPTION_STATUSES = [
    'PENDING_AUTHORIZATION',
    'ABANDONED',
    'ACTIVE',
    'GRACE_PERIOD',
    'PAUSED',
    'SUSPENDED',
    'CANCEL_SCHEDULED',
    'CANCELLED',
    'CHARGE_DECLINED'
] as const;
export const SUBSCRIPTION_CLASSES = ['PRINCIPAL', 'COMPLEMENTO', 'LAPIDA', 'ACUERDO'] as const;
export const SUBSCRIPTION_CANCELLATION_REASONS = [
    'TOO_EXPENSIVE',
    'NOT_ENOUGH_RESULTS',
    'MISSING_FEATURES',
    'SEASONAL_PAUSE',
    'CLOSING_BUSINESS',
    'SWITCHING_PLATFORM',
    'TECHNICAL_PROBLEMS',
    'OTHER'
] as const;
export const LIVE_SUBSCRIPTION_STATUSES = [
    'PENDING_AUTHORIZATION',
    'ACTIVE',
    'GRACE_PERIOD',
    'PAUSED',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
] as const;

/**
 * A vertical subscription, created in this cut (AC:B3:29; Coord-21).
 * Live principal commitments are unique per user and vertical for each origin/successor
 * slot; a row cannot point both ways, and a tombstone is cancelled (AC:B3:7; ESQ:4).
 * Principals anchor a plan version and billing option, while COMPLEMENTO and LAPIDA
 * are exempt; non-tombstones require a user, vertical and payment method (DJ; Coord-23 D3).
 * FKs link the user, vertical, predecessor/successor, and matching option/version/vertical.
 * La ventana de autorización guarda su versión de plazos y su vencimiento juntos (PLAZO:10).
 * El reloj del grace guarda el rechazo leído y su vencimiento juntos (S4); S5/S6 lo apagan al salir del grace (B7.2).
 * El aviso de renovación guarda su versión de plazos y la fecha del cobro para la que la guardó, juntos (PLAZO:13).
 */
export const subscriptions = pgTable(
    'subscription',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** user */
        userId: uuid('user_id').references(() => users.id),
        /** vertical */
        vertical: varchar('vertical', { length: 32 }).references(() => verticals.id),
        /** versión anclada */
        planVersionId: uuid('plan_version_id'),
        /** billing option */
        billingOptionId: uuid('billing_option_id'),
        /** Aggregate payer for an agreement child. */
        payerSubscriptionId: uuid('payer_subscription_id').references(
            (): AnyPgColumn => subscriptions.id
        ),
        /** Immutable commercial terms referenced by an agreement payer. */
        agreementVersionId: uuid('agreement_version_id').references(() => agreementVersions.id),
        /** método */
        paymentMethod: varchar('payment_method', { length: 16 }),
        /** estado */
        status: varchar('status', { length: 32 }).notNull(),
        /** The closed-list reason the owner or an admin gave when cancelling; written only by S11/S23/S24 in the same UPDATE that changes the status; never free text. */
        cancellationReason: varchar('cancellation_reason', { length: 32 }),
        /** clase */
        class: varchar('class', { length: 16 }).notNull(),
        /** fecha del próximo cobro */
        nextChargeAt: timestamp('next_charge_at', { withTimezone: true }),
        /** fecha de fin de servicio */
        serviceEndsAt: timestamp('service_ends_at', { withTimezone: true }),
        /** fecha de primer cobro con la que nació */
        firstChargeAt: timestamp('first_charge_at', { withTimezone: true }),
        /**
         * The email the payer DECLARED for this row's authorization attempt; sent to the provider
         * as `payer_email`, read by the creations sweep to find the loose preapproval, and read by
         * S1 to compare retry email; S1 rewrites it when retrying after a rejected creation (HOS-1732).
         * It is NEVER a confirmed email (the provider returns `payer_email` empty on a read), and
         * no code may read it as the payer's identity.
         */
        declaredPayerEmail: varchar('declared_payer_email', { length: 255 }),
        /** versión de plazos de la ventana (PLAZO:10) */
        authorizationWindowDeadlineVersion: integer(
            'authorization_window_deadline_version'
        ).references(() => billingDeadlineVersions.version),
        /** vence la ventana de autorización */
        authorizationWindowEndsAt: timestamp('authorization_window_ends_at', {
            withTimezone: true
        }),
        /** Instante en que S4 leyó el rechazo que abrió el grace. */
        graceStartedAt: timestamp('grace_started_at', { withTimezone: true }),
        /** Vencimiento calculado del grace; S5/S7 lo vacían al salir; S6 lo conserva como ancla del período impago. */
        graceEndsAt: timestamp('grace_ends_at', { withTimezone: true }),
        /** versión de plazos del aviso de renovación de este ciclo (PLAZO:13) */
        renewalNoticeDeadlineVersion: integer('renewal_notice_deadline_version').references(
            () => billingDeadlineVersions.version
        ),
        /** la fecha del próximo cobro para la que se guardó esa versión */
        renewalNoticeChargeAt: timestamp('renewal_notice_charge_at', { withTimezone: true }),
        /** sucede_a */
        succeedsId: uuid('succeeds_id').references((): AnyPgColumn => subscriptions.id),
        /** sucedida_por */
        succeededById: uuid('succeeded_by_id').references((): AnyPgColumn => subscriptions.id),
        /**
         * The instant S18 closed the succession, written by `linkClosedPredecessor` in the same
         * UPDATE as `succeeded_by_id` and, like it, never cleared (HOS-2780 D-14). Rows closed
         * before migration 0265 carry their `updated_at` at migration time: an approximate date.
         */
        succeededAt: timestamp('succeeded_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
        lastSweptAt: timestamp('last_swept_at', { withTimezone: true })
    },
    (t) => ({
        paymentMethodCheck: check(
            'ck_subscription_payment_method',
            sql`${t.paymentMethod} IN (${quotedList(SUBSCRIPTION_PAYMENT_METHODS)})`
        ),
        statusCheck: check(
            'ck_subscription_status',
            sql`${t.status} IN (${quotedList(SUBSCRIPTION_STATUSES)})`
        ),
        classCheck: check(
            'ck_subscription_class',
            sql`${t.class} IN (${quotedList(SUBSCRIPTION_CLASSES)})`
        ),
        cancellationReasonCheck: check(
            'ck_subscription_cancellation_reason',
            sql`${t.cancellationReason} IS NULL OR ${t.cancellationReason} IN (${quotedList(SUBSCRIPTION_CANCELLATION_REASONS)})`
        ),
        successionExclusive: check(
            'ck_subscription_succession_exclusive',
            sql`NOT (${t.succeedsId} IS NOT NULL AND ${t.succeededById} IS NOT NULL)`
        ),
        succeededPair: check(
            'ck_subscription_succeeded_pair',
            sql`(${t.succeededById} IS NULL) = (${t.succeededAt} IS NULL)`
        ),
        tombstoneCancelled: check(
            'ck_subscription_tombstone_cancelled',
            sql`${t.class} <> 'LAPIDA' OR ${t.status} = 'CANCELLED'`
        ),
        identityNotNull: check(
            'ck_subscription_identity_not_null',
            sql`${t.class} = 'LAPIDA' OR (${t.userId} IS NOT NULL AND ${t.paymentMethod} IS NOT NULL AND (${t.vertical} IS NOT NULL OR ${t.class} = 'ACUERDO'))`
        ),
        principalAnchor: check(
            'ck_subscription_principal_anchor',
            sql`${t.class} <> 'PRINCIPAL' OR (${t.planVersionId} IS NOT NULL AND (${t.billingOptionId} IS NOT NULL OR ${t.paymentMethod} = 'AGREEMENT'))`
        ),
        agreementChild: check(
            'ck_subscription_agreement_child',
            sql`(${t.paymentMethod} = 'AGREEMENT') = (${t.payerSubscriptionId} IS NOT NULL) AND (${t.paymentMethod} <> 'AGREEMENT' OR (${t.class} = 'PRINCIPAL' AND ${t.billingOptionId} IS NULL AND ${t.succeedsId} IS NULL AND ${t.succeededById} IS NULL AND ${t.authorizationWindowEndsAt} IS NULL))`
        ),
        payerShape: check(
            'ck_subscription_payer_shape',
            sql`${t.class} <> 'ACUERDO' OR (${t.vertical} IS NULL AND ${t.planVersionId} IS NULL AND ${t.billingOptionId} IS NULL AND ${t.paymentMethod} IN ('CARD','MANUAL') AND ${t.payerSubscriptionId} IS NULL AND ${t.succeedsId} IS NULL AND ${t.succeededById} IS NULL)`
        ),
        agreementVersionOwner: check(
            'ck_subscription_agreement_version_owner',
            sql`(${t.class} = 'ACUERDO') = (${t.agreementVersionId} IS NOT NULL)`
        ),
        payerIndex: index('idx_subscription_payer').on(t.payerSubscriptionId),
        livePayer: uniqueIndex('uq_subscription_live_payer_per_version')
            .on(t.agreementVersionId)
            .where(
                sql`${t.class} = 'ACUERDO' AND ${t.status} IN (${quotedList(LIVE_SUBSCRIPTION_STATUSES)})`
            ),
        authorizationWindowPair: check(
            'ck_subscription_authorization_window_pair',
            sql`(${t.authorizationWindowDeadlineVersion} IS NULL AND ${t.authorizationWindowEndsAt} IS NULL) OR (${t.authorizationWindowDeadlineVersion} IS NOT NULL AND ${t.authorizationWindowEndsAt} IS NOT NULL)`
        ),
        graceClockPair: check(
            'ck_subscription_grace_clock_pair',
            sql`(${t.graceStartedAt} IS NULL AND ${t.graceEndsAt} IS NULL) OR (${t.graceStartedAt} IS NOT NULL AND ${t.graceEndsAt} IS NOT NULL AND ${t.graceEndsAt} >= ${t.graceStartedAt})`
        ),
        renewalNoticePair: check(
            'ck_subscription_renewal_notice_pair',
            sql`(${t.renewalNoticeDeadlineVersion} IS NULL AND ${t.renewalNoticeChargeAt} IS NULL) OR (${t.renewalNoticeDeadlineVersion} IS NOT NULL AND ${t.renewalNoticeChargeAt} IS NOT NULL)`
        ),
        lastSweptAtIndex: index('idx_subscription_last_swept_at').on(
            t.lastSweptAt.asc().nullsFirst(),
            t.id.asc()
        ),
        optionVersionFk: foreignKey({
            name: 'fk_subscription_billing_option_version',
            columns: [t.billingOptionId, t.planVersionId],
            foreignColumns: [billingOptions.id, billingOptions.planVersionId]
        }),
        versionVerticalFk: foreignKey({
            name: 'fk_subscription_version_vertical',
            columns: [t.planVersionId, t.vertical],
            foreignColumns: [planVersions.id, planVersions.vertical]
        }),
        commitmentOrigin: uniqueIndex('uq_subscription_commitment_origin')
            .on(t.userId, t.vertical)
            .where(
                sql`${t.class} = 'PRINCIPAL' AND ${t.succeedsId} IS NULL AND ${t.status} IN (${quotedList(LIVE_SUBSCRIPTION_STATUSES)})`
            ),
        commitmentSuccessor: uniqueIndex('uq_subscription_commitment_successor')
            .on(t.userId, t.vertical)
            .where(
                sql`${t.class} = 'PRINCIPAL' AND ${t.succeedsId} IS NOT NULL AND ${t.status} IN (${quotedList(LIVE_SUBSCRIPTION_STATUSES)})`
            )
    })
);

/** Insert shape for a subscription. */
export type InsertSubscription = typeof subscriptions.$inferInsert;
/** Select shape for a subscription. */
export type SelectSubscription = typeof subscriptions.$inferSelect;
