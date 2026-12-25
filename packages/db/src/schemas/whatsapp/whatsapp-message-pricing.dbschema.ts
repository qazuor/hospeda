import { boolean, index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

/**
 * What Meta charges for each WhatsApp message (HOS-3020), from the `pricing`
 * object of the status callbacks.
 *
 * It is keyed by a SHA-256 of the `wamid`, never the `wamid` itself: a `wamid`
 * embeds the recipient's phone number, and these rows are not covered by the
 * message retention. It is not tied to `whatsapp_outbound_message`: Meta also
 * reports (and charges) messages our code did not send.
 *
 * `category`/`billable` stay null until a callback carries `pricing`;
 * `delivered_at` stays null until a `delivered` or `read` callback. A message
 * costs money only with `billable` true AND `delivered_at` set.
 */
export const whatsappMessagePricings = pgTable(
    'whatsapp_message_pricing',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        wamidHash: varchar('wamid_hash', { length: 64 }).notNull().unique(),
        category: varchar('category', { length: 32 }),
        billable: boolean('billable'),
        pricingType: varchar('pricing_type', { length: 32 }),
        /** Meta's timestamp of the first `delivered`/`read` callback. */
        deliveredAt: timestamp('delivered_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => ({
        whatsapp_message_pricing_delivered_idx: index('whatsapp_message_pricing_delivered_idx').on(
            table.deliveredAt
        )
    })
);

/** Select shape of a `whatsapp_message_pricing` row. */
export type SelectWhatsappMessagePricing = typeof whatsappMessagePricings.$inferSelect;
