import type { ReceiptSnapshot } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import {
    check,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    unique,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { manualPayments } from './manual-payment.dbschema.ts';
import { payments } from './payment.dbschema.ts';

/** Non-fiscal receipt for exactly one payment (B5.md, AC:B5:32). */
export const receipts = pgTable(
    'receipt',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** pago automático */
        paymentId: uuid('payment_id').references(() => payments.id),
        /** pago manual */
        manualPaymentId: uuid('manual_payment_id').references(() => manualPayments.id),
        /** número correlativo */
        receiptNumber: integer('receipt_number').notNull(),
        /** referencia del PDF */
        pdfRef: text('pdf_ref'),
        /** nombre del pagador */
        payerName: varchar('payer_name', { length: 255 }),
        /** correo del pagador */
        payerEmail: varchar('payer_email', { length: 255 }),
        /** cuándo se emitió */
        issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
        /**
         * Frozen copy of what the receipt says (HOS-2687): list price, one discount
         * line per promo code, total, plan, vertical, cycle and covered period, taken
         * in the transaction that issues the receipt and never updated afterwards.
         * NULL for receipts issued before HOS-2687 (never backfilled) and when the
         * snapshot could not be built; the PDF then prints what it printed before.
         * Shape: `ReceiptSnapshotSchema` in `@repo/schemas`.
         */
        dataSnapshot: jsonb('data_snapshot').$type<ReceiptSnapshot>(),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (t) => ({
        onePayment: check(
            'ck_receipt_one_payment',
            sql`(${t.paymentId} IS NOT NULL) <> (${t.manualPaymentId} IS NOT NULL)`
        ),
        payerPair: check(
            'ck_receipt_payer_pair',
            sql`(${t.payerName} IS NULL) = (${t.payerEmail} IS NULL)`
        ),
        receiptNumberUnique: unique('uq_receipt_receipt_number').on(t.receiptNumber)
    })
);

/** Insert shape for a receipt. */
export type InsertReceipt = typeof receipts.$inferInsert;
/** Select shape for a receipt. */
export type SelectReceipt = typeof receipts.$inferSelect;
