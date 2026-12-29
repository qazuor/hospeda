/**
 * Public get accommodation by slug endpoint.
 * Returns a single accommodation enriched with owner, amenities, features, and active FAQs.
 */
import {
    accommodationFaqs,
    amenities,
    features,
    getDb,
    rAccommodationAmenity,
    rAccommodationFeature,
    users
} from '@repo/db';
import { type Accommodation, AccommodationPublicDetailSchema } from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { RehydratedEffectiveSet } from '@repo/verticals';
import { and, eq, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { z } from 'zod';

import { buildPublicUnitFields } from '../../../services/accommodation-units/public-unit-projection';
import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { resolvePublicHostedVideo } from '../../../utils/accommodation-video/public-hosted-video';
import { createGuestActor } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { projectPublicAccommodationPage } from '../../../utils/public-accommodation-projection';
import { createPublicRoute } from '../../../utils/route-factory';

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * Fetches safe public owner data. Never exposes contactInfo, email, or phone.
 * @remarks Uses getDb() directly because UserService._canView() requires the actor
 * to be the same user or have USER_READ_ALL permission, which is incompatible with
 * anonymous public access. Only a narrow set of non-sensitive fields is selected.
 */
async function fetchOwner(ownerId: string) {
    const db = getDb();
    const rows = await db
        .select({
            id: users.id,
            displayName: users.displayName,
            firstName: users.firstName,
            lastName: users.lastName,
            image: users.image,
            profile: users.profile,
            createdAt: users.createdAt
        })
        .from(users)
        .where(eq(users.id, ownerId))
        .limit(1);

    const row = rows[0];
    if (!row) return null;
    const name =
        row.displayName ?? ([row.firstName, row.lastName].filter(Boolean).join(' ') || 'Unknown');
    // Resolve avatar from `users.image` (social login / upload) with a
    // fallback to `users.profile.avatar` (seed fixtures and legacy profile
    // editors). Treat empty strings as null so the UI falls back to
    // initials instead of rendering an empty <img src="">.
    const profileAvatar = (row.profile as { avatar?: string | null } | null)?.avatar ?? null;
    const image = row.image || profileAvatar || null;
    return { id: row.id, name, image, createdAt: row.createdAt.toISOString() };
}

/**
 * Fetches amenities with junction data for an accommodation.
 * @remarks Uses getDb() directly because AmenityService.getAmenitiesForAccommodation()
 * does not return junction-table fields (isOptional, additionalCost) required by the
 * public detail response shape. No service method covers this join projection.
 */
async function fetchAmenities(accommodationId: string) {
    const db = getDb();
    const rows = await db
        .select({
            amenityId: rAccommodationAmenity.amenityId,
            slug: amenities.slug,
            icon: amenities.icon,
            isOptional: rAccommodationAmenity.isOptional,
            additionalCost: rAccommodationAmenity.additionalCost,
            // HOS-2058: relation attributes. NULL = not declared.
            scope: rAccommodationAmenity.scope,
            availability: rAccommodationAmenity.availability
        })
        .from(rAccommodationAmenity)
        .innerJoin(amenities, eq(rAccommodationAmenity.amenityId, amenities.id))
        .where(eq(rAccommodationAmenity.accommodationId, accommodationId));

    return rows.map((r) => ({
        amenityId: r.amenityId,
        slug: r.slug,
        icon: r.icon ?? null,
        isOptional: r.isOptional,
        additionalCost:
            r.additionalCost != null && typeof r.additionalCost === 'object'
                ? null
                : (r.additionalCost as number | null),
        scope: r.scope ?? null,
        availability: r.availability ?? null
    }));
}

/**
 * Fetches features with junction data for an accommodation.
 * @remarks Uses getDb() directly because FeatureService.getFeaturesForAccommodation()
 * does not return junction-table fields (hostReWriteName, comments) required by the
 * public detail response shape. No service method covers this join projection.
 */
async function fetchFeatures(accommodationId: string) {
    const db = getDb();
    const rows = await db
        .select({
            featureId: rAccommodationFeature.featureId,
            slug: features.slug,
            icon: features.icon,
            // HOS-2058: catalog category, used to group the public grid.
            category: features.category,
            hostReWriteName: rAccommodationFeature.hostReWriteName,
            comments: rAccommodationFeature.comments
        })
        .from(rAccommodationFeature)
        .innerJoin(features, eq(rAccommodationFeature.featureId, features.id))
        .where(eq(rAccommodationFeature.accommodationId, accommodationId));

    return rows.map((r) => ({
        featureId: r.featureId,
        slug: r.slug,
        icon: r.icon ?? null,
        category: r.category ?? null,
        hostReWriteName: r.hostReWriteName ?? null,
        comments: r.comments ?? null
    }));
}

/**
 * Fetches active, publicly-visible FAQs (lifecycleState=ACTIVE, not soft-deleted,
 * isVisibleOnListing=true).
 * @remarks Uses getDb() directly because AccommodationService.getFaqs() loads all
 * FAQs via findWithRelations without filtering by lifecycleState=ACTIVE, which would
 * expose draft or archived FAQs to public consumers.
 * @remarks HOS-393 G-4/AC-8: `isVisibleOnListing = false` FAQs are filtered out HERE,
 * server-side, before the row ever enters the response payload — filtering only in
 * the Astro component would still ship the private FAQ in the page's HTML.
 */
async function fetchFaqs(accommodationId: string) {
    const db = getDb();
    const rows = await db
        .select({
            id: accommodationFaqs.id,
            question: accommodationFaqs.question,
            answer: accommodationFaqs.answer,
            category: accommodationFaqs.category,
            questionI18n: accommodationFaqs.questionI18n,
            answerI18n: accommodationFaqs.answerI18n,
            isUsableByAi: accommodationFaqs.isUsableByAi
        })
        .from(accommodationFaqs)
        .where(
            and(
                eq(accommodationFaqs.accommodationId, accommodationId),
                eq(accommodationFaqs.lifecycleState, 'ACTIVE'),
                eq(accommodationFaqs.isVisibleOnListing, true),
                isNull(accommodationFaqs.deletedAt)
            )
        );

    return rows.map((r) => ({
        id: r.id,
        question: r.question,
        answer: r.answer,
        category: r.category ?? null,
        questionI18n: r.questionI18n ?? null,
        answerI18n: r.answerI18n ?? null,
        // HOS-962: the channel flag travels with the FAQ so the Markdown twin
        // (an agent channel) can apply the same rule as the AI chat.
        isUsableByAi: r.isUsableByAi
    }));
}

/**
 * Builds the public detail payload of one accommodation: relations, owner-effective
 * gating, derived fields, and the units of a complex or hotel. The caller has already
 * decided the listing may be read. Shared by this public route and the preview link
 * read (HOS-354), so both show the same thing.
 *
 * @param args.accommodation - The listing row as the service returned it.
 * @param args.onEffectiveSetFailure - Called when the owner's grants cannot be read.
 * @param args.previewSet - Only the preview of a DRAFT passes it; see `readOwnerEffectiveSets`.
 */
export async function buildPublicAccommodationDetail(args: {
    readonly accommodation: Accommodation;
    readonly onEffectiveSetFailure: () => void;
    readonly previewSet?: RehydratedEffectiveSet;
}) {
    // HOS-929: the public `isFeatured` is derived from `featuredByEntitlement`
    // (the only featuring source since HOS-1419); the raw column itself is
    // stripped by the public schema (never in its pick).
    const accommodation = {
        ...args.accommodation,
        isFeatured: resolvePublicIsFeatured(args.accommodation)
    };
    const { items, unitPhotoCapByOwner } = await projectPublicAccommodationPage({
        listings: [accommodation],
        onEffectiveSetFailure: args.onEffectiveSetFailure,
        previewSet: args.previewSet
    });
    const filteredAccommodation = items[0] as typeof accommodation;

    // Fetch related data in parallel
    const [owner, amenitiesData, featuresData, faqsData, hostedVideo, unitFields] =
        await Promise.all([
            filteredAccommodation.ownerId
                ? fetchOwner(filteredAccommodation.ownerId)
                : Promise.resolve(null),
            fetchAmenities(filteredAccommodation.id),
            fetchFeatures(filteredAccommodation.id),
            fetchFaqs(filteredAccommodation.id),
            // HOS-2033: owner-gated and approval-gated own MP4.
            resolvePublicHostedVideo({
                accommodationId: filteredAccommodation.id,
                ownerId: filteredAccommodation.ownerId
            }),
            // HOS-55: the units and common areas; a common listing asks nothing.
            buildPublicUnitFields({
                listing: filteredAccommodation,
                unitPhotoCap: unitPhotoCapByOwner.get(filteredAccommodation.ownerId) ?? 0
            })
        ]);

    return {
        ...filteredAccommodation,
        createdAt:
            filteredAccommodation.createdAt instanceof Date
                ? filteredAccommodation.createdAt.toISOString()
                : filteredAccommodation.createdAt,
        owner: owner ?? undefined,
        amenities: amenitiesData.length > 0 ? amenitiesData : undefined,
        features: featuresData.length > 0 ? featuresData : undefined,
        faqs: faqsData.length > 0 ? faqsData : undefined,
        hostedVideo,
        ...unitFields
    };
}

/**
 * GET /api/v1/public/accommodations/slug/:slug
 * Get accommodation by slug - Public endpoint
 */
export const publicGetAccommodationBySlugRoute = createPublicRoute({
    method: 'get',
    path: '/slug/{slug}',
    summary: 'Get accommodation by slug',
    description:
        'Retrieves an accommodation by its URL-friendly slug, enriched with owner, amenities, features, FAQs, unit groups and common areas',
    tags: ['Accommodations'],
    requestParams: {
        slug: z.string().min(1).max(255)
    },
    responseSchema: AccommodationPublicDetailSchema.nullable(),
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        // HOS-353: resolve visibility against a GUEST actor, never the caller.
        // Same reasoning as the sibling `getById` route — `checkCanView` is
        // actor-aware by design, and this response is stored under a public cache
        // key that carries no actor, so a privileged reader's 200 would be replayed
        // to every anonymous visitor. Privileged reads live on the protected and
        // admin tiers, which are not shared-cached.
        const result = await accommodationService.getBySlug(
            createGuestActor(),
            params.slug as string
        );

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        if (!result.data) {
            return null;
        }

        return buildPublicAccommodationDetail({
            accommodation: result.data,
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});
