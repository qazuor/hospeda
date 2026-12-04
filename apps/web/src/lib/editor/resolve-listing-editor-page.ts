/**
 * @file resolve-listing-editor-page.ts
 * @description Front-door for every venue/experience editor page (HOS-1080).
 *
 * The venue/experience counterpart of `resolve-editor-page.ts`. Eleven pages (the hub
 * plus the sections) need the same seven things before they can render: a
 * logged-in user, venue/experience access, a known vertical, an id in the route, the
 * listing loaded, an ownership check, and a clean redirect when any of those
 * fails. Written once here so a new section page cannot forget one of them —
 * which is exactly what the single pre-split route made easy to do, since it was
 * the only place any of this existed.
 *
 * The optional catalog fetches live here too rather than in the pages. The
 * pre-split route called `fetch()` straight from its frontmatter, in violation
 * of apps/web's own rule; copying that into ten pages is what a shared loader
 * exists to prevent (the accommodation editor's route guard asserts the same
 * absence).
 */

import { PermissionEnum } from '@repo/schemas';
import type { AstroGlobal } from 'astro';
import type { DestinationOption } from '@/components/listing/destination-option';
import { canAccessPublisherArea, publisherDenyRedirect } from '@/lib/account/publisher-access';
import { buildAccountNotFoundTarget } from '@/lib/account-not-found';
import { destinationsApi } from '@/lib/api/endpoints';
import { listingAnalyticsApi } from '@/lib/api/endpoints-protected';
import type { AmenityData } from '@/lib/api/types';
import {
    buildEditorHubUrl,
    type EditorRegistry,
    findEditorSectionBySlug
} from '@/lib/editor/editor-registry';
import { loadListingCatalogs } from '@/lib/editor/listing-catalogs';
import { buildListingEditorErrorResponse } from '@/lib/editor/listing-editor-error-page';
import {
    buildListingEditorRegistry,
    type ListingSectionStates
} from '@/lib/editor/listing-editor-registry';
import { isListingEditorVertical } from '@/lib/editor/listing-editor-sections';
import type { EditorViewer } from '@/lib/editor/resolve-editor-page';
import type { SupportedLocale } from '@/lib/i18n';
import { ownerListPath } from '@/lib/listing/owner-list-vertical';
import {
    fetchOwnerListingDetail,
    type ListingDetail,
    type VenueOrExperience
} from '@/lib/listing/owner-listings';
import { buildLoginRedirect } from '@/lib/middleware-helpers';
import { buildUrl } from '@/lib/urls';

/** Extra payloads a page can ask the resolver to load. */
export type ListingEditorDataNeed = 'catalog' | 'destinations';

/** What a venue/experience editor page gets back. Exactly one of `redirect` / `detail`. */
export type ListingEditorPageResolution =
    | { readonly redirect: Response; readonly error?: undefined; readonly detail?: undefined }
    | { readonly error: Response; readonly redirect?: undefined; readonly detail?: undefined }
    | {
          readonly redirect?: undefined;
          readonly error?: undefined;
          readonly detail: ListingDetail;
          readonly locale: SupportedLocale;
          readonly vertical: VenueOrExperience;
          readonly listingId: string;
          /** `null` on the hub, where no section is active. */
          readonly sectionId: string | null;
          readonly registry: EditorRegistry;
          /**
           * The section-state map the registry was derived from. Exposed for
           * leaf 5.2, which renders `locked`/`absent` and must not re-fetch it.
           */
          readonly sectionStates: ListingSectionStates;
          readonly amenities: readonly AmenityData[];
          readonly features: readonly AmenityData[];
          readonly destinations: readonly DestinationOption[];
          /**
           * `true` when the destination catalog fetch FAILED, as opposed to
           * succeeding with a genuinely empty catalog. `destinationId` is
           * required for publish-readiness, so the editor must be able to tell
           * the two apart (HOS-166 judgment-day).
           */
          readonly destinationsLoadFailed: boolean;
          /**
           * The signed-in viewer, so a page never reads `Astro.locals.user`
           * itself (HOS-2756 AC-31). `ownsListing` is `false` for staff editing
           * someone else's listing.
           */
          readonly viewer: EditorViewer;
      };

