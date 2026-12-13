import { describe, expect, it } from 'vitest';
import { createT } from '@/lib/i18n';

import {
    getNextPendingWelcomeTour,
    getWelcomeToursForRoles,
    WEB_TOURS
} from '../../src/config/tours';

/** A `hasSeen` stub that reports every tour in `seenTourIds` as seen (at its
 * configured version) and everything else as unseen. */
function seenTours(seenTourIds: readonly string[]) {
    return ({ tourId }: { tourId: string; version: number }): boolean =>
        seenTourIds.includes(tourId);
}

const NEVER_SEEN = seenTours([]);

describe('web tours config', () => {
    describe('getWelcomeToursForRoles', () => {
        it('returns no tours for a guest, an empty role set, or a role with no tour', () => {
            expect(getWelcomeToursForRoles({ roles: null })).toEqual([]);
            expect(getWelcomeToursForRoles({ roles: [] })).toEqual([]);
            expect(getWelcomeToursForRoles({ roles: ['GUEST'] })).toEqual([]);
        });

        it('matches on ANY held role, not just the first one (HOS-296)', () => {
            expect(getWelcomeToursForRoles({ roles: ['USER', 'HOST'] }).map((t) => t.id)).toEqual([
                'web.tourist.welcome',
                'web.host.welcome'
            ]);
        });

        it('returns tours in WEB_TOURS declared (priority) order for a multi-hat user (HOS-788)', () => {
            // A HOST who is also a VENUE_OWNER matches both audiences.
            // The order must not depend on the order roles were passed in.
            const forward = getWelcomeToursForRoles({ roles: ['HOST', 'VENUE_OWNER'] }).map(
                (t) => t.id
            );
            const reversed = getWelcomeToursForRoles({ roles: ['VENUE_OWNER', 'HOST'] }).map(
                (t) => t.id
            );
            expect(forward).toEqual(['web.host.welcome', 'web.venue.welcome']);
            expect(reversed).toEqual(forward);
        });

        it.each([
            ['USER', 'web.tourist.welcome'],
            ['HOST', 'web.host.welcome'],
            ['VENUE_OWNER', 'web.venue.welcome'],
            ['EXPERIENCE_OWNER', 'web.experience.welcome'],
            ['EDITOR', 'web.editor.welcome'],
            ['SPONSOR', 'web.sponsor.welcome']
        ])('role %s matches its own dedicated tour %s', (role, expectedTourId) => {
            const tours = getWelcomeToursForRoles({ roles: [role] });
            expect(tours.map((t) => t.id)).toContain(expectedTourId);
        });
    });

    describe('getNextPendingWelcomeTour', () => {
        it('returns the tourist tour for a plain USER (HOS-788 — the bug this fixes)', () => {
            // Before HOS-788, no tour listed 'USER' at all, so a brand-new
            // signup matched nothing and never saw a first-run tour.
            expect(
                getNextPendingWelcomeTour({
                    roles: ['USER'],
                    hasSeen: NEVER_SEEN,
                    page: 'dashboard'
                })?.id
            ).toBe('web.tourist.welcome');
        });

        it('surfaces the host tour once the tourist tour is seen and HOST is granted (HOS-788 core case)', () => {
            // This is the exact scenario the ticket is about: a tourist who
            // already ran the tourist tour later publishes an accommodation.
            // The OLD 'first match wins forever' mechanic could never show
            // them the host tour, because the tourist tour (once it existed)
            // would have "claimed" them on the very first match.
            const hasSeen = seenTours(['web.tourist.welcome']);
            expect(
                getNextPendingWelcomeTour({ roles: ['USER', 'HOST'], hasSeen, page: 'dashboard' })
                    ?.id
            ).toBe('web.host.welcome');
        });

        it('returns undefined once every matching tour has been seen', () => {
            const hasSeen = seenTours(['web.tourist.welcome', 'web.host.welcome']);
            expect(
                getNextPendingWelcomeTour({ roles: ['USER', 'HOST'], hasSeen, page: 'dashboard' })
            ).toBeUndefined();
        });

        it('returns undefined for a guest, an empty role set, or a role with no tour', () => {
            expect(
                getNextPendingWelcomeTour({ roles: null, hasSeen: NEVER_SEEN, page: 'dashboard' })
            ).toBeUndefined();
            expect(
                getNextPendingWelcomeTour({ roles: [], hasSeen: NEVER_SEEN, page: 'dashboard' })
            ).toBeUndefined();
            expect(
                getNextPendingWelcomeTour({
                    roles: ['GUEST'],
                    hasSeen: NEVER_SEEN,
                    page: 'dashboard'
                })
            ).toBeUndefined();
        });

        it('resolves both tours for a multi-role user, one at a time, in priority order (HOS-788)', () => {
            // Mirrors the seeded 'host-venue@local.test' dual-role fixture
            // (HOST + a venue/experience verticals): both the host and venue
            // tours apply, and only one is handed out per call — the caller
            // (TourController) re-derives the next one once the first is
            // marked seen, chaining them instead of flattening both into a
            // single run.
            const roles = ['USER', 'HOST', 'VENUE_OWNER'];

            // The dashboard page chains its own tours (tourist -> host) and
            // stops: the venue tour belongs to `/mi-cuenta/comercio/`.
            const first = getNextPendingWelcomeTour({
                roles,
                hasSeen: NEVER_SEEN,
                page: 'dashboard'
            });
            expect(first?.id).toBe('web.tourist.welcome');

            const second = getNextPendingWelcomeTour({
                roles,
                hasSeen: seenTours(['web.tourist.welcome']),
                page: 'dashboard'
            });
            expect(second?.id).toBe('web.host.welcome');

            const dashboardDone = getNextPendingWelcomeTour({
                roles,
                hasSeen: seenTours(['web.tourist.welcome', 'web.host.welcome']),
                page: 'dashboard'
            });
            expect(dashboardDone).toBeUndefined();

            // The comercio page only ever offers the venue tour, regardless of
            // how many dashboard tours are still pending.
            const venue = getNextPendingWelcomeTour({
                roles,
                hasSeen: NEVER_SEEN,
                page: 'venue'
            });
            expect(venue?.id).toBe('web.venue.welcome');

            const none = getNextPendingWelcomeTour({
                roles,
                hasSeen: seenTours([
                    'web.tourist.welcome',
                    'web.host.welcome',
                    'web.venue.welcome'
                ]),
                page: 'venue'
            });
            expect(none).toBeUndefined();
        });

        it('never offers a venue tour on the dashboard page (HOS-1856)', () => {
            // The dashboard has only `greeting` + `comercio-listings`; starting
            // the venue tour there consumed it before the QR/listing steps.
            const hasSeen = seenTours(['web.tourist.welcome']);
            const dashboard = getNextPendingWelcomeTour({
                roles: ['USER', 'VENUE_OWNER'],
                hasSeen,
                page: 'dashboard'
            });
            expect(dashboard).toBeUndefined();

            const comercio = getNextPendingWelcomeTour({
                roles: ['USER', 'VENUE_OWNER'],
                hasSeen,
                page: 'venue'
            });
            expect(comercio?.id).toBe('web.venue.welcome');
        });

        it('never offers a dashboard tour on the comercio page (HOS-1856)', () => {
            const hasSeen = seenTours(['web.tourist.welcome']);
            expect(
                getNextPendingWelcomeTour({ roles: ['USER', 'HOST'], hasSeen, page: 'venue' })
            ).toBeUndefined();
        });

        it.each([
            { roles: ['VENUE_OWNER'], venue: 'web.venue.welcome', experience: undefined },
            { roles: ['EXPERIENCE_OWNER'], venue: undefined, experience: 'web.experience.welcome' },
            {
                roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
                venue: 'web.venue.welcome',
                experience: 'web.experience.welcome'
            }
        ])('selects independently on the venue and experience pages for $roles', ({
            roles,
            venue,
            experience
        }) => {
            expect(
                getNextPendingWelcomeTour({ roles, hasSeen: NEVER_SEEN, page: 'venue' })?.id
            ).toBe(venue);
            expect(
                getNextPendingWelcomeTour({ roles, hasSeen: NEVER_SEEN, page: 'experience' })?.id
            ).toBe(experience);
        });

        it('does not start the other vertical tour when the current page tour is seen', () => {
            expect(
                getNextPendingWelcomeTour({
                    roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
                    hasSeen: seenTours(['web.venue.welcome']),
                    page: 'venue'
                })
            ).toBeUndefined();
        });
    });

    describe('WEB_TOURS content', () => {
        it.each([
            ['es', /experiencia/i, /comercio|\blocal\b|comer y salir/i],
            ['en', /experience/i, /venue|eat and go out/i],
            ['pt', /experiência/i, /comércio|\blocal\b|comer e sair/i]
        ] as const)('uses experience language in every %s tour step', (locale, expected, forbidden) => {
            const t = createT(locale);
            const tour = getNextPendingWelcomeTour({
                roles: ['VENUE_OWNER', 'EXPERIENCE_OWNER'],
                hasSeen: NEVER_SEEN,
                page: 'experience'
            });
            expect(tour?.steps).toHaveLength(4);
            for (const { title, body } of tour?.steps ?? []) {
                for (const key of [title, body]) {
                    const copy = t(key, key);
                    expect(copy).not.toBe(key);
                    expect(copy).toMatch(expected);
                    expect(copy).not.toMatch(forbidden);
                }
            }
        });

        it('keeps DOM selectors aligned with account navigation tour targets for every tour', () => {
            const targetsById: Record<string, readonly string[]> = {
                'web.tourist.welcome': [
                    'center',
                    '[data-tour="favorites"]',
                    '[data-tour="alerts"]',
                    '[data-tour="reviews"]',
                    '[data-tour="inbox"]',
                    '[data-tour="profile"]'
                ],
                'web.host.welcome': [
                    'center',
                    '[data-tour="properties"]',
                    '[data-tour="host-dashboard"]',
                    '[data-tour="messages"]',
                    '[data-tour="promotions"]'
                ],
                'web.venue.welcome': [
                    'center',
                    '[data-tour="comercio-listings-venue"]',
                    '[data-tour="listings"]',
                    '[data-tour="venue-qr"]',
                    '[data-tour="listing-views"]'
                ],
                'web.experience.welcome': [
                    'center',
                    '[data-tour="comercio-listings-experience"]',
                    '[data-tour="listings"]',
                    '[data-tour="listing-views"]'
                ],
                'web.editor.welcome': [
                    'center',
                    '[data-tour="my-posts"]',
                    '[data-tour="my-events"]'
                ],
                'web.sponsor.welcome': ['center']
            };

            for (const tour of WEB_TOURS) {
                expect(tour.steps.map((step) => step.target)).toEqual(targetsById[tour.id]);
            }
        });

        it('never repeats the profile step outside the tourist tour (HOS-788 dedup rule)', () => {
            // The ticket is explicit: a step that moves into the tourist tour
            // must be removed from the role-specific tours, not duplicated.
            for (const tour of WEB_TOURS) {
                if (tour.id === 'web.tourist.welcome') continue;
                expect(tour.steps.some((step) => step.id === 'profile')).toBe(false);
            }
        });

        it('every tour declares at least one step', () => {
            for (const tour of WEB_TOURS) {
                expect(tour.steps.length).toBeGreaterThan(0);
            }
        });

        it('declares the account page each tour runs on (HOS-1856)', () => {
            const pageById: Record<string, string> = {
                'web.tourist.welcome': 'dashboard',
                'web.host.welcome': 'dashboard',
                'web.venue.welcome': 'venue',
                'web.experience.welcome': 'experience',
                'web.editor.welcome': 'dashboard',
                'web.sponsor.welcome': 'dashboard'
            };

            for (const tour of WEB_TOURS) {
                expect(tour.page).toBe(pageById[tour.id]);
            }
        });
    });
});
