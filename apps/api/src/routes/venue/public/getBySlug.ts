/**
 * Public get venue listing by slug endpoint (T-042)
 * Returns a single venue listing projected through VenuePublicSchema.
 * Returns null (404) when the listing is not found or not publicly visible.
 */

import { addonInstanceModel } from '@repo/db';
import { isVenueEventLive, type Venue, VenuePublicSchema, VerticalEnum } from '@repo/schemas';
import {
    getVenueDailySpecials,
    getVenueEvents,
    getVenueMenu,
    resolveVenuePublicWhatsapp,
    ServiceError,
    VenueService
} from '@repo/service-core';
import type { RehydratedEffectiveSet } from '@repo/verticals';
import type { Context } from 'hono';
import { z } from 'zod';
import { getTodayInMarketTimezone } from '../../../services/calendar-sync/date-range';
import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { getActorFromContext } from '../../../utils/actor';
import { fetchVenueAmenities, fetchVenueFeatures } from '../../../utils/listing-catalog-relations';
import { withPublicVisibleFaqs } from '../../../utils/listing-faq-visibility';
import { resolvePublicListingHostedVideo } from '../../../utils/listing-video/public-hosted-video';
import { apiLogger } from '../../../utils/logger';
import { projectPublicListings } from '../../../utils/public-listing-projector';
import { createPublicRoute } from '../../../utils/route-factory';
import { resolvePublicEventsIsFeatured } from '../../../utils/venue-event-featured';
import { withReservationsSwitch } from '../../../utils/venue-reservations-switch';

const venueService = new VenueService({ logger: apiLogger });

/**
 * GET /api/v1/public/venues/slug/:slug
 * Get venue listing by slug — Public endpoint.
 *
 * Delegates to VenueService.getBySlug (inherited from BaseCrudService
 * via getByField('slug', ...)). Returns null when the slug resolves to no
 * visible listing.
 */
