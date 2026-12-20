/**
 * Venue New Events Digest Job (HOS-2268)
 *
 * Every day at 10:00 Buenos Aires time, tells the followers of a venue about the
 * events the venue published since the last run: ONE mail per follower per day,
 * written to the `email_outbox` (template `venue_new_events_digest`).
 *
 * ## What it guarantees
 *
 * - **One transaction.** Candidate events are locked `FOR UPDATE SKIP LOCKED`;
 *   the outbox rows and the `new_notice_at` stamps commit together or not at
 *   all. A failure before commit leaves no stamp and no mail.
 * - **The plan gate runs right before enqueueing** and fails closed: a venue
 *   whose owner lost `venue_event_notifications` (or that is missing from the
 *   gate answer) enqueues nothing and its events are NOT stamped.
 * - **Monthly cap per owner** (`max_venue_event_notifications_per_month`, Argentina
 *   calendar month). Over the cap an event is simply not announced and not
 *   stamped; a limit lookup error fails closed for that owner.
 * - **Transactional class.** The digest does not consult `PreferenceService`
 *   (owner decision #16): the one-click unfollow link is the exit.
 * - **Idempotent.** The dedup key is per user and market day; stamped events are
 *   never selected again. An event whose digest was refused by the dedup key
 *   (a second run the same day) is not stamped and goes the next day while it is
 *   inside the 72 h window.
 *
 * @module cron/jobs/venue-new-events-digest
 */
import { NotificationType, VenueNewEventsDigestPayloadSchema } from '@repo/notifications';
import {
    buildUserDigests,
    type DigestEventRow,
    type DigestFollower,
    digestWindowStart,
    followersOfEvent,
    isNewEventCandidate,
    marketDayString,
    type UserDigest
} from '../../utils/venue-notifications/new-events-digest-selection.js';
import { applyNoticeQuota, remainingNotices } from '../../utils/venue-notifications/notice-cap.js';
import type { CronJobDefinition } from '../types.js';
import type {
    DigestCandidateRow,
    DigestRecipient,
    DigestStamp,
    VenueNewEventsDigestDeps
} from './venue-new-events-digest.ports.js';

/** Above this many recipients the single transaction deserves a warning (spec R-3). */
const RECIPIENT_WARNING_THRESHOLD = 2000;

const HTTP_URL = /^https?:\/\/\S+$/i;

/** Summary of one run. */
export interface VenueNewEventsDigestSummary {
    /** Events that passed the candidate rules. */
    readonly events: number;
    /** Distinct followers with a digest to send. */
    readonly recipients: number;
    /** Outbox rows written. */
    readonly enqueued: number;
    /** Candidate venues the gate refused. */
    readonly skippedNoGate: number;
    /** Events dropped by an owner's monthly cap or a failed limit lookup. */
    readonly skippedByCap: number;
    /** Events stamped. */
    readonly stamped: number;
    readonly errors: number;
}

const EMPTY_SUMMARY: VenueNewEventsDigestSummary = {
    events: 0,
    recipients: 0,
    enqueued: 0,
    skippedNoGate: 0,
    skippedByCap: 0,
    stamped: 0,
    errors: 0
};

/** Trims a pg `HH:MM:SS` time to the `HH:MM` the payload requires. */
function toHourMinute(time: string): string {
    return time.slice(0, 5);
}

/** Builds the outbox payload of one digest, validated by the renderer's own schema. */
function buildPayload(input: {
    readonly digest: UserDigest;
    readonly recipient: DigestRecipient;
    readonly siteUrl: string;
    readonly createFollowToken: VenueNewEventsDigestDeps['createFollowToken'];
}): Record<string, unknown> {
    const base = input.siteUrl.replace(/\/+$/, '');
    return VenueNewEventsDigestPayloadSchema.parse({
        locale: input.recipient.locale,
        manageUrl: `${base}/${input.recipient.locale}/mi-cuenta/avisos-de-locales/`,
        venues: input.digest.venues.map((venue) => ({
            venueName: venue.venueName,
            venueSlug: venue.venueSlug,
            followToken: input.createFollowToken({ followId: venue.followId }),
            moreCount: venue.moreCount,
            events: venue.events.map((event) => ({
                title: event.title,
                recurrence: event.recurrence,
                date: event.date,
                weekday: event.weekday,
                startTime: toHourMinute(event.startTime),
                endTime: event.endTime === null ? null : toHourMinute(event.endTime),
                ticketUrl:
                    event.ticketUrl && HTTP_URL.test(event.ticketUrl) ? event.ticketUrl : null
            }))
        }))
    });
}

