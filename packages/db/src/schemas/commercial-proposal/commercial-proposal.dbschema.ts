import {
    type CommercialProposalContent,
    type CommercialProposalCycle,
    type CommercialProposalLocale,
    type CommercialProposalOutcome,
    type CommercialProposalPaymentMethod,
    type CommercialProposalVersionStatus,
    PROPOSAL_MAX_VALIDITY_DAYS,
    PROPOSAL_MIN_VALIDITY_DAYS,
    PROPOSAL_PDF_MAX_BYTES
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import {
    type AnyPgColumn,
    bigint,
    char,
    check,
    customType,
    date,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    unique,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { agreements } from '../vertical/agreement.dbschema.ts';

/** PostgreSQL `bytea`, read and written as a Node `Buffer`. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
    dataType() {
        return 'bytea';
    }
});

/**
 * Commercial proposals (HOS-3250, spec section 10.1). One row per proposal; what
 * it quotes lives in its versions.
 *
 * `last_activity_at` and every issue instant come from the caller's injected
 * clock. The column default of no business date is `now()`.
 */
export const commercialProposals = pgTable(
    'commercial_proposal',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        /** Shown as `P-0042`. Gaps are acceptable. */
        number: integer('number').notNull().generatedAlwaysAsIdentity(),

        /** Hospeda account the proposal was linked to, if any. */
        linkedUserId: uuid('linked_user_id').references(() => users.id, { onDelete: 'set null' }),

        /** The customer's answer as staff recorded it. */
        outcome: varchar('outcome', { length: 16 }).$type<CommercialProposalOutcome>(),

        /** Version the answer refers to. */
        outcomeVersionId: uuid('outcome_version_id').references(
            (): AnyPgColumn => commercialProposalVersions.id
        ),

        outcomeNote: varchar('outcome_note', { length: 500 }),
        outcomeAt: timestamp('outcome_at', { withTimezone: true }),
        outcomeBy: uuid('outcome_by').references(() => users.id, { onDelete: 'restrict' }),

        /** Drives retention; set with the injected clock. */
        lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull(),

        /** The agreement this proposal was converted into (phase 5). */
        agreementId: uuid('agreement_id')
            .unique()
            .references(() => agreements.id, { onDelete: 'restrict' }),
        /** When and by whom it was converted; all three conversion fields or none. */
        convertedAt: timestamp('converted_at', { withTimezone: true }),
        convertedBy: uuid('converted_by').references(() => users.id, { onDelete: 'restrict' }),

        /** Set only by the retention job. */
        erasedAt: timestamp('erased_at', { withTimezone: true }),

        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        numberUnique: unique('commercial_proposal_number_unique').on(table.number),

        /** Retention job: proposals not erased, oldest activity first. */
        lastActivityIdx: index('commercial_proposal_last_activity_idx')
            .on(table.lastActivityAt)
            .where(sql`${table.erasedAt} IS NULL`),

        outcomeValues: check(
            'ck_commercial_proposal_outcome',
            sql`${table.outcome} IS NULL OR ${table.outcome} IN ('ACCEPTED', 'REJECTED')`
        ),
        outcomeComplete: check(
            'ck_commercial_proposal_outcome_complete',
            sql`(${table.outcome} IS NULL AND ${table.outcomeVersionId} IS NULL AND ${table.outcomeAt} IS NULL AND ${table.outcomeBy} IS NULL AND ${table.outcomeNote} IS NULL) OR (${table.outcome} IS NOT NULL AND ${table.outcomeVersionId} IS NOT NULL AND ${table.outcomeAt} IS NOT NULL AND ${table.outcomeBy} IS NOT NULL)`
        ),
        erasedIsClean: check(
            'ck_commercial_proposal_erased',
            sql`${table.erasedAt} IS NULL OR (${table.linkedUserId} IS NULL AND ${table.outcomeNote} IS NULL)`
        ),
        conversionComplete: check(
            'ck_commercial_proposal_converted_complete',
            sql`(${table.agreementId} IS NULL AND ${table.convertedAt} IS NULL AND ${table.convertedBy} IS NULL) OR (${table.agreementId} IS NOT NULL AND ${table.convertedAt} IS NOT NULL AND ${table.convertedBy} IS NOT NULL)`
        ),
        conversionNeverErased: check(
            'ck_commercial_proposal_converted_erased',
            sql`${table.agreementId} IS NULL OR ${table.erasedAt} IS NULL`
        )
    })
);

/**
 * One version of a proposal (spec section 10.2). The recipient belongs to the
 * version because it is printed on its PDF; erasing stores empty strings.
 */