/**
 * Resolves everything a venue/experience editor page needs, or the redirect it should
 * return.
 *
 * @param params - The Astro global, the page's section slug (`null` for the
 * hub), and the extra payloads this page needs loaded.
 * @returns Either a redirect Response to return, or the loaded listing.
 */
export async function resolveListingEditorPage({
    astro,
    sectionSlug,
    need = []
}: {
    readonly astro: AstroGlobal;
    readonly sectionSlug: string | null;
    readonly need?: readonly ListingEditorDataNeed[];
}): Promise<ListingEditorPageResolution> {
    const locale = astro.locals.locale as SupportedLocale;

    const user = astro.locals.user;
    if (!user) {
        return {
            redirect: astro.redirect(
                buildLoginRedirect({ locale, currentUrl: astro.url.pathname + astro.url.search })
            )
        };
    }

    const verticalParam = astro.params.vertical;
    const listingId = astro.params.id;
    if (!isListingEditorVertical(verticalParam) || !listingId) {
        return {
            redirect: await astro.rewrite(buildAccountNotFoundTarget({ locale, back: 'listings' }))
        };
    }
    const vertical = verticalParam;
    if (!canAccessPublisherArea({ area: vertical, permissions: user.permissions })) {
        return { redirect: astro.redirect(publisherDenyRedirect({ locale })) };
    }

    const cookieHeader = astro.request.headers.get('cookie') ?? undefined;
    const detail = await fetchOwnerListingDetail({ vertical, id: listingId, cookieHeader });

    // Defensive UX gate: the protected getById does not enforce ownership, so a
    // non-owner (and non-staff) gets the in-layout 404 (HOS-2556), identical to a
    // missing id. The
    // write path (updateOwn) is the hard gate.
    // HOS-296: staff check over the role SET — an admin who also holds
    // VENUE_OWNER is still staff here.
    const editAllPermission = {
        venue: PermissionEnum.VENUE_EDIT_ALL,
        experience: PermissionEnum.EXPERIENCE_EDIT_ALL
    }[vertical];
    const isStaff = user.permissions.includes(editAllPermission);
    const ownsListing = detail !== null && detail.ownerId === user.id;
    if (!detail || (!ownsListing && !isStaff)) {
        return {
            redirect: await astro.rewrite(buildAccountNotFoundTarget({ locale, back: 'listings' }))
        };
    }

    // Leaf 5.1 (DEC-FAC-033): the registry is derived from the catalog filtered
    // by the resolved state map. A failure here is CLOSED — the API refused to
    // answer a degraded map (3.12), and the editor must not invent one.
    const statesResult = await listingAnalyticsApi.getListingSectionStates({
        vertical,
        listingId,
        cookieHeader
    });
    if (!statesResult.ok) {
        return {
            error: buildListingEditorErrorResponse({
                locale,
                retryHref: astro.url.pathname,
                backHref: buildUrl({ locale, path: ownerListPath({ vertical }) })
            })
        };
    }
    const sectionStates: ListingSectionStates = statesResult.data.sections;

    const registry = buildListingEditorRegistry({ vertical, sectionStates });
    const hubUrl = buildEditorHubUrl({ locale, registry, entityId: listingId });

    // An unknown slug must not render a page claiming to be a section that does
    // not exist — send it to the hub, which always exists. This is also what
    // answers a venue point-of-meeting request: the experience-only
    // sections are absent from a venue registry, so the lookup misses.
    const section =
        sectionSlug === null ? null : findEditorSectionBySlug({ registry, slug: sectionSlug });
    if (sectionSlug !== null && !section) {
        return { redirect: astro.redirect(hubUrl) };
    }

    const { amenities, features } = need.includes('catalog')
        ? await loadListingCatalogs({ vertical })
        : { amenities: [], features: [] };

    const destinationsResult = need.includes('destinations')
        ? await destinationsApi.list({ destinationType: 'CITY', pageSize: 100 })
        : null;

    return {
        detail,
        locale,
        vertical,
        listingId,
        sectionId: section?.id ?? null,
        registry,
        sectionStates,
        amenities,
        features,
        destinations: destinationsResult?.ok
            ? destinationsResult.data.items.map((item) => ({ id: item.id, name: item.name }))
            : [],
        destinationsLoadFailed: destinationsResult !== null && !destinationsResult.ok,
        viewer: { id: user.id, permissions: user.permissions, ownsListing }
    };
}
