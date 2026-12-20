/**
 * Production collaborators of the `venue-new-events-digest` job (HOS-2268).
 *
 * Kept apart from the job so the runner can be unit-tested with plain fakes and
 * so the database and the environment stay out of module import time (the
 * default ports are built lazily by {@link buildDefaultVenueNewEventsDigestDeps}).
 *
 * @module cron/jobs/venue-new-events-digest.ports
 */
import {
    buildEmailDedupKey,
    buildScheduleOccurrence,
    type DrizzleClient,
    type EnqueueEmailInput,
    emailOutboxModel,
    users,
    venueEvents,
    venueFollowModel,
    venues,
    withTransaction
} from '@repo/db';
import { LimitKeyEnum, VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX, VerticalEnum } from '@repo/schemas';
import { listFollowerUserIds } from '@repo/service-core';
import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { countFollowerNoticesThisMonth } from '../../utils/venue-notifications/follower-notice-count.js';
import { readVenueNotificationGate } from '../../utils/venue-notifications/gate.js';
import type {
    DigestEventRow,
    DigestFollower
} from '../../utils/venue-notifications/new-events-digest-selection.js';
import { createVenueNotificationToken } from '../../utils/venue-notifications/unsubscribe-token.js';

/** An event row plus the venue facts the gate reads. */
export interface DigestCandidateRow extends DigestEventRow {
    readonly venuePublicationStatus: string;
    readonly venueDeletedAt: Date | null;
}

