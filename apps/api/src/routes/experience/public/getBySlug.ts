/**
 * Public get experience listing by slug endpoint (T-019)
 * Returns a single experience listing projected through ExperiencePublicSchema.
 * Returns null (404) when the listing is not found or not publicly visible.
 */
import { type Experience, ExperiencePublicSchema, VerticalEnum } from '@repo/schemas';
import { ExperienceService, readConfiguredWhatsappNumber, ServiceError } from '@repo/service-core';
import type { RehydratedEffectiveSet } from '@repo/verticals';
import type { Context } from 'hono';
import { z } from 'zod';
import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { getActorFromContext } from '../../../utils/actor';
import {
    fetchExperienceAmenities,
    fetchExperienceFeatures
} from '../../../utils/listing-catalog-relations';
import { withPublicVisibleFaqs } from '../../../utils/listing-faq-visibility';
import { resolvePublicListingHostedVideo } from '../../../utils/listing-video/public-hosted-video';
import { apiLogger } from '../../../utils/logger';
import { projectPublicListings } from '../../../utils/public-listing-projector';
import { createPublicRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/**
 * GET /api/v1/public/experiences/slug/:slug
 * Get experience listing by slug — Public endpoint.
 *
 * Delegates to ExperienceService.getBySlug (inherited from BaseCrudService
 * via getByField('slug', ...)). Returns null when the slug resolves to no
 * visible listing.
 */
export const publicGetExperienceBySlugRoute = createPublicRoute({
    method: 'get',
    path: '/slug/{slug}',
    summary: 'Get experience listing by slug',
    description: 'Retrieves an experience listing by its URL-friendly slug',
    tags: ['Experience'],
    requestParams: {
        slug: z.string().min(1).max(255)
    },
    responseSchema: ExperiencePublicSchema.nullable(),
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const result = await experienceService.getBySlug(actor, params.slug as string);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        const experience = result.data;
        if (!experience) {
            return null;
        }

        return buildPublicExperienceDetail({
            experience,
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});

/**
 * Builds the public detail payload of one experience: relations, owner-effective
 * gating and derived fields. The caller has already decided the listing may be
 * read. Shared by this public route and the preview link read (HOS-354), so both
 * show the same thing.
 *
 * @param args.experience - The listing row as the service returned it.
 * @param args.onEffectiveSetFailure - Called when the owner's grants cannot be read.
 * @param args.previewSet - Only the preview of a DRAFT passes it; see `readOwnerEffectiveSets`.
 */
export async function buildPublicExperienceDetail(args: {
    readonly experience: Experience;
    readonly onEffectiveSetFailure: () => void;
    readonly previewSet?: RehydratedEffectiveSet;
}) {
    const { experience } = args;
    // HOS-1072: the amenities and features the provider ticked — including
    // the eight `*_included` rows ("incluye transporte", "incluye guía",
    // …) that were seeded for this page and had nowhere to appear. The
    // service loads the junction rows but not the catalog behind them, so
    // the slug (the i18n key) and the icon are fetched here.
    //
    // Emitted as `undefined` when empty rather than `[]`: the detail page
    // renders nothing for either, and an empty array on the wire would read
    // as "loaded, and there are none" from a payload that never joined.
    //
    // HOS-1049: keep directions hidden until replacement coverage exists;
    // the meeting point and coordinates remain public.
    // HOS-3066: the own MP4, owner-derived and fail-closed, read in the same batch.
    const [amenitiesData, featuresData, hostedVideo] = await Promise.all([
        fetchExperienceAmenities(experience.id),
        fetchExperienceFeatures(experience.id),
        resolvePublicListingHostedVideo({
            vertical: VerticalEnum.EXPERIENCE,
            listingId: experience.id,
            ownerId: experience.ownerId
        })
    ]);

    // The gate wraps the WHOLE object rather than being spread into it: it
    // has to REMOVE `meetingPointDirections`, and a spread of
    // `{ meetingPointDirections: undefined }` leaves the key present. See
    // the projection module's doc.
    const [projected] = await projectPublicListings({
        vertical: 'experience',
        onEffectiveSetFailure: args.onEffectiveSetFailure,
        previewSet: args.previewSet,
        listings: [
            {
                ...withPublicVisibleFaqs(experience),
                // HOS-1286: PUBLIC tier derives `isFeatured` from `featuredByEntitlement`.
                isFeatured: resolvePublicIsFeatured(experience),
                // HOS-2709: number-free marker; the number is read per signed-in
                // visitor from the protected endpoint, never from this payload.
                whatsapp:
                    readConfiguredWhatsappNumber({ contactInfo: experience.contactInfo }) === null
                        ? undefined
                        : { mode: 'LOGGED_IN_ONLY' as const },
                amenities: amenitiesData.length > 0 ? amenitiesData : undefined,
                features: featuresData.length > 0 ? featuresData : undefined
            }
        ]
    });
    if (!projected) return projected;
    return hostedVideo ? { ...projected, hostedVideo } : projected;
}
