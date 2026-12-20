/**
 * Unit tests of the `venue-new-events-digest` runner (HOS-2268). The collaborators
 * are plain fakes: the plan gate, the cap, the stamping and the dryRun are asserted
 * on what reaches the outbox and the stamp ports.
 */
import type { DrizzleClient, EnqueueEmailInput } from '@repo/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    DigestCandidateRow,
    DigestStamp,
    VenueNewEventsDigestDeps
} from '../../src/cron/jobs/venue-new-events-digest.ports.js';

const mockEnv = vi.hoisted(() => ({
    HOSPEDA_EMAIL_API_KEY: 'key' as string | undefined,
    HOSPEDA_SITE_URL: 'https://hospeda.test'
}));
vi.mock('../../src/utils/env.js', () => ({ env: mockEnv }));

import {
    runVenueNewEventsDigest,
    venueNewEventsDigestJob
} from '../../src/cron/jobs/venue-new-events-digest.job.js';

const NOW = new Date('2026-12-20T13:00:00Z');
const TX = {} as DrizzleClient;

function row(overrides: Partial<DigestCandidateRow> = {}): DigestCandidateRow {
    return {
        eventId: 'e1',
        venueId: 'v1',
        ownerId: 'o1',
        venueName: 'La Parrilla',
        venueSlug: 'la-parrilla',
        venuePublicationStatus: 'PUBLISHED',
        venueDeletedAt: null,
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

interface Fixture {
    readonly deps: VenueNewEventsDigestDeps;
    readonly mails: EnqueueEmailInput[];
    readonly stamps: DigestStamp[];
    readonly state: {
        rows: DigestCandidateRow[];
        gate: Map<string, boolean>;
        limit: number | Error;
        used: number;
        followers: Record<string, { followId: string; userId: string; createdAt: Date }[]>;
    };
}

function makeFixture(): Fixture {
    const mails: EnqueueEmailInput[] = [];
    const stamps: DigestStamp[] = [];
    const seenKeys = new Set<string>();
    const state: Fixture['state'] = {
        rows: [row()],
        gate: new Map([['v1', true]]),
        limit: 4,
        used: 0,
        followers: {
            v1: [
                { followId: 'f1', userId: 'u1', createdAt: new Date('2026-12-01T00:00:00Z') },
                { followId: 'f2', userId: 'u2', createdAt: new Date('2026-12-02T00:00:00Z') }
            ]
        }
    };
    const deps: VenueNewEventsDigestDeps = {
        runInTransaction: (callback) => callback(TX),
        readCandidates: async () => state.rows.filter((entry) => entry.newNoticeAt === null),
        readGate: async () => state.gate,
        readFollowers: async ({ venueId }) => state.followers[venueId] ?? [],
        readOwnerLimit: async () => {
            if (state.limit instanceof Error) throw state.limit;
            return state.limit;
        },
        countNotices: async () => state.used,
        readRecipients: async ({ userIds }) =>
            new Map(userIds.map((id) => [id, { email: `${id}@test.dev`, locale: 'en' as const }])),
        enqueue: async ({ mail }) => {
            if (seenKeys.has(mail.dedupKey)) return { enqueued: false };
            seenKeys.add(mail.dedupKey);
            mails.push(mail);
            return { enqueued: true };
        },
        stamp: async ({ stamps: entries }) => {
            stamps.push(...entries);
            for (const entry of entries) {
                const target = state.rows.find((candidate) => candidate.eventId === entry.eventId);
                if (target) {
                    state.rows = state.rows.map((candidate) =>
                        candidate.eventId === entry.eventId
                            ? { ...candidate, newNoticeAt: NOW }
                            : candidate
                    );
                }
            }
        },
        createFollowToken: ({ followId }) => `token-${followId}`,
        buildDedupKey: ({ userId, template, marketDay }) => `${userId}|${template}|${marketDay}`,
        siteUrl: 'https://hospeda.test/'
    };
    return { deps, mails, stamps, state };
}

describe('runVenueNewEventsDigest', () => {
    let fx: Fixture;
    beforeEach(() => {
        fx = makeFixture();
    });

    it('enqueues one transactional-class mail per follower and stamps the event (AC-1)', async () => {
        const summary = await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });

        expect(summary.enqueued).toBe(2);
        expect(fx.mails.map((mail) => mail.recipientUserId).sort()).toEqual(['u1', 'u2']);
        expect(fx.mails[0]?.template).toBe('venue_new_events_digest');
        expect(fx.mails[0]?.sendAfter).toEqual(NOW);
        expect(fx.stamps).toEqual([{ eventId: 'e1', recipients: 2 }]);
    });

    it('builds the payload with the follow token, trimmed times and the manage link', async () => {
        await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        const payload = fx.mails.find((mail) => mail.recipientUserId === 'u1')?.payload as {
            locale: string;
            manageUrl: string;
            venues: { followToken: string; events: { startTime: string }[] }[];
        };
        expect(payload.locale).toBe('en');
        expect(payload.manageUrl).toBe('https://hospeda.test/en/mi-cuenta/avisos-de-locales/');
        expect(payload.venues[0]?.followToken).toBe('token-f1');
        expect(payload.venues[0]?.events[0]?.startTime).toBe('21:00');
    });

    it('groups three events of one venue into ONE mail per follower (AC-2)', async () => {
        fx.state.rows = [
            row({ eventId: 'e1' }),
            row({ eventId: 'e2', title: 'B' }),
            row({ eventId: 'e3', title: 'C' })
        ];
        await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        expect(fx.mails).toHaveLength(2);
        const payload = fx.mails[0]?.payload as { venues: { events: unknown[] }[] };
        expect(payload.venues[0]?.events).toHaveLength(3);
    });

    it('skips events that are past, inactive or older than 72 h (AC-6)', async () => {
        fx.state.rows = [
            row({ eventId: 'past', date: '2026-12-01' }),
            row({ eventId: 'off', isActive: false }),
            row({ eventId: 'old', createdAt: new Date('2026-12-10T00:00:00Z') })
        ];
        const summary = await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        expect(summary.events).toBe(0);
        expect(fx.mails).toEqual([]);
        expect(fx.stamps).toEqual([]);
    });

    it('does not mail a follower who joined after the event, but still counts the others (AC-7)', async () => {
        fx.state.followers.v1 = [
            { followId: 'f1', userId: 'u1', createdAt: new Date('2026-12-01T00:00:00Z') },
            { followId: 'f9', userId: 'u9', createdAt: new Date('2026-12-20T00:00:00Z') }
        ];
        await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        expect(fx.mails.map((mail) => mail.recipientUserId)).toEqual(['u1']);
        expect(fx.stamps).toEqual([{ eventId: 'e1', recipients: 1 }]);
    });

    it('stamps an event with zero followers using recipients 0 and sends nothing', async () => {
        fx.state.followers.v1 = [];
        const summary = await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        expect(fx.mails).toEqual([]);
        expect(fx.stamps).toEqual([{ eventId: 'e1', recipients: 0 }]);
        expect(summary.stamped).toBe(1);
    });

    describe('THE GATE (mandatory)', () => {
        it('gate false: nothing enqueued and nothing stamped (AC-8)', async () => {
            fx.state.gate = new Map([['v1', false]]);
            const summary = await runVenueNewEventsDigest({
                now: NOW,
                dryRun: false,
                deps: fx.deps
            });
            expect(fx.mails).toEqual([]);
            expect(fx.stamps).toEqual([]);
            expect(summary.skippedNoGate).toBe(1);
        });

        it('EMPTY gate map: nothing enqueued and nothing stamped (missing entry fails closed)', async () => {
            fx.state.gate = new Map();
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
            expect(fx.mails).toEqual([]);
            expect(fx.stamps).toEqual([]);
        });

        it('gate true: enqueued and stamped', async () => {
            fx.state.gate = new Map([['v1', true]]);
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
            expect(fx.mails).toHaveLength(2);
            expect(fx.stamps).toHaveLength(1);
        });

        it('mixes venues: only the gated one is announced and stamped', async () => {
            fx.state.rows = [
                row({ eventId: 'e1', venueId: 'v1' }),
                row({ eventId: 'e2', venueId: 'v2', ownerId: 'o2' })
            ];
            fx.state.followers.v2 = [
                { followId: 'f3', userId: 'u3', createdAt: new Date('2026-12-01T00:00:00Z') }
            ];
            fx.state.gate = new Map([
                ['v1', true],
                ['v2', false]
            ]);
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
            expect(fx.mails.map((mail) => mail.recipientUserId).sort()).toEqual(['u1', 'u2']);
            expect(fx.stamps.map((stamp) => stamp.eventId)).toEqual(['e1']);
        });
    });

    describe('monthly cap per owner', () => {
        function fourEvents() {
            fx.state.rows = [1, 2, 3, 4].map((index) =>
                row({
                    eventId: `e${index}`,
                    createdAt: new Date(Date.UTC(2026, 11, 19, 10, index))
                })
            );
        }

        it('limit 4 with 3 used allows exactly 1 (the oldest)', async () => {
            fourEvents();
            fx.state.limit = 4;
            fx.state.used = 3;
            const summary = await runVenueNewEventsDigest({
                now: NOW,
                dryRun: false,
                deps: fx.deps
            });
            expect(fx.stamps.map((stamp) => stamp.eventId)).toEqual(['e1']);
            expect(summary.skippedByCap).toBe(3);
        });

        it('limit 4 with 4 used allows none and stamps nothing', async () => {
            fourEvents();
            fx.state.used = 4;
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
            expect(fx.mails).toEqual([]);
            expect(fx.stamps).toEqual([]);
        });

        it('unlimited allows all', async () => {
            fourEvents();
            fx.state.limit = 2147483647;
            fx.state.used = 1000;
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
            expect(fx.stamps).toHaveLength(4);
        });

        it('a limit lookup error fails closed for that owner only', async () => {
            fx.state.rows = [
                row({ eventId: 'e1', venueId: 'v1', ownerId: 'o1' }),
                row({ eventId: 'e2', venueId: 'v2', ownerId: 'o2' })
            ];
            fx.state.followers.v2 = [
                { followId: 'f3', userId: 'u3', createdAt: new Date('2026-12-01T00:00:00Z') }
            ];
            fx.state.gate = new Map([
                ['v1', true],
                ['v2', true]
            ]);
            const original = fx.deps.readOwnerLimit;
            const deps: VenueNewEventsDigestDeps = {
                ...fx.deps,
                readOwnerLimit: async (input) => {
                    if (input.ownerId === 'o1') throw new Error('effective set down');
                    return original(input);
                }
            };
            const warn = vi.fn();
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps, warn });
            expect(fx.stamps.map((stamp) => stamp.eventId)).toEqual(['e2']);
            expect(warn).toHaveBeenCalled();
        });

        it('an event with zero followers does not consume quota', async () => {
            fx.state.rows = [
                row({ eventId: 'quiet', createdAt: new Date('2026-12-19T09:00:00Z') }),
                row({ eventId: 'loud', createdAt: new Date('2026-12-19T10:00:00Z') })
            ];
            // 'quiet' predates both followers? make followers join after quiet only
            fx.state.followers.v1 = [
                { followId: 'f1', userId: 'u1', createdAt: new Date('2026-12-19T09:30:00Z') }
            ];
            fx.state.limit = 1;
            fx.state.used = 0;
            await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
            expect(fx.stamps).toEqual(
                expect.arrayContaining([
                    { eventId: 'quiet', recipients: 0 },
                    { eventId: 'loud', recipients: 1 }
                ])
            );
        });
    });

    it('dryRun enqueues and stamps nothing (AC-12)', async () => {
        const summary = await runVenueNewEventsDigest({ now: NOW, dryRun: true, deps: fx.deps });
        expect(fx.mails).toEqual([]);
        expect(fx.stamps).toEqual([]);
        expect(summary.stamped).toBe(0);
        expect(summary.recipients).toBe(2);
    });

    it('a second run the same day adds nothing and re-stamps nothing (AC-5)', async () => {
        await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        const second = await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        expect(fx.mails).toHaveLength(2);
        expect(fx.stamps).toHaveLength(1);
        expect(second.enqueued).toBe(0);
    });

    it('an event whose digest the dedup key refused is NOT stamped', async () => {
        await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        fx.state.rows = [...fx.state.rows, row({ eventId: 'late' })];
        await runVenueNewEventsDigest({ now: NOW, dryRun: false, deps: fx.deps });
        expect(fx.stamps.map((stamp) => stamp.eventId)).toEqual(['e1']);
    });

    it('skips a user whose payload cannot be built and counts the error', async () => {
        const deps: VenueNewEventsDigestDeps = {
            ...fx.deps,
            createFollowToken: ({ followId }) => {
                if (followId === 'f1') throw new Error('secret missing');
                return `token-${followId}`;
            }
        };
        const summary = await runVenueNewEventsDigest({
            now: NOW,
            dryRun: false,
            deps,
            warn: vi.fn()
        });
        expect(summary.errors).toBe(1);
        expect(fx.mails.map((mail) => mail.recipientUserId)).toEqual(['u2']);
        expect(fx.stamps).toEqual([{ eventId: 'e1', recipients: 1 }]);
    });
});

describe('venueNewEventsDigestJob', () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

    it('is registered daily at 10:00 in the notifications category window', () => {
        expect(venueNewEventsDigestJob.name).toBe('venue-new-events-digest');
        expect(venueNewEventsDigestJob.schedule).toBe('0 10 * * *');
        expect(venueNewEventsDigestJob.timeoutMs).toBe(300000);
    });

    it('does nothing without HOSPEDA_EMAIL_API_KEY', async () => {
        mockEnv.HOSPEDA_EMAIL_API_KEY = undefined;
        const result = await venueNewEventsDigestJob.handler({
            logger,
            startedAt: NOW,
            runId: 'r',
            correlationId: 'c',
            dryRun: false
        });
        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(result.message).toMatch(/not configured/);
        mockEnv.HOSPEDA_EMAIL_API_KEY = 'key';
    });
});