export const commercialProposalVersions = pgTable(
    'commercial_proposal_version',
    {
        id: uuid('id').primaryKey().defaultRandom(),

        /** Only a proposal that was never issued can be deleted. */
        proposalId: uuid('proposal_id')
            .notNull()
            .references((): AnyPgColumn => commercialProposals.id, { onDelete: 'cascade' }),

        versionNumber: integer('version_number').notNull(),
        status: varchar('status', { length: 16 })
            .$type<CommercialProposalVersionStatus>()
            .notNull(),
        locale: varchar('locale', { length: 2 }).$type<CommercialProposalLocale>().notNull(),

        recipientName: varchar('recipient_name', { length: 120 }).notNull(),
        recipientEmail: varchar('recipient_email', { length: 254 }).notNull(),
        recipientCompany: varchar('recipient_company', { length: 160 }),

        content: jsonb('content').$type<CommercialProposalContent>().notNull(),

        /** Quoted total in centavos. `bigint`: 32 bits end near ARS 21.4 million. */
        amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
        currency: varchar('currency', { length: 3 }).notNull().default('ARS'),
        cycle: varchar('cycle', { length: 16 }).$type<CommercialProposalCycle>().notNull(),
        paymentMethod: varchar('payment_method', { length: 16 })
            .$type<CommercialProposalPaymentMethod>()
            .notNull(),
        validityDays: integer('validity_days').notNull(),

        /** Snapshot of the general conditions. */
        conditionsText: text('conditions_text').notNull(),

        /** Last valid day in Argentina; set when issued. */
        validUntil: date('valid_until', { mode: 'string' }),
        issuedAt: timestamp('issued_at', { withTimezone: true }),
        issuedBy: uuid('issued_by').references(() => users.id, { onDelete: 'restrict' }),

        createdBy: uuid('created_by')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        numberPerProposal: unique('commercial_proposal_version_number_unique').on(
            table.proposalId,
            table.versionNumber
        ),
        /** One draft at a time. */
        oneDraftIdx: uniqueIndex('commercial_proposal_version_one_draft_uidx')
            .on(table.proposalId)
            .where(sql`${table.status} = 'DRAFT'`),
        recipientEmailIdx: index('commercial_proposal_version_recipient_email_idx').on(
            table.recipientEmail
        ),

        versionNumberPositive: check(
            'ck_commercial_proposal_version_number',
            sql`${table.versionNumber} > 0`
        ),
        statusValues: check(
            'ck_commercial_proposal_version_status',
            sql`${table.status} IN ('DRAFT', 'ISSUED')`
        ),
        amountPositive: check(
            'ck_commercial_proposal_version_amount',
            sql`${table.amountMinor} > 0`
        ),
        currencyArs: check(
            'ck_commercial_proposal_version_currency',
            sql`${table.currency} = 'ARS'`
        ),
        validityRange: check(
            'ck_commercial_proposal_version_validity_days',
            sql`${table.validityDays} BETWEEN ${sql.raw(String(PROPOSAL_MIN_VALIDITY_DAYS))} AND ${sql.raw(String(PROPOSAL_MAX_VALIDITY_DAYS))}`
        ),
        issuedComplete: check(
            'ck_commercial_proposal_version_issued_complete',
            sql`(${table.status} = 'ISSUED' AND ${table.validUntil} IS NOT NULL AND ${table.issuedAt} IS NOT NULL AND ${table.issuedBy} IS NOT NULL) OR (${table.status} <> 'ISSUED' AND ${table.validUntil} IS NULL AND ${table.issuedAt} IS NULL AND ${table.issuedBy} IS NULL)`
        )
    })
);

/**
 * Stored PDF of an issued version (spec section 10.3). A table of its own so
 * that no list or detail query loads the bytes.
 */
export const commercialProposalDocuments = pgTable(
    'commercial_proposal_document',
    {
        versionId: uuid('version_id')
            .primaryKey()
            .references(() => commercialProposalVersions.id, { onDelete: 'restrict' }),
        pdf: bytea('pdf').notNull(),
        sha256: char('sha256', { length: 64 }).notNull(),
        byteSize: integer('byte_size').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        byteSizeMatches: check(
            'ck_commercial_proposal_document_byte_size',
            sql`${table.byteSize} = octet_length(${table.pdf}) AND ${table.byteSize} <= ${sql.raw(String(PROPOSAL_PDF_MAX_BYTES))}`
        )
    })
);

/** Type inference helpers. */
export type InsertCommercialProposal = typeof commercialProposals.$inferInsert;
export type SelectCommercialProposal = typeof commercialProposals.$inferSelect;
export type InsertCommercialProposalVersion = typeof commercialProposalVersions.$inferInsert;
export type SelectCommercialProposalVersion = typeof commercialProposalVersions.$inferSelect;
export type InsertCommercialProposalDocument = typeof commercialProposalDocuments.$inferInsert;
export type SelectCommercialProposalDocument = typeof commercialProposalDocuments.$inferSelect;
