/**
 * @file tours.ts
 * @description Web welcome tour configurations, one per audience (tourist,
 * host, venue owner, experience owner, editor, sponsor).
 *
 * These are the web-specific equivalents of the admin's tour configs
 * (apps/admin/src/config/ia/tours.ts). They define different DOM selectors
 * because the web layout is different from the admin panel.
 */

import { canAccessPublisherArea } from '@/lib/account/publisher-access';

export interface TourStepConfig {
    readonly id: string;
    readonly target: string;
    readonly title: string;
    readonly body: string;
    /** Copy for accounts that receive venue or experience enquiries. */
    readonly ownerBody?: string;
    /**
     * HOS-2073: alternative body used when `anchor` is absent from the DOM. Lets
     * a step stop naming a feature the viewer does not have (e.g. the menu for a
     * nightlife-only owner), decided by the same server-placed anchor that drops
     * the dependent step (`venue-qr`).
     */
    readonly bodyWhenAnchorAbsent?: {
        readonly anchor: string;
        readonly body: string;
    };
    readonly side?: 'top' | 'right' | 'bottom' | 'left';
    readonly align?: 'start' | 'center' | 'end';
}

/**
 * HOS-1856: the account page a tour belongs to. A tour's steps live on ONE
 * page, so a controller mounted on a different page must not consume it. Before
 * this field existed, `/mi-cuenta/` ran `web.venue.welcome` with only the two
 * steps present in the dashboard and marked it seen, so the venue owner never
 * reached its `/mi-cuenta/comercio/` steps.
 *
 * - `dashboard` — `/{lang}/mi-cuenta/`
 * - `venue` and `experience` — `/{lang}/mi-cuenta/comercio/?vertical=…`
 */
export type TourPage = 'dashboard' | 'venue' | 'experience';

/** Selects enquiry copy using the same effective-permission policy as the dashboard. */
export function resolveTourStepBody({
    step,
    permissions
}: {
    readonly step: TourStepConfig;
    readonly permissions: readonly string[];
}): string {
    return step.ownerBody && canAccessPublisherArea({ area: 'venueOrExperience', permissions })
        ? step.ownerBody
        : step.body;
}

export interface TourConfig {
    readonly id: string;
    readonly version: number;
    readonly roles: ReadonlyArray<string>;
    readonly trigger: 'auto-first-visit';
    /** The page this tour's steps live on (HOS-1856). */
    readonly page: TourPage;
    readonly steps: ReadonlyArray<TourStepConfig>;
}

/**
 * HOS-788: `WEB_TOURS`' declared order is now a real PRIORITY, not just a
 * multi-hat tie-break (see `getWelcomeToursForRoles` / `getNextPendingWelcomeTour`
 * below) — it decides which tour runs first when several are pending at once.
 *
 * `web.tourist.welcome` is deliberately first: it is the ONE tour every
 * account qualifies for (its `roles` is `['USER']`, and every role set on the
 * platform is built on top of `USER`), and it is the reason this file exists
 * at all — a freshly-registered account held no role any tour recognized, so
 * nobody ever saw a first-run tour (HOS-788). It teaches the generic account
 * shell (profile, favorites, alerts, reviews, inbox) that every specialized
 * tour below assumes already makes sense to the viewer, so it must run before
 * any of them, never after.
 *
 * The role-specific tours that follow are ordered by how they were rolled out
 * (host first, then the two venue/experience verticals split out of the old shared
 * two-vertical tour by HOS-788, then editor, then sponsor) — there is no
 * product reason to prefer one business hat's tour over another's, so ANY
 * stable order is fine here; this one is just the one that needed the least
 * churn to existing tests.
 */
