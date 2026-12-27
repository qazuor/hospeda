/**
 * HOS-3937 / AC-F1-8.8 — the name of every entity list must match the query
 * key its mutations invalidate.
 *
 * ---------------------------------------------------------------------------
 * THE FAILURE THIS GUARD EXISTS FOR
 * ---------------------------------------------------------------------------
 * `EntityListPage` keys its list query on `config.name`
 * (`useEntityQuery(config.name, ...)` → `[name, 'list', filters]`), while each
 * feature's mutation hooks invalidate through its own key factory
 * (`factory.lists()` → `[factoryRoot, 'list']`). When the two roots diverge,
 * the mutation invalidates a cache the list never reads: the change is saved,
 * the API returns it, and the list keeps showing the old rows until a manual
 * reload. Three lists had drifted exactly that way (event locations, event
 * organizers, user moderation tags).
 *
 * ---------------------------------------------------------------------------
 * WHY A GUARD
 * ---------------------------------------------------------------------------
 * Both halves are ordinary module exports, so the guard imports the real
 * configs and the real key factories and compares the roots — it never parses
 * source text, so a rename that breaks one side cannot pass silently.
 *
 * Included here are every entity list built on `createEntityListPage` whose
 * mutations invalidate through an importable artifact:
 *   - a directly exported `*QueryKeys` factory, or
 *   - the `queryKeys` object returned by `createEntityHooks` /
 *     `createListingEntityHooks` (venues, experiences).
 *
 * Lists whose mutations live in the same file that defines the list key
 * (faqs, owner-promotions, qr-codes, cron-jobs) and read-only lists with no
 * mutations at all (app-logs, audit-logs, mcp-activity) cannot diverge this
 * way and are out of scope. `me-accommodations` is also out of scope, but NOT
 * because it is read-only: editing or creating an accommodation from it
 * invalidates `accommodations`, never `me-accommodations`, so its rows can go
 * stale for up to a minute (HOS-3937 review). The screen is deleted by another
 * sheet, so guarding it here would guard a corpse. `moderation-terms` is also
 * out of scope today: its hooks are produced by `createEntityHooks` but the
 * module never re-exports the factory's `queryKeys`, so the guard would have
 * to read source text to reach it.
 */

import { describe, expect, it } from 'vitest';
import { accommodationsConfig } from '../../src/features/accommodations/config/accommodations.config';
import { accommodationQueryKeys } from '../../src/features/accommodations/hooks/accommodationQueryKeys';
import { amenitiesConfig } from '../../src/features/amenities/config/amenities.config';
import { amenityQueryKeys } from '../../src/features/amenities/hooks/useAmenityQuery';
import { attractionsConfig } from '../../src/features/attractions/config/attractions.config';
import { attractionQueryKeys } from '../../src/features/attractions/hooks/useAttractionQuery';
import { destinationsConfig } from '../../src/features/destinations/config/destinations.config';
import { destinationQueryKeys } from '../../src/features/destinations/hooks/useDestinationQuery';
import { eventLocationsConfig } from '../../src/features/event-locations/config/event-locations.config';
import { eventLocationQueryKeys } from '../../src/features/event-locations/hooks/useEventLocationQuery';
import { eventOrganizersConfig } from '../../src/features/event-organizers/config/event-organizers.config';
import { eventOrganizerQueryKeys } from '../../src/features/event-organizers/hooks/useEventOrganizerQuery';
import { eventsConfig } from '../../src/features/events/config/events.config';
import { eventQueryKeys } from '../../src/features/events/hooks/useEventQuery';
import { experienceListConfig } from '../../src/features/experience/config/experience.config';
import { experienceHooks } from '../../src/features/experience/hooks/useExperienceQuery';
import { featuresConfig } from '../../src/features/features/config/features.config';
import { featureQueryKeys } from '../../src/features/features/hooks/useFeatureQuery';
import { hostTradesConfig } from '../../src/features/host-trades/config/host-trades.config';
import { hostTradeQueryKeys } from '../../src/features/host-trades/hooks/useHostTradeQuery';
import { partnersConfig } from '../../src/features/partners/config/partners.config';
import { partnerQueryKeys } from '../../src/features/partners/hooks/usePartnerQuery';
import { pointOfInterestConfig } from '../../src/features/points-of-interest/config/points-of-interest.config';
import { pointOfInterestQueryKeys } from '../../src/features/points-of-interest/hooks/usePointOfInterestQuery';
import { postsConfig } from '../../src/features/posts/config/posts.config';
import { postQueryKeys } from '../../src/features/posts/hooks/usePostQuery';
import { sponsorsConfig } from '../../src/features/sponsors/config/sponsors.config';
import { sponsorQueryKeys } from '../../src/features/sponsors/hooks/useSponsorQuery';
import { internalTagsConfig } from '../../src/features/tags/internal/config/internal-tags.config';
import { postTagsConfig } from '../../src/features/tags/post-tags/config/post-tags.config';
import { userModerationTagsConfig } from '../../src/features/tags/user-moderation/config/user-moderation-tags.config';
import { usersConfig } from '../../src/features/users/config/users.config';
import { userQueryKeys } from '../../src/features/users/hooks/useUserQuery';
import { venueListConfig } from '../../src/features/venue/config/venue.config';
import { venueHooks } from '../../src/features/venue/hooks/useVenueQuery';
import { internalTagQueryKeys } from '../../src/hooks/use-internal-tags';
import { postTagQueryKeys } from '../../src/hooks/use-post-tags';
import { userTagModerationQueryKeys } from '../../src/hooks/use-user-tag-moderation';

