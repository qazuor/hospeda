/**
 * The real ports of the `venue-event-change-notices` job (HOS-2269): Drizzle
 * reads, the row lock, the outbox model and `PreferenceService`. The decisions
 * live in `venue-event-change-notices.ts`.
 *
 * @module utils/venue-notifications/venue-event-change-notices.ports
 */
import {
    type DrizzleClient,
    emailOutboxModel,
    getDb,
    UserModel,
    VenueEventSubscriptionModel,
    venueEvents,
    venues,
    withTransaction
} from '@repo/db';
import { NotificationType, PreferenceService } from '@repo/notifications';
import { listEventSubscriberUserIds } from '@repo/service-core';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { readVenueNotificationGate } from './gate';
import type {
    ChangeCandidateEvent,
    ChangeRecipient,
    ChangeSubscriber,
    VenueEventChangeNoticePorts,
    VenueEventChangeTransaction
} from './venue-event-change-notices';

/** Locales a notice can be written in. */
type NoticeLocale = 'es' | 'en' | 'pt';

function pickLocale(value: unknown): NoticeLocale {
    return value === 'en' || value === 'pt' ? value : 'es';
}

function buildTransaction(input: {
    readonly tx: DrizzleClient;
    readonly event: ChangeCandidateEvent;
    readonly subscriptions: VenueEventSubscriptionModel;
    readonly listAudience: typeof listEventSubscriberUserIds;
}): VenueEventChangeTransaction {
    const { tx, event } = input;
    return {
        event,
        listSubscribers: async ({ afterId, limit }) => {
            const page = await input.listAudience({ eventId: event.eventId, afterId, limit });
            const facts = await input.subscriptions.listActiveForUsers(
                { venueEventId: event.eventId, userIds: page.userIds },
                tx
            );
            const byUser = new Map(facts.map((fact) => [fact.userId, fact.subscriptionId]));
            const subscribers: ChangeSubscriber[] = [];
            for (const userId of page.userIds) {
                const subscriptionId = byUser.get(userId);
                if (subscriptionId) subscribers.push({ userId, subscriptionId });
            }
            return { subscribers, nextAfterId: page.nextAfterId };
        },
        enqueue: async (mail) => {
            const queued = await emailOutboxModel.enqueue(
                {
                    recipientUserId: mail.userId,
                    recipientEmail: mail.recipientEmail,
                    template: NotificationType.VENUE_EVENT_CHANGED,
                    payload: mail.payload,
                    dedupKey: mail.dedupKey,
                    sendAfter: mail.sendAfter
                },
                tx
            );
            return { enqueued: queued.enqueued };
        },
        settle: async ({ snapshot, lastChangeNoticeAt }) => {
            await tx
                .update(venueEvents)
                .set({
                    notifiedSnapshot: { ...snapshot },
                    changeTouchedAt: null,
                    ...(lastChangeNoticeAt ? { lastChangeNoticeAt } : {})
                })
                .where(eq(venueEvents.id, event.eventId));
        },
        clearTouched: async () => {
            await tx
                .update(venueEvents)
                .set({ changeTouchedAt: null })
                .where(eq(venueEvents.id, event.eventId));
        }
    };
}

/**
 * Builds the real ports: Drizzle reads, the outbox model and `PreferenceService`.
 *
 * @param input.readGate - Test seam for the plan gate; defaults to the real one.
 * @returns The ports.
 */
export function createDefaultVenueEventChangeNoticePorts(
    input: { readonly readGate?: VenueEventChangeNoticePorts['readGate'] } = {}
): VenueEventChangeNoticePorts {
    const userModel = new UserModel();
    const subscriptions = new VenueEventSubscriptionModel();
    const settingsByUser = new Map<string, Record<string, unknown> | null>();
    const preferences = new PreferenceService({
        getUserSettings: async (userId) => settingsByUser.get(userId) ?? null,
        updateUserSettings: async () => {
            throw new Error('The venue event change job never writes notification preferences');
        }
    });
    return {
        listCandidateEventIds: async ({ cutoff, limit }) => {
            const rows = await getDb()
                .select({ id: venueEvents.id })
                .from(venueEvents)
                .where(
                    and(
                        isNotNull(venueEvents.changeTouchedAt),
                        lte(venueEvents.changeTouchedAt, cutoff)
                    )
                )
                .orderBy(venueEvents.changeTouchedAt)
                .limit(limit);
            return rows.map((row) => row.id);
        },
        withLockedEvent: ({ eventId, cutoff }, fn) =>
            withTransaction(async (tx) => {
                const [row] = await tx
                    .select({
                        eventId: venueEvents.id,
                        title: venueEvents.title,
                        recurrence: venueEvents.recurrence,
                        date: venueEvents.date,
                        weekday: venueEvents.weekday,
                        startTime: venueEvents.startTime,
                        endTime: venueEvents.endTime,
                        suspendedForDate: venueEvents.suspendedForDate,
                        isActive: venueEvents.isActive,
                        notifiedSnapshot: venueEvents.notifiedSnapshot,
                        changeTouchedAt: venueEvents.changeTouchedAt,
                        lastChangeNoticeAt: venueEvents.lastChangeNoticeAt,
                        venueId: venues.id,
                        venueOwnerId: venues.ownerId,
                        venuePublicationStatus: venues.publicationStatus,
                        venueDeletedAt: venues.deletedAt,
                        venueName: venues.name,
                        venueSlug: venues.slug
                    })
                    .from(venueEvents)
                    .innerJoin(venues, eq(venues.id, venueEvents.venueId))
                    .where(
                        and(
                            eq(venueEvents.id, eventId),
                            isNotNull(venueEvents.changeTouchedAt),
                            lte(venueEvents.changeTouchedAt, cutoff)
                        )
                    )
                    .for('update', { of: venueEvents, skipLocked: true });
                if (!row?.changeTouchedAt) return null;
                const event: ChangeCandidateEvent = {
                    eventId: row.eventId,
                    title: row.title,
                    recurrence: row.recurrence,
                    date: row.date,
                    weekday: row.weekday,
                    startTime: row.startTime,
                    endTime: row.endTime,
                    suspendedForDate: row.suspendedForDate,
                    isActive: row.isActive,
                    notifiedSnapshot: row.notifiedSnapshot,
                    changeTouchedAt: row.changeTouchedAt,
                    lastChangeNoticeAt: row.lastChangeNoticeAt,
                    venue: {
                        id: row.venueId,
                        ownerId: row.venueOwnerId,
                        publicationStatus: row.venuePublicationStatus,
                        deletedAt: row.venueDeletedAt,
                        name: row.venueName,
                        slug: row.venueSlug
                    }
                };
                return fn(
                    buildTransaction({
                        tx,
                        event,
                        subscriptions,
                        listAudience: listEventSubscriberUserIds
                    })
                );
            }),
        readGate: input.readGate ?? readVenueNotificationGate,
        readRecipients: async ({ userIds }) => {
            const result = new Map<string, ChangeRecipient>();
            if (userIds.length === 0) return result;
            const users = await userModel.findByIds([...userIds]);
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
        shouldSend: ({ userId }) =>
            preferences.shouldSendNotification(userId, NotificationType.VENUE_EVENT_CHANGED)
    };
}