export const WEB_TOURS: ReadonlyArray<TourConfig> = [
    {
        id: 'web.tourist.welcome',
        version: 1,
        // HOS-788: every role set includes USER (it is the base hat granted
        // at signup and never removed), so this is the one tour every account
        // is eligible for. It is the fix for the reported bug: a brand-new
        // signup used to match NO tour at all.
        roles: ['USER'],
        trigger: 'auto-first-visit',
        page: 'dashboard',
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: 'account.welcomeTour.greetingTourist.title',
                body: 'account.welcomeTour.greetingTourist.body',
                side: 'bottom',
                align: 'center'
            },
            {
                id: 'favorites',
                target: '[data-tour="favorites"]',
                title: 'account.welcomeTour.favorites.title',
                body: 'account.welcomeTour.favorites.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'alerts',
                target: '[data-tour="alerts"]',
                title: 'account.welcomeTour.alerts.title',
                body: 'account.welcomeTour.alerts.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'reviews',
                target: '[data-tour="reviews"]',
                title: 'account.welcomeTour.reviews.title',
                body: 'account.welcomeTour.reviews.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'inbox',
                target: '[data-tour="inbox"]',
                title: 'account.welcomeTour.inbox.title',
                body: 'account.welcomeTour.inbox.body',
                ownerBody: 'account.welcomeTour.inbox.ownerBody',
                side: 'right',
                align: 'start'
            },
            {
                id: 'profile',
                target: '[data-tour="profile"]',
                title: 'account.welcomeTour.profile.title',
                body: 'account.welcomeTour.profile.body',
                side: 'right',
                align: 'start'
            }
        ]
    },
    {
        id: 'web.host.welcome',
        version: 2,
        // HOS-788: EDITOR moved to its own `web.editor.welcome` — an editor is
        // not a host, and these steps talk exclusively about publishing a
        // property. `profile` was dropped (HOS-788): it now lives in
        // `web.tourist.welcome`, which every HOST also qualifies for and sees
        // first.
        roles: ['HOST', 'ADMIN', 'SUPER_ADMIN', 'CLIENT_MANAGER'],
        trigger: 'auto-first-visit',
        page: 'dashboard',
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: 'account.welcomeTour.greetingHost.title',
                body: 'account.welcomeTour.greetingHost.body',
                side: 'bottom',
                align: 'center'
            },
            {
                id: 'properties',
                target: '[data-tour="properties"]',
                title: 'account.welcomeTour.properties.title',
                body: 'account.welcomeTour.properties.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'host-dashboard',
                target: '[data-tour="host-dashboard"]',
                title: 'account.welcomeTour.hostDashboard.title',
                body: 'account.welcomeTour.hostDashboard.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'messages',
                target: '[data-tour="messages"]',
                title: 'account.welcomeTour.messages.title',
                body: 'account.welcomeTour.messages.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'promotions',
                target: '[data-tour="promotions"]',
                title: 'account.welcomeTour.promotions.title',
                body: 'account.welcomeTour.promotions.body',
                side: 'right',
                align: 'start'
            }
        ]
    },
    {
        id: 'web.venue.welcome',
        version: 1,
        // HOS-788: each welcome tour is gated by its own vertical owner role.
        // A venue owner does not acquire the experience tour.
        roles: ['VENUE_OWNER'],
        trigger: 'auto-first-visit',
        page: 'venue',
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: 'account.welcomeTour.greetingVenue.title',
                body: 'account.welcomeTour.greetingVenue.body',
                side: 'bottom',
                align: 'center'
            },
            {
                id: 'comercio-listings',
                target: '[data-tour="comercio-listings-venue"]',
                title: 'account.welcomeTour.listing.title',
                body: 'account.welcomeTour.listingVenue.body',
                bodyWhenAnchorAbsent: {
                    anchor: '[data-tour="venue-qr"]',
                    body: 'account.welcomeTour.listingVenueNoMenu.body'
                },
                side: 'right',
                align: 'start'
            },
            {
                id: 'listings',
                target: '[data-tour="listings"]',
                title: 'account.welcomeTour.myListings.title',
                body: 'account.welcomeTour.myListings.body',
                side: 'top',
                align: 'start'
            },
            {
                id: 'venue-qr',
                target: '[data-tour="venue-qr"]',
                title: 'account.welcomeTour.venueQr.title',
                body: 'account.welcomeTour.venueQr.body',
                side: 'top',
                align: 'start'
            },
            {
                id: 'listing-views',
                target: '[data-tour="listing-views"]',
                title: 'account.welcomeTour.listingViews.title',
                body: 'account.welcomeTour.listingViews.body',
                side: 'top',
                align: 'start'
            }
        ]
    },
    {
        id: 'web.experience.welcome',
        version: 1,
        // HOS-788: split out of the old shared two-vertical tour, same
        // reasoning as `web.venue.welcome` above — gated on
        // `EXPERIENCE_OWNER` only, so venue owners do not see this tour.
        //
        // No experience-exclusive step: `ExperienceCertificatePanel`
        // (`ListingActions.client.tsx`) is real and experience-only,
        // but it only mounts once a listing reaches the `published` state —
        // never guaranteed on a brand-new EXPERIENCE_OWNER's first visit,
        // which is exactly when this tour runs. Anchoring a step to it would
        // sometimes point at nothing, so this tour stays on the same
        // guaranteed-present venue/experience elements the venue tour also uses,
        // minus the venue-only QR step.
        roles: ['EXPERIENCE_OWNER'],
        trigger: 'auto-first-visit',
        page: 'experience',
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: 'account.welcomeTour.greetingExperience.title',
                body: 'account.welcomeTour.greetingExperience.body',
                side: 'bottom',
                align: 'center'
            },
            {
                id: 'comercio-listings',
                target: '[data-tour="comercio-listings-experience"]',
                title: 'account.welcomeTour.listingExperience.title',
                body: 'account.welcomeTour.listingExperience.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'listings',
                target: '[data-tour="listings"]',
                title: 'account.welcomeTour.myExperiences.title',
                body: 'account.welcomeTour.myExperiences.body',
                side: 'top',
                align: 'start'
            },
            {
                id: 'listing-views',
                target: '[data-tour="listing-views"]',
                title: 'account.welcomeTour.experienceViews.title',
                body: 'account.welcomeTour.experienceViews.body',
                side: 'top',
                align: 'start'
            }
        ]
    },
    {
        id: 'web.editor.welcome',
        version: 1,
        // HOS-788: split out of `web.host.welcome` — an editor publishes
        // posts/events, not accommodations, so the host tour's steps never
        // applied to them. `myPosts`/`myEvents` are independently gated
        // (`POST_CREATE`/`EVENT_CREATE`, see `src/config/navigation.ts`), so a
        // seeded `editor@local.test` account (which holds both) sees both
        // steps; a hypothetical editor with only one would still see the tour
        // start, and driver.js simply cannot highlight the missing step's
        // element — same structural risk every other tour here already
        // accepts for a mid-flight permission change.
        roles: ['EDITOR'],
        trigger: 'auto-first-visit',
        page: 'dashboard',
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: 'account.welcomeTour.greetingEditor.title',
                body: 'account.welcomeTour.greetingEditor.body',
                side: 'bottom',
                align: 'center'
            },
            {
                id: 'my-posts',
                target: '[data-tour="my-posts"]',
                title: 'account.welcomeTour.myPosts.title',
                body: 'account.welcomeTour.myPosts.body',
                side: 'right',
                align: 'start'
            },
            {
                id: 'my-events',
                target: '[data-tour="my-events"]',
                title: 'account.welcomeTour.myEvents.title',
                body: 'account.welcomeTour.myEvents.body',
                side: 'right',
                align: 'start'
            }
        ]
    },
    {
        id: 'web.sponsor.welcome',
        version: 1,
        // HOS-788: SPONSOR is the one role with NO self-service surface in
        // the web app at all — post-sponsorship management
        // (`POST_SPONSORSHIP_*` permissions) is admin-only today, and the
        // "Sumate como aliado" sponsor discovery-door option
        // (`src/config/discovery-doors.ts`) is explicitly a lead-only flow
        // with no `manageHref` and no `acquiredPermission`, so it never
        // reflects an already-approved sponsor either. There is honestly
        // nothing role-specific to point a step at, so this tour is a single
        // greeting acknowledging the sponsor hat and pointing them at the
        // team for anything sponsorship-related — a short, honest tour
        // instead of one that highlights an element that does not exist.
        roles: ['SPONSOR'],
        trigger: 'auto-first-visit',
        page: 'dashboard',
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: 'account.welcomeTour.greetingSponsor.title',
                body: 'account.welcomeTour.greetingSponsor.body',
                side: 'bottom',
                align: 'center'
            }
        ]
    }
];

