import { describe, expect, it } from 'vitest';
import {
    buildUserDigests,
    DIGEST_MAX_EVENTS_PER_VENUE,
    DIGEST_MAX_VENUES_PER_MAIL,
    type DigestEventRow,
    type DigestFollower,
    followersOfEvent,
    isNewEventCandidate,
    marketDayString
} from '../../../src/utils/venue-notifications/new-events-digest-selection';

const NOW = new Date('2026-12-20T13:00:00Z'); // 10:00 Argentina, 2026-12-20

function event(overrides: Partial<DigestEventRow> = {}): DigestEventRow {
    return {
        eventId: 'e1',
        venueId: 'v1',
        ownerId: 'o1',
        venueName: 'La Parrilla',
        venueSlug: 'la-parrilla',
        createdAt: new Date('2026-12-19T12:00:00Z'),
        title: 'Noche de musica',
        recurrence: 'once',
        date: '2026-12-26',
        weekday: null,
        startTime: '21:00:00',
        endTime: null,
        ticketUrl: null,
        isActive: true,
        newNoticeAt: null,
        suspendedForDate: null,
        ...overrides
    };
}

function follower(overrides: Partial<DigestFollower> = {}): DigestFollower {
    return {
        followId: 'f1',
        userId: 'u1',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        ...overrides
    };
}

describe('marketDayString', () => {
    it('uses the Argentina calendar day', () => {
        expect(marketDayString({ now: new Date('2026-12-21T01:00:00Z') })).toBe('2026-12-20');
    });
});

describe('isNewEventCandidate (spec 6.2)', () => {
    it('accepts a fresh, active, future once event', () => {
        expect(isNewEventCandidate({ row: event(), now: NOW })).toBe(true);
    });

    it('rejects an event already announced', () => {
        expect(isNewEventCandidate({ row: event({ newNoticeAt: NOW }), now: NOW })).toBe(false);
    });

    it('rejects an inactive event', () => {
        expect(isNewEventCandidate({ row: event({ isActive: false }), now: NOW })).toBe(false);
    });

    it('rejects an event older than 72 hours and accepts one just inside', () => {
        const old = new Date(NOW.getTime() - 72 * 3_600_000 - 1000);
        const edge = new Date(NOW.getTime() - 72 * 3_600_000);
        expect(isNewEventCandidate({ row: event({ createdAt: old }), now: NOW })).toBe(false);
        expect(isNewEventCandidate({ row: event({ createdAt: edge }), now: NOW })).toBe(true);
    });

    it('rejects a once event in the past and accepts one today', () => {
        expect(isNewEventCandidate({ row: event({ date: '2026-12-19' }), now: NOW })).toBe(false);
        expect(isNewEventCandidate({ row: event({ date: '2026-12-20' }), now: NOW })).toBe(true);
    });

    it('accepts a weekly event regardless of date', () => {
        expect(
            isNewEventCandidate({
                row: event({ recurrence: 'weekly', date: null, weekday: 5 }),
                now: NOW
            })
        ).toBe(true);
    });

    it('rejects a live suspension and ignores a past one', () => {
        expect(
            isNewEventCandidate({ row: event({ suspendedForDate: '2026-12-26' }), now: NOW })
        ).toBe(false);
        expect(
            isNewEventCandidate({ row: event({ suspendedForDate: '2026-12-19' }), now: NOW })
        ).toBe(true);
    });
});

describe('followersOfEvent (spec 6.2 rule 6)', () => {
    it('excludes who started following after the event was created', () => {
        const before = follower({ userId: 'a', createdAt: new Date('2026-12-18T00:00:00Z') });
        const after = follower({ userId: 'b', createdAt: new Date('2026-12-19T13:00:00Z') });
        const result = followersOfEvent({ event: event(), followers: [before, after] });
        expect(result.map((entry) => entry.userId)).toEqual(['a']);
    });
});

describe('buildUserDigests', () => {
    it('builds ONE digest per user with all their venues (AC-2, AC-3)', () => {
        const events = [
            event({ eventId: 'e1', venueId: 'v1' }),
            event({ eventId: 'e2', venueId: 'v1', title: 'Trivia' }),
            event({ eventId: 'e3', venueId: 'v2', venueName: 'Cafe', venueSlug: 'cafe' })
        ];
        const followersByVenue = new Map([
            ['v1', [follower({ followId: 'fa', userId: 'u1' })]],
            ['v2', [follower({ followId: 'fb', userId: 'u1' })]]
        ]);
        const digests = buildUserDigests({ events, followersByVenue });
        expect(digests).toHaveLength(1);
        expect(digests[0]?.venues.map((venue) => venue.venueId).sort()).toEqual(['v1', 'v2']);
        expect(digests[0]?.venues.find((venue) => venue.venueId === 'v1')?.events).toHaveLength(2);
    });

    it('lists 5 events per venue and reports the rest as moreCount (AC-9)', () => {
        const events = Array.from({ length: 8 }, (_, index) =>
            event({
                eventId: `e${index}`,
                createdAt: new Date(Date.UTC(2026, 11, 19, 10, index))
            })
        );
        const digests = buildUserDigests({
            events,
            followersByVenue: new Map([['v1', [follower()]]])
        });
        const section = digests[0]?.venues[0];
        expect(section?.events).toHaveLength(DIGEST_MAX_EVENTS_PER_VENUE);
        expect(section?.moreCount).toBe(3);
        expect(section?.includedEventIds).toHaveLength(8);
    });

    it('caps a mail at 10 venues and does not report the rest as included', () => {
        const events = Array.from({ length: 12 }, (_, index) =>
            event({
                eventId: `e${index}`,
                venueId: `v${String(index).padStart(2, '0')}`,
                createdAt: new Date(Date.UTC(2026, 11, 19, 10, index))
            })
        );
        const followersByVenue = new Map(
            events.map((entry) => [entry.venueId, [follower({ followId: `f-${entry.venueId}` })]])
        );
        const digests = buildUserDigests({ events, followersByVenue });
        expect(digests[0]?.venues).toHaveLength(DIGEST_MAX_VENUES_PER_MAIL);
        const included = digests[0]?.venues.flatMap((venue) => venue.includedEventIds) ?? [];
        expect(included).not.toContain('e10');
        expect(included).not.toContain('e11');
    });

    it('does not announce an event to a follower who joined after it (AC-7)', () => {
        const digests = buildUserDigests({
            events: [event()],
            followersByVenue: new Map([
                ['v1', [follower({ createdAt: new Date('2026-12-19T13:00:00Z') })]]
            ])
        });
        expect(digests).toEqual([]);
    });

    it('returns nothing when the venue has no followers', () => {
        expect(buildUserDigests({ events: [event()], followersByVenue: new Map() })).toEqual([]);
    });
});