/**
 * Applies the owner's monthly cap. Returns the events allowed and how many were
 * dropped. A follower-less event never consumes quota and is always kept.
 */
async function applyOwnerCaps(input: {
    readonly tx: Parameters<VenueNewEventsDigestDeps['countNotices']>[0]['tx'];
    readonly events: readonly DigestEventRow[];
    readonly followersByVenue: ReadonlyMap<string, readonly DigestFollower[]>;
    readonly now: Date;
    readonly deps: VenueNewEventsDigestDeps;
    readonly warn: (message: string, data?: Record<string, unknown>) => void;
}): Promise<{ readonly allowed: readonly DigestEventRow[]; readonly dropped: number }> {
    const byOwner = new Map<string, DigestEventRow[]>();
    for (const event of input.events) {
        byOwner.set(event.ownerId, [...(byOwner.get(event.ownerId) ?? []), event]);
    }
    const allowed: DigestEventRow[] = [];
    let dropped = 0;
    for (const [ownerId, events] of byOwner) {
        const announced = events.filter(
            (event) =>
                followersOfEvent({
                    event,
                    followers: input.followersByVenue.get(event.venueId) ?? []
                }).length > 0
        );
        allowed.push(...events.filter((event) => !announced.includes(event)));
        if (announced.length === 0) continue;
        try {
            const limit = await input.deps.readOwnerLimit({ ownerId });
            const used = await input.deps.countNotices({ tx: input.tx, ownerId, now: input.now });
            const kept = applyNoticeQuota({
                items: announced,
                remaining: remainingNotices({ limit, used })
            });
            allowed.push(...kept);
            dropped += announced.length - kept.length;
        } catch (error) {
            input.warn('Owner notice limit lookup failed; nothing announced for this owner', {
                ownerId,
                error: error instanceof Error ? error.message : String(error)
            });
            dropped += announced.length;
        }
    }
    return { allowed, dropped };
}

/**
 * Runs one digest pass.
 *
 * @param input.now - Run instant.
 * @param input.dryRun - Compute everything, write nothing.
 * @param input.deps - Collaborators.
 * @param input.warn - Warning logger.
 * @returns The run summary.
 */