export const publicGetVenueBySlugRoute = createPublicRoute({
    method: 'get',
    path: '/slug/{slug}',
    summary: 'Get venue listing by slug',
    description: 'Retrieves a venue listing by its URL-friendly slug',
    tags: ['Venue'],
    requestParams: {
        slug: z.string().min(1).max(255)
    },
    responseSchema: VenuePublicSchema.nullable(),
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const result = await venueService.getBySlug(actor, params.slug as string);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const venue = result.data;
        if (!venue) {
            return null;
        }

        return buildPublicVenueDetail({
            venue,
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});

/**
 * Builds the public detail payload of one venue: relations, owner-effective
 * gating and derived fields. The caller has already decided the listing may be
 * read. Shared by this public route and the preview link read (HOS-354), so both
 * show the same thing.
 *
 * @param args.venue - The listing row as the service returned it.
 * @param args.onEffectiveSetFailure - Called when the owner's grants cannot be read.
 * @param args.previewSet - Only the preview of a DRAFT passes it; see `readOwnerEffectiveSets`.
 */
export async function buildPublicVenueDetail(args: {
    readonly venue: Venue;
    readonly onEffectiveSetFailure: () => void;
    readonly previewSet?: RehydratedEffectiveSet;
}) {
    const { venue } = args;
    // HOS-1072: the amenities and features the owner ticked. The service
    // loads the junction rows but not the catalog behind them, so the slug
    // (the i18n key) and the icon are fetched here — same reason and same
    // shape as the accommodation route's own `fetchAmenities`/`fetchFeatures`.
    //
    // Emitted as `undefined` when empty rather than `[]`: the detail page
    // renders nothing for either, and an empty array on the wire would read
    // as "loaded, and there are none" from a payload that never joined.
    //
    // HOS-895 PR2: the structured carta and the uploaded photo/PDF are read
    // in the same parallel batch, and gated by a live check that reads the
    // owner's CURRENT venue subscription, not whatever plan was active
    // when the carta was typed or the file was uploaded. See the resolver's
    // own doc for why this is a live read rather than a synced column.
    //
    // FIVE gated features now hang off this page — the carta (HOS-895), the
    // per-dish photos (HOS-1045), the menú del día (HOS-1041), the venue
    // agenda (HOS-1042) and the carta's translations (HOS-1043) — and they
    // take the plan's whole entitlement SET in ONE resolver call.
    // Per-feature calls would multiply a three-query lookup by five AND
    // would let the answers come from different reads of the same
    // subscription if a plan change landed between them:
    // a page showing one paid feature and withholding another, for no
    // reason a reader could see. The nesting HOS-1045 warns about (a dish
    // photo surviving a carta that was withheld) is impossible here for the
    // same reason — one lookup, one instant.
    //
    // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`,
    // the same accessor the protected menu routes use.
    const model = (venueService as unknown as { model: Parameters<typeof getVenueMenu>[0] }).model;

    // HOS-1041: the menú del día joins the same parallel batch, read with
    // `validOn` set to TODAY. That argument is the entire expiry mechanism
    // — a special whose window has passed is filtered out in SQL on this
    // very read, so no cron ever runs and there is no state to be behind
    // on. It is resolved in the AR MARKET timezone, not UTC: at 21:00 in
    // Concepción del Uruguay the UTC day has already rolled over, and a UTC
    // "today" would retire the dish of the day in the middle of dinner
    // service.
    //
    // The cache TTL (global cache middleware, plus the edge rule) therefore bounds how long a just-lapsed
    // special can survive at the edge. Five minutes past midnight is an
    // acceptable tail for a feature whose alternative was "until the owner
    // remembers"; if it ever stops being acceptable, the fix is the cache
    // tag, not a job.
    const today = getTodayInMarketTimezone();

    // ONE entitlement resolution for all THREE gated features. Each of the
    // three arrived with its own boolean resolver call; kept that way this
    // batch would issue nine billing queries per public render instead of
    // three, and — worse — the three answers could come from different
    // reads of the same subscription if a plan change landed mid-render,
    // publishing one paid feature while withholding another for no reason a
    // reader could see. See `resolveOwnerVenuePlanEntitlements`.
    // HOS-3066: the own MP4, owner-derived and fail-closed, read in the same batch.
    const [
        amenitiesData,
        featuresData,
        menuResult,
        eventsResult,
        dailySpecialsResult,
        hostedVideo
    ] = await Promise.all([
        fetchVenueAmenities(venue.id),
        fetchVenueFeatures(venue.id),
        getVenueMenu(model, { venueId: venue.id }),
        getVenueEvents(model, { venueId: venue.id }),
        getVenueDailySpecials(model, { venueId: venue.id, validOn: today }),
        resolvePublicListingHostedVideo({
            vertical: VerticalEnum.VENUE,
            listingId: venue.id,
            ownerId: venue.ownerId
        })
    ]);
    // HOS-2254: a one-off event that already ended is not published. The
    // filter lives here, in the API, so the payload never carries stale
    // events and the page stays session-blind and presentational. "Past" is
    // `isVenueEventPast` (venue zone, `once` only), the single definition
    // also used by the owner read and the cleanup cron. Like the daily menu,
    // an event that ends while a copy is cached can survive at the edge until
    // the cache TTL; no job is needed.
    const now = new Date();
    const liveVenueEvents = eventsResult.error
        ? undefined
        : eventsResult.data.events.filter((event) => isVenueEventLive({ event, now }));
    // HOS-2279: each event inherits the venue's featured state (computed, never stored).
    // HOS-2288: a live featured-event add-on boosts ONE event. One query per
    // venue, skipped when the venue is already featured (every event is) or
    // has no live event. A failed read degrades to "no boost", never to a 500.
    const venueFeatured = resolvePublicIsFeatured(venue);
    let boostedEventIds: ReadonlySet<string> = new Set();
    if (liveVenueEvents?.length && !venueFeatured) {
        try {
            boostedEventIds = new Set(
                await addonInstanceModel.findActiveEventBoosts({
                    eventIds: liveVenueEvents.map((event) => event.id),
                    now
                })
            );
        } catch (error) {
            apiLogger.warn(
                { error, venueId: venue.id },
                'Featured-event boost lookup failed; serving the agenda without boosts'
            );
        }
    }
    const activeVenueEvents = liveVenueEvents
        ? resolvePublicEventsIsFeatured({
              events: liveVenueEvents,
              venueFeatured,
              boostedEventIds,
              now
          })
        : undefined;

    const [projected] = await withReservationsSwitch({
        items: await projectPublicListings({
            vertical: 'venue',
            onEffectiveSetFailure: args.onEffectiveSetFailure,
            previewSet: args.previewSet,
            listings: [
                {
                    ...withPublicVisibleFaqs(venue),
                    // HOS-1286: PUBLIC tier derives `isFeatured` from `featuredByEntitlement`.
                    isFeatured: resolvePublicIsFeatured(venue),
                    // HOS-2709: the WhatsApp block is a number-free marker, whatever
                    // the stored visibility; `contactInfo` is still narrowed by the
                    // schema and never names the number.
                    whatsapp: resolveVenuePublicWhatsapp({ contactInfo: venue.contactInfo }),
                    amenities: amenitiesData.length > 0 ? amenitiesData : undefined,
                    features: featuresData.length > 0 ? featuresData : undefined,
                    menuSections:
                        menuResult.error || menuResult.data.sections.length === 0
                            ? undefined
                            : menuResult.data.sections,
                    menuFileUrl: venue.menuFileUrl,
                    menuFileKind: venue.menuFileKind,
                    venueEvents: activeVenueEvents?.length ? activeVenueEvents : undefined,
                    dailySpecials:
                        dailySpecialsResult.error || dailySpecialsResult.data.specials.length === 0
                            ? undefined
                            : dailySpecialsResult.data.specials
                }
            ]
        })
    });
    if (!projected) return projected;
    return hostedVideo ? { ...projected, hostedVideo } : projected;
}