/**
 * One row per entity list: the config the list page reads its name from, and
 * the key factory the mutations invalidate with. `factoryRoot` is the real
 * root the mutations pass to `invalidateQueries` (`factory.all[0]`).
 */
const PAIRS: ReadonlyArray<{
    readonly list: string;
    readonly configName: string;
    readonly factoryRoot: string;
}> = [
    {
        list: 'accommodations',
        configName: accommodationsConfig.name,
        factoryRoot: accommodationQueryKeys.all[0]
    },
    {
        list: 'amenities',
        configName: amenitiesConfig.name,
        factoryRoot: amenityQueryKeys.all[0]
    },
    {
        list: 'attractions',
        configName: attractionsConfig.name,
        factoryRoot: attractionQueryKeys.all[0]
    },
    {
        list: 'destinations',
        configName: destinationsConfig.name,
        factoryRoot: destinationQueryKeys.all[0]
    },
    {
        list: 'event-locations',
        configName: eventLocationsConfig.name,
        factoryRoot: eventLocationQueryKeys.all[0]
    },
    {
        list: 'event-organizers',
        configName: eventOrganizersConfig.name,
        factoryRoot: eventOrganizerQueryKeys.all[0]
    },
    {
        list: 'events',
        configName: eventsConfig.name,
        factoryRoot: eventQueryKeys.all[0]
    },
    {
        list: 'experiences',
        configName: experienceListConfig.name,
        factoryRoot: experienceHooks.queryKeys.all[0]
    },
    {
        list: 'features',
        configName: featuresConfig.name,
        factoryRoot: featureQueryKeys.all[0]
    },
    {
        list: 'host-trades',
        configName: hostTradesConfig.name,
        factoryRoot: hostTradeQueryKeys.all[0]
    },
    {
        list: 'internal-tags',
        configName: internalTagsConfig.name,
        factoryRoot: internalTagQueryKeys.all[0]
    },
    {
        list: 'partners',
        configName: partnersConfig.name,
        factoryRoot: partnerQueryKeys.all[0]
    },
    {
        list: 'points-of-interest',
        configName: pointOfInterestConfig.name,
        factoryRoot: pointOfInterestQueryKeys.all[0]
    },
    {
        list: 'post-tags',
        configName: postTagsConfig.name,
        factoryRoot: postTagQueryKeys.all[0]
    },
    {
        list: 'posts',
        configName: postsConfig.name,
        factoryRoot: postQueryKeys.all[0]
    },
    {
        list: 'sponsors',
        configName: sponsorsConfig.name,
        factoryRoot: sponsorQueryKeys.all[0]
    },
    {
        list: 'user-moderation-tags',
        configName: userModerationTagsConfig.name,
        factoryRoot: userTagModerationQueryKeys.all[0]
    },
    {
        list: 'users',
        configName: usersConfig.name,
        factoryRoot: userQueryKeys.all[0]
    },
    {
        list: 'venues',
        configName: venueListConfig.name,
        factoryRoot: venueHooks.queryKeys.all[0]
    }
];

describe('list-query-keys guard (HOS-3937)', () => {
    it('every entity list name matches the root its mutations invalidate', () => {
        const drifted = PAIRS.filter(({ configName, factoryRoot }) => configName !== factoryRoot);
        expect(
            drifted.map(({ list, configName, factoryRoot }) => ({ list, configName, factoryRoot }))
        ).toEqual([]);
    });

    it('the mutations invalidate the same hierarchy the list query uses', () => {
        for (const { list, configName, factoryRoot } of PAIRS) {
            // `useEntityQuery(config.name)` keys the list as
            // `[name, 'list', filters]`; `factory.lists()` invalidates
            // `[factoryRoot, 'list']`. Matching roots make the invalidation
            // hit the list query for every filter set.
            expect(factoryRoot, `list ${list}`).toBe(configName);
        }
    });

    it('covers the partner presence moderation list refresh (HOS-3937)', () => {
        // The partner list is `['partners', 'list', filters]`; the presence
        // moderation mutation invalidates `partnerQueryKeys.lists()`. That the
        // invalidation actually FIRES when the mutation runs is proven
        // behaviorally in `partner-presence-invalidation.test.tsx` (review
        // round 2): a constant comparison survives deleting the call.
        expect(partnerQueryKeys.lists()[0]).toBe(partnersConfig.name);
        expect(partnerQueryKeys.lists()[1]).toBe('list');
    });
});
