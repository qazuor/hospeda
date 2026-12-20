/**
 * Pure selection and grouping of the new-events digest (HOS-2268, spec 6.2 / 6.3).
 *
 * No IO: the job reads rows and followers, calls these functions and writes the
 * result. Everything that decides WHO gets WHICH events lives here so it can be
 * tested without a database.
 *
 * @module utils/venue-notifications/new-events-digest-selection
 */
import { marketCalendarDay } from '@repo/verticals';

/** Events listed per venue in one mail; the rest become "and N more". */
export const DIGEST_MAX_EVENTS_PER_VENUE = 5;
/** Venues listed in one mail; the rest wait for the next day. */
export const DIGEST_MAX_VENUES_PER_MAIL = 10;
/** An event older than this is never announced (absorbs a down day, blocks retroactive floods). */
export const DIGEST_WINDOW_HOURS = 72;

/** One event row the digest may announce, with the facts of its venue. */
export interface DigestEventRow {
    readonly eventId: string;
    readonly venueId: string;
    readonly ownerId: string;
    readonly venueName: string;
    readonly venueSlug: string;
    readonly createdAt: Date;
    readonly title: string;
    readonly recurrence: 'once' | 'weekly';
    /** `YYYY-MM-DD` for a `once` event. */
    readonly date: string | null;
    /** 0 = Sunday .. 6, for a `weekly` event. */
    readonly weekday: number | null;
    /** `HH:MM` or `HH:MM:SS`. */
    readonly startTime: string;
    readonly endTime: string | null;
    readonly ticketUrl: string | null;
    readonly isActive: boolean;
    readonly newNoticeAt: Date | null;
    /** `YYYY-MM-DD` the event is suspended for; a past date is inert. */
    readonly suspendedForDate: string | null;
}

/** A live follow of a venue. */
export interface DigestFollower {
    readonly followId: string;
    readonly userId: string;
    readonly createdAt: Date;
}

/** One event as it appears inside a digest. */
export interface DigestListedEvent {
    readonly eventId: string;
    readonly title: string;
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
    readonly startTime: string;
    readonly endTime: string | null;
    readonly ticketUrl: string | null;
}

/** One venue inside the digest of one user. */
export interface DigestVenueSection {
    readonly venueId: string;
    readonly venueName: string;
    readonly venueSlug: string;
    /** The follow row of this user: subject of the unfollow token. */
    readonly followId: string;
    /** Events shown (at most {@link DIGEST_MAX_EVENTS_PER_VENUE}). */
    readonly events: readonly DigestListedEvent[];
    /** Events announced but not listed ("and N more"). */
    readonly moreCount: number;
    /** Every event this section announces, listed or not. */
    readonly includedEventIds: readonly string[];
}

/** The single digest of one user for one day. */
export interface UserDigest {
    readonly userId: string;
    readonly venues: readonly DigestVenueSection[];
}

/**
 * The market (Argentina) calendar day of an instant, `YYYY-MM-DD`.
 *
 * @param input.now - The instant.
 * @returns The day string.
 */
