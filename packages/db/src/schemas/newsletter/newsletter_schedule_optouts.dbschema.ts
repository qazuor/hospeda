import { index, pgTable, primaryKey, timestamp, uuid } from 'drizzle-orm/pg-core';
import { newsletterSchedules } from './newsletter_schedules.dbschema.ts';
import { newsletterSubscribers } from './newsletter_subscribers.dbschema.ts';

/** Subscriber preferences scoped to a single recurring newsletter template. */
export const newsletterScheduleOptouts = pgTable(
    'newsletter_schedule_optouts',
    {
        subscriberId: uuid('subscriber_id')
            .notNull()
            .references(() => newsletterSubscribers.id, { onDelete: 'cascade' }),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => newsletterSchedules.id, { onDelete: 'cascade' }),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
    },
    (table) => [
        primaryKey({ columns: [table.subscriberId, table.scheduleId] }),
        index('newsletter_schedule_optouts_schedule_idx').on(table.scheduleId)
    ]
);