/**
 * Resolves every auto-first-visit welcome tour whose audience intersects a
 * user's role set, in `WEB_TOURS`' declared (priority) order.
 *
 * HOS-788: renamed and pluralized from the old `getWelcomeTourForRoles`,
 * which returned only the FIRST match and so could only ever hand a
 * multi-hat user ONE tour, ever — a tourist who later became a host never
 * saw the host tour, because the tourist tour (once it existed) had already
 * "claimed" them. Callers that need to know what to show RIGHT NOW should
 * use `getNextPendingWelcomeTour` instead, which additionally filters out
 * whatever the user has already seen.
 *
 * @param params - `{ roles }` (RO-RO): every role the user holds. Empty or
 *   `null` (guest / unresolved) yields no tours.
 * @returns Every matching tour config, in priority order. Empty when none
 *   apply.
 */
export function getWelcomeToursForRoles({
    roles
}: {
    readonly roles: readonly string[] | null;
}): TourConfig[] {
    if (!roles || roles.length === 0) return [];
    return WEB_TOURS.filter(
        (tour) =>
            tour.trigger === 'auto-first-visit' &&
            tour.roles.some((tourRole) => roles.includes(tourRole))
    );
}

/**
 * Resolves the ONE welcome tour that should run right now for a user: the
 * highest-priority tour (per `WEB_TOURS`' declared order) among the ones
 * their role set matches that they have NOT already seen.
 *
 * HOS-788 design decision — chained, one at a time, not all-at-once: this
 * function deliberately returns a single tour rather than the whole pending
 * list. Every consumer (`TourController`, `DashboardController`) recomputes
 * it on every render, and `hasSeen`'s identity changes the moment
 * `useTourState().markSeen` records a tour as seen — so the moment ONE tour
 * completes (or is skipped) and `WEB_TOURS` still holds a later match that is
 * still unseen, this function starts returning THAT tour on the very next
 * render, and `TourController` launches it automatically. A user with several
 * pending tours (e.g. the seeded `host-venue@local.test` dual-role
 * fixture, or anybody who held multiple roles before this feature shipped)
 * therefore sees them run back-to-back, each ending with its own "Finalizar"
 * click, rather than ten steps flattened into one mega-tour — and rather
 * than needing a page reload between them, since nothing here depends on a
 * fresh mount. Skipping one tour only marks THAT one seen; it does not
 * suppress the rest, which is deliberate: "I don't need to see this one in
 * detail" is not the same statement as "never show me anything again".
 *
 * HOS-1856: `page` narrows the candidates to the tours whose steps live on the
 * page the controller is mounted on. Priority and HOS-788 chaining are
 * preserved WITHIN that page: the same priority order, one unseen tour per
 * call, and the next one surfaces after `markSeen`.
 *
 * @param params - `{ roles, hasSeen, page }` (RO-RO): every role the user
 *   holds, the `hasSeen` predicate from `useTourState()`, and the page the
 *   controller is mounted on.
 * @returns The next tour to run on that page, or `undefined` when every
 *   matching tour has already been seen (or none match at all).
 */
export function getNextPendingWelcomeTour({
    roles,
    hasSeen,
    page
}: {
    readonly roles: readonly string[] | null;
    readonly hasSeen: (input: { tourId: string; version: number }) => boolean;
    readonly page: TourPage;
}): TourConfig | undefined {
    return getWelcomeToursForRoles({ roles })
        .filter((tour) => tour.page === page)
        .find((tour) => !hasSeen({ tourId: tour.id, version: tour.version }));
}
