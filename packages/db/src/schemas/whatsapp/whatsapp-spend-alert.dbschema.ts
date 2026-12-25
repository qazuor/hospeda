import { bigint, integer, pgTable, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core';

/**
 * Spend alerts already fired (HOS-3020): one row per month and threshold, which
 * is what makes each threshold alert only once. `threshold_micro_usd = 0` is the
 * "billable messages with no price loaded" alert. `email_sent_at` stays null
 * until the email went out, so a failed send is retried.
 */
export const whatsappSpendAlerts = pgTable(
    'whatsapp_spend_alert',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Argentina calendar month, `YYYY-MM`. */
        month: varchar('month', { length: 7 }).notNull(),
        thresholdMicroUsd: bigint('threshold_micro_usd', { mode: 'number' }).notNull(),
        /** Estimated spend when the alert fired. */
        spendMicroUsd: bigint('spend_micro_usd', { mode: 'number' }).notNull(),
        unpricedMessages: integer('unpriced_messages').notNull().default(0),
        emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_spend_alert_month_threshold_unique: unique(
            'whatsapp_spend_alert_month_threshold_unique'
        ).on(table.month, table.thresholdMicroUsd)
    })
);

/** Select shape of a `whatsapp_spend_alert` row. */
export type SelectWhatsappSpendAlert = typeof whatsappSpendAlerts.$inferSelect;
