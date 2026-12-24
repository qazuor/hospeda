/**
 * Production ports of the `venue-event-reminders` job (HOS-2267): Drizzle reads,
 * the outbox model and `PreferenceService`. The decision logic lives in
 * `venue-event-reminders.ts` and never imports this file.
 *
 * @module utils/venue-notifications/venue-event-reminders.ports
 */
import {
    type DrizzleClient,
    emailOutbox,
    emailOutboxModel,
    getDb,
    UserModel,
    venueEventSubscriptions,
    venueEvents,
    venues,
    withTransaction
} from '@repo/db';
import { NotificationType, PreferenceService } from '@repo/notifications';
import { and, count, eq, gte, isNull, lte, or } from 'drizzle-orm';
import { readVenueNotificationGate } from './gate';
import type {
    CloseSubscriptionInput,
    ReminderLocale,
    ReminderRecipient,
    VenueEventReminderPorts
} from './venue-event-reminders';

function pickLocale(value: unknown): ReminderLocale {
    return value === 'en' || value === 'pt' ? value : 'es';
}

async function closeWith(client: DrizzleClient, input: CloseSubscriptionInput): Promise<void> {
    await client
        .update(venueEventSubscriptions)
        .set({
            remindedAt: input.now,
            updatedAt: input.now,
            ...(input.softDelete ? { deletedAt: input.now, deletedById: input.userId } : {})
        })
        .where(
            and(
                eq(venueEventSubscriptions.id, input.subscriptionId),
                isNull(venueEventSubscriptions.remindedAt)
            )
        );
}

/**
 * Builds the real ports: Drizzle reads, the outbox model and `PreferenceService`.
 *
 * @param input.readGate - Test seam for the plan gate; defaults to the real one.
 * @returns The ports.
 */
export function createDefaultVenueEventReminderPorts(
    input: { readonly readGate?: VenueEventReminderPorts['readGate'] } = {}
): VenueEventReminderPorts {
    const userModel = new UserModel();
    const settingsByUser = new Map<string, Record<string, unknown> | null>();
    const preferences = new PreferenceService({
        getUserSettings: async (userId) => settingsByUser.get(userId) ?? null,
        updateUserSettings: async () => {
            throw new Error('The venue event reminder job never writes notification preferences');
        }
    });
    return {
        listCandidates: async ({ tomorrow, limit }) => {
            const rows = await getDb()
                .select({
                    subscriptionId: venueEventSubscriptions.id,
                    userId: venueEventSubscriptions.userId,
                    subscribedAt: venueEventSubscriptions.createdAt,
                    remindForDate: venueEventSubscriptions.remindForDate,
                    eventId: venueEvents.id,
                    eventTitle: venueEvents.title,
                    recurrence: venueEvents.recurrence,
                    eventDate: venueEvents.date,
                    weekday: venueEvents.weekday,
                    startTime: venueEvents.startTime,
                    endTime: venueEvents.endTime,
                    ticketUrl: venueEvents.ticketUrl,
                    suspendedForDate: venueEvents.suspendedForDate,
                    venueId: venues.id,
                    venueOwnerId: venues.ownerId,
                    venuePublicationStatus: venues.publicationStatus,
                    venueDeletedAt: venues.deletedAt,
                    venueName: venues.name,
                    venueSlug: venues.slug
                })
                .from(venueEventSubscriptions)
                .innerJoin(venueEvents, eq(venueEvents.id, venueEventSubscriptions.venueEventId))
                .innerJoin(venues, eq(venues.id, venueEvents.venueId))
                .where(
                    and(
                        isNull(venueEventSubscriptions.remindedAt),
                        isNull(venueEventSubscriptions.deletedAt),
                        or(
                            isNull(venueEventSubscriptions.remindForDate),
                            lte(venueEventSubscriptions.remindForDate, tomorrow)
                        ),
                        eq(venueEvents.isActive, true),
                        eq(venues.publicationStatus, 'PUBLISHED'),
                        isNull(venues.deletedAt)
                    )
                )
                .orderBy(venueEventSubscriptions.remindForDate)
                .limit(limit);
            return rows.map((row) => ({
                subscriptionId: row.subscriptionId,
                userId: row.userId,
                subscribedAt: row.subscribedAt,
                remindForDate: row.remindForDate,
                eventId: row.eventId,
                eventTitle: row.eventTitle,
                recurrence: row.recurrence,
                eventDate: row.eventDate,
                weekday: row.weekday,
                startTime: row.startTime,
                endTime: row.endTime,
                ticketUrl: row.ticketUrl,
                suspendedForDate: row.suspendedForDate,
                venue: {
                    id: row.venueId,
                    ownerId: row.venueOwnerId,
                    publicationStatus: row.venuePublicationStatus,
                    deletedAt: row.venueDeletedAt,
                    name: row.venueName,
                    slug: row.venueSlug
                }
            }));
        },
        backfillRemindForDate: async ({ subscriptionId, remindForDate }) => {
            await getDb()
                .update(venueEventSubscriptions)
                .set({ remindForDate })
                .where(
                    and(
                        eq(venueEventSubscriptions.id, subscriptionId),
                        isNull(venueEventSubscriptions.remindForDate)
                    )
                );
        },
        rollRemindForDate: async ({ subscriptionId, remindForDate }) => {
            await getDb()
                .update(venueEventSubscriptions)
                .set({ remindForDate, updatedAt: new Date() })
                .where(
                    and(
                        eq(venueEventSubscriptions.id, subscriptionId),
                        isNull(venueEventSubscriptions.remindedAt)
                    )
                );
        },
        closeSubscription: (args) => closeWith(getDb(), args),
        readGate: input.readGate ?? readVenueNotificationGate,
        readRecipients: async ({ userIds }) => {
            const users = await userModel.findByIds([...userIds]);
            const result = new Map<string, ReminderRecipient>();
            for (const user of users) {
                const settings = (user.settings as Record<string, unknown> | null) ?? null;
                settingsByUser.set(user.id, settings);
                result.set(user.id, {
                    email: user.email || null,
                    locale: pickLocale(user.settings?.languageWeb),
                    deleted: user.deletedAt != null
                });
            }
            return result;
        },
        shouldSendReminder: ({ userId }) =>
            preferences.shouldSendNotification(userId, NotificationType.VENUE_EVENT_REMINDER),
        countRemindersQueuedSince: async ({ userId, since }) => {
            const [row] = await getDb()
                .select({ total: count() })
                .from(emailOutbox)
                .where(
                    and(
                        eq(emailOutbox.recipientUserId, userId),
                        eq(emailOutbox.template, NotificationType.VENUE_EVENT_REMINDER),
                        gte(emailOutbox.createdAt, since)
                    )
                );
            return Number(row?.total ?? 0);
        },
        enqueueAndClose: (args) =>
            withTransaction(async (tx) => {
                const queued = await emailOutboxModel.enqueue(
                    {
                        recipientUserId: args.userId,
                        recipientEmail: args.recipientEmail,
                        template: NotificationType.VENUE_EVENT_REMINDER,
                        payload: args.payload,
                        dedupKey: args.dedupKey,
                        sendAfter: args.now
                    },
                    tx
                );
                await closeWith(tx, args);
                return { enqueued: queued.enqueued };
            })
    };
}