/** What the job needs to know about one recipient. */
export interface DigestRecipient {
    readonly email: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/** One notice stamp: the event and how many followers received it. */
export interface DigestStamp {
    readonly eventId: string;
    readonly recipients: number;
}

/** Everything the runner touches, injectable for tests. */
export interface VenueNewEventsDigestDeps {
    readonly runInTransaction: <T>(callback: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    /** Locks (`FOR UPDATE SKIP LOCKED`) and returns the coarse candidates, oldest first. */
    readonly readCandidates: (input: {
        readonly tx: DrizzleClient;
        readonly windowStart: Date;
    }) => Promise<readonly DigestCandidateRow[]>;
    readonly readGate: typeof readVenueNotificationGate;
    /** Followers of a venue: audience reader for user ids, then the follow facts. */
    readonly readFollowers: (input: {
        readonly venueId: string;
    }) => Promise<readonly DigestFollower[]>;
    /** The owner's monthly limit. A rejection fails CLOSED for that owner. */
    readonly readOwnerLimit: (input: { readonly ownerId: string }) => Promise<number>;
    readonly countNotices: (input: {
        readonly tx: DrizzleClient;
        readonly ownerId: string;
        readonly now: Date;
    }) => Promise<number>;
    readonly readRecipients: (input: {
        readonly tx: DrizzleClient;
        readonly userIds: readonly string[];
    }) => Promise<ReadonlyMap<string, DigestRecipient>>;
    readonly enqueue: (input: {
        readonly tx: DrizzleClient;
        readonly mail: EnqueueEmailInput;
    }) => Promise<{ readonly enqueued: boolean }>;
    readonly stamp: (input: {
        readonly tx: DrizzleClient;
        readonly stamps: readonly DigestStamp[];
        readonly now: Date;
    }) => Promise<void>;
    readonly createFollowToken: (input: { readonly followId: string }) => string;
    readonly buildDedupKey: (input: {
        readonly userId: string;
        readonly template: string;
        readonly marketDay: string;
    }) => string;
    readonly siteUrl: string;
}

const LOCALES = ['es', 'en', 'pt'] as const;

function toLocale(value: unknown): 'es' | 'en' | 'pt' {
    return LOCALES.find((locale) => locale === value) ?? 'es';
}

/**
 * Builds the production dependencies. Lazy so tests that import the job never
 * touch the database or the environment.
 *
 * @returns The wired dependencies.
 */
export async function buildDefaultVenueNewEventsDigestDeps(): Promise<VenueNewEventsDigestDeps> {
    const [{ env }, userGate] = await Promise.all([
        import('../../utils/env.js'),
        import('../../utils/listing-access/user-gate.js')
    ]);
    return {
        runInTransaction: (callback) => withTransaction(callback),
        readCandidates: async ({ tx, windowStart }) => {
            const rows = await tx
                .select({
                    eventId: venueEvents.id,
                    venueId: venueEvents.venueId,
                    ownerId: venues.ownerId,
                    venueName: venues.name,
                    venueSlug: venues.slug,
                    venuePublicationStatus: venues.publicationStatus,
                    venueDeletedAt: venues.deletedAt,
                    createdAt: venueEvents.createdAt,
                    title: venueEvents.title,
                    recurrence: venueEvents.recurrence,
                    date: venueEvents.date,
                    weekday: venueEvents.weekday,
                    startTime: venueEvents.startTime,
                    endTime: venueEvents.endTime,
                    ticketUrl: venueEvents.ticketUrl,
                    isActive: venueEvents.isActive,
                    newNoticeAt: venueEvents.newNoticeAt,
                    suspendedForDate: venueEvents.suspendedForDate
                })
                .from(venueEvents)
                .innerJoin(venues, eq(venues.id, venueEvents.venueId))
                .where(
                    and(
                        isNull(venueEvents.newNoticeAt),
                        eq(venueEvents.isActive, true),
                        gte(venueEvents.createdAt, windowStart)
                    )
                )
                .orderBy(asc(venueEvents.createdAt), asc(venueEvents.id))
                .for('update', { of: venueEvents, skipLocked: true });
            return rows;
        },
        readGate: readVenueNotificationGate,
        readFollowers: async ({ venueId }) => {
            const followers: DigestFollower[] = [];
            let afterId: string | undefined;
            do {
                const page = await listFollowerUserIds({
                    venueId,
                    afterId,
                    limit: VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX
                });
                const follows = await venueFollowModel.listActiveForUsers({
                    venueId,
                    userIds: page.userIds
                });
                followers.push(...follows);
                afterId = page.nextAfterId ?? undefined;
            } while (afterId);
            return followers;
        },
        readOwnerLimit: ({ ownerId }) =>
            userGate.readEffectiveLimit({
                userId: ownerId,
                vertical: VerticalEnum.VENUE,
                key: LimitKeyEnum.MAX_VENUE_EVENT_NOTIFICATIONS_PER_MONTH
            }),
        countNotices: countFollowerNoticesThisMonth,
        readRecipients: async ({ tx, userIds }) => {
            if (userIds.length === 0) return new Map();
            const rows = await tx
                .select({ id: users.id, email: users.email, settings: users.settings })
                .from(users)
                .where(and(inArray(users.id, [...userIds]), isNull(users.deletedAt)));
            return new Map(
                rows
                    .filter((row) => row.email)
                    .map((row) => [
                        row.id,
                        { email: row.email, locale: toLocale(row.settings?.languageWeb) }
                    ])
            );
        },
        enqueue: async ({ tx, mail }) => {
            const result = await emailOutboxModel.enqueue(mail, tx);
            return { enqueued: result.enqueued };
        },
        stamp: async ({ tx, stamps, now }) => {
            for (const stamp of stamps) {
                await tx
                    .update(venueEvents)
                    .set({ newNoticeAt: now, newNoticeRecipients: stamp.recipients })
                    .where(and(eq(venueEvents.id, stamp.eventId), isNull(venueEvents.newNoticeAt)));
            }
        },
        createFollowToken: ({ followId }) =>
            createVenueNotificationToken({ id: followId, kind: 'venue_follow' }),
        buildDedupKey: ({ userId, template, marketDay }) =>
            buildEmailDedupKey({
                recipient: userId,
                template,
                occurrence: buildScheduleOccurrence({
                    subjectKind: 'venue_events_digest',
                    subjectId: userId,
                    milestone: 'daily',
                    targetDate: marketDay
                })
            }),
        siteUrl: env.HOSPEDA_SITE_URL
    };
}