export function marketDayString(input: { readonly now: Date }): string {
    const { year, month, day } = marketCalendarDay(input.now);
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Start of the 72 h window: events created before it are never announced.
 *
 * @param input.now - Run instant.
 * @returns The earliest `created_at` still eligible.
 */
export function digestWindowStart(input: { readonly now: Date }): Date {
    return new Date(input.now.getTime() - DIGEST_WINDOW_HOURS * 3_600_000);
}

/**
 * Rules 1 to 5 of spec 6.2: not announced yet, active, inside the 72 h window,
 * still in the future (`once` today or later; `weekly` always) and not under a
 * live suspension.
 *
 * @param input.row - The event.
 * @param input.now - Run instant.
 * @returns Whether the event may be announced to anyone.
 */
export function isNewEventCandidate(input: {
    readonly row: DigestEventRow;
    readonly now: Date;
}): boolean {
    const { row, now } = input;
    const today = marketDayString({ now });
    if (row.newNoticeAt !== null) return false;
    if (!row.isActive) return false;
    if (row.createdAt.getTime() < digestWindowStart({ now }).getTime()) return false;
    if (row.recurrence === 'once' && (row.date === null || row.date < today)) return false;
    if (row.suspendedForDate !== null && row.suspendedForDate >= today) return false;
    return true;
}

/** Orders events oldest first, then by id, so every run and every user sees the same order. */
function byAge(a: DigestEventRow, b: DigestEventRow): number {
    return a.createdAt.getTime() - b.createdAt.getTime() || a.eventId.localeCompare(b.eventId);
}

/**
 * Rule 6 of spec 6.2: the followers that may be told about an event. Nobody
 * receives as "new" an event that existed when they started following.
 *
 * @param input.event - The event.
 * @param input.followers - Live followers of its venue.
 * @returns The followers who followed BEFORE the event was created.
 */
export function followersOfEvent(input: {
    readonly event: DigestEventRow;
    readonly followers: readonly DigestFollower[];
}): readonly DigestFollower[] {
    return input.followers.filter(
        (follower) => input.event.createdAt.getTime() > follower.createdAt.getTime()
    );
}

/**
 * Groups candidate events into one digest per user, applying the caps of spec
 * 6.3: at most {@link DIGEST_MAX_EVENTS_PER_VENUE} listed events per venue
 * (the rest as `moreCount`) and {@link DIGEST_MAX_VENUES_PER_MAIL} venues per
 * mail (the rest are left out and their events are NOT reported as included).
 *
 * The caller passes the events that already survived the candidate rules, the
 * gate and the owner's monthly quota.
 *
 * @param input.events - Announceable events.
 * @param input.followersByVenue - Live followers per venue id.
 * @returns One digest per user, ordered by user id; users with nothing to read are absent.
 */
export function buildUserDigests(input: {
    readonly events: readonly DigestEventRow[];
    readonly followersByVenue: ReadonlyMap<string, readonly DigestFollower[]>;
}): readonly UserDigest[] {
    const perUser = new Map<string, Map<string, { followId: string; events: DigestEventRow[] }>>();
    for (const event of [...input.events].sort(byAge)) {
        const followers = input.followersByVenue.get(event.venueId) ?? [];
        for (const follower of followersOfEvent({ event, followers })) {
            const venues = perUser.get(follower.userId) ?? new Map();
            const section = venues.get(event.venueId) ?? {
                followId: follower.followId,
                events: []
            };
            section.events.push(event);
            venues.set(event.venueId, section);
            perUser.set(follower.userId, venues);
        }
    }

    const digests: UserDigest[] = [];
    for (const userId of [...perUser.keys()].sort()) {
        const venues = perUser.get(userId);
        if (!venues) continue;
        const sections = [...venues.entries()]
            .map(([venueId, section]) => ({ venueId, ...section }))
            .sort(
                (a, b) =>
                    (a.events[0]?.createdAt.getTime() ?? 0) -
                        (b.events[0]?.createdAt.getTime() ?? 0) ||
                    a.venueId.localeCompare(b.venueId)
            )
            .slice(0, DIGEST_MAX_VENUES_PER_MAIL)
            .map((section): DigestVenueSection => {
                const listed = section.events.slice(0, DIGEST_MAX_EVENTS_PER_VENUE);
                const first = section.events[0];
                return {
                    venueId: section.venueId,
                    venueName: first?.venueName ?? '',
                    venueSlug: first?.venueSlug ?? '',
                    followId: section.followId,
                    events: listed.map((event) => ({
                        eventId: event.eventId,
                        title: event.title,
                        recurrence: event.recurrence,
                        date: event.date,
                        weekday: event.weekday,
                        startTime: event.startTime,
                        endTime: event.endTime,
                        ticketUrl: event.ticketUrl
                    })),
                    moreCount: section.events.length - listed.length,
                    includedEventIds: section.events.map((event) => event.eventId)
                };
            });
        if (sections.length > 0) digests.push({ userId, venues: sections });
    }
    return digests;
}