export async function runVenueNewEventsDigest(input: {
    readonly now: Date;
    readonly dryRun: boolean;
    readonly deps: VenueNewEventsDigestDeps;
    readonly warn?: (message: string, data?: Record<string, unknown>) => void;
}): Promise<VenueNewEventsDigestSummary> {
    const { now, dryRun, deps } = input;
    const warn = input.warn ?? (() => undefined);
    return deps.runInTransaction(async (tx) => {
        const rows = await deps.readCandidates({ tx, windowStart: digestWindowStart({ now }) });
        const candidates: readonly DigestCandidateRow[] = rows.filter((row) =>
            isNewEventCandidate({ row, now })
        );
        if (candidates.length === 0) return EMPTY_SUMMARY;

        // The gate is asked right before the audience is read and anything is enqueued.
        const venueFacts = new Map(
            candidates.map((row) => [
                row.venueId,
                {
                    id: row.venueId,
                    ownerId: row.ownerId,
                    publicationStatus: row.venuePublicationStatus,
                    deletedAt: row.venueDeletedAt
                }
            ])
        );
        const gate = await deps.readGate({ venues: [...venueFacts.values()] });
        const gatedVenueIds = new Set(
            [...venueFacts.keys()].filter((venueId) => gate.get(venueId) === true)
        );
        const skippedNoGate = venueFacts.size - gatedVenueIds.size;
        const gated = candidates.filter((row) => gatedVenueIds.has(row.venueId));
        if (gated.length === 0)
            return { ...EMPTY_SUMMARY, events: candidates.length, skippedNoGate };

        const followersByVenue = new Map<string, readonly DigestFollower[]>();
        for (const venueId of gatedVenueIds) {
            followersByVenue.set(venueId, await deps.readFollowers({ venueId }));
        }

        const { allowed, dropped } = await applyOwnerCaps({
            tx,
            events: gated,
            followersByVenue,
            now,
            deps,
            warn
        });

        const digests = buildUserDigests({ events: allowed, followersByVenue });
        const recipients = await deps.readRecipients({
            tx,
            userIds: digests.map((digest) => digest.userId)
        });
        if (digests.length > RECIPIENT_WARNING_THRESHOLD) {
            warn('Venue new events digest has many recipients for one transaction', {
                recipients: digests.length
            });
        }

        const marketDay = marketDayString({ now });
        const template = NotificationType.VENUE_NEW_EVENTS_DIGEST;
        const recipientsByEvent = new Map<string, number>();
        let enqueued = 0;
        let errors = 0;
        for (const digest of digests) {
            const recipient = recipients.get(digest.userId);
            if (!recipient) continue;
            let payload: Record<string, unknown>;
            try {
                payload = buildPayload({
                    digest,
                    recipient,
                    siteUrl: deps.siteUrl,
                    createFollowToken: deps.createFollowToken
                });
            } catch (error) {
                errors++;
                warn('Venue new events digest payload could not be built', {
                    userId: digest.userId,
                    error: error instanceof Error ? error.message : String(error)
                });
                continue;
            }
            let sent = true;
            if (!dryRun) {
                const result = await deps.enqueue({
                    tx,
                    mail: {
                        recipientUserId: digest.userId,
                        recipientEmail: recipient.email,
                        template,
                        payload,
                        sendAfter: now,
                        dedupKey: deps.buildDedupKey({
                            userId: digest.userId,
                            template,
                            marketDay
                        })
                    }
                });
                sent = result.enqueued;
            }
            if (!sent) continue;
            enqueued++;
            for (const venue of digest.venues) {
                for (const eventId of venue.includedEventIds) {
                    recipientsByEvent.set(eventId, (recipientsByEvent.get(eventId) ?? 0) + 1);
                }
            }
        }

        const stamps: DigestStamp[] = [];
        for (const event of allowed) {
            const followers = followersOfEvent({
                event,
                followers: followersByVenue.get(event.venueId) ?? []
            });
            const received = recipientsByEvent.get(event.eventId) ?? 0;
            if (followers.length === 0) stamps.push({ eventId: event.eventId, recipients: 0 });
            else if (received > 0) stamps.push({ eventId: event.eventId, recipients: received });
        }
        if (!dryRun && stamps.length > 0) await deps.stamp({ tx, stamps, now });

        return {
            events: candidates.length,
            recipients: digests.length,
            enqueued,
            skippedNoGate,
            skippedByCap: dropped,
            stamped: dryRun ? 0 : stamps.length,
            errors
        };
    });
}

/** Job definition. */
export const venueNewEventsDigestJob: CronJobDefinition = {
    name: 'venue-new-events-digest',
    description:
        'Daily digest to the followers of a venue with its new events, through the email outbox (HOS-2268)',
    schedule: '0 10 * * *',
    enabled: true,
    timeoutMs: 300000, // 5 minutes

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;
        const finish = (message: string, summary: VenueNewEventsDigestSummary, success = true) => ({
            success,
            message,
            processed: summary.enqueued,
            errors: summary.errors,
            durationMs: Date.now() - startedAt.getTime(),
            details: { ...summary, dryRun }
        });
        try {
            const { env } = await import('../../utils/env.js');
            if (!env.HOSPEDA_EMAIL_API_KEY) {
                logger.warn(
                    'HOSPEDA_EMAIL_API_KEY not configured - skipping venue-new-events-digest'
                );
                return finish('Skipped - email not configured', EMPTY_SUMMARY);
            }
            const { buildDefaultVenueNewEventsDigestDeps } = await import(
                './venue-new-events-digest.ports.js'
            );
            const summary = await runVenueNewEventsDigest({
                now: startedAt,
                dryRun,
                deps: await buildDefaultVenueNewEventsDigestDeps(),
                warn: (message, data) => logger.warn(message, data)
            });
            logger.info('venue-new-events-digest completed', { ...summary, dryRun });
            return finish(
                `Venue new events digest: ${summary.enqueued} mails, ${summary.stamped} events stamped${dryRun ? ' (dry run)' : ''}`,
                summary,
                summary.errors === 0
            );
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger.error('venue-new-events-digest failed', { error: errorMessage });
            return {
                success: false,
                message: `Venue new events digest failed: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs: Date.now() - startedAt.getTime(),
                details: { error: errorMessage }
            };
        }
    }
};
