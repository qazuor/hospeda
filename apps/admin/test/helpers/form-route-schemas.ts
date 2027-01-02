import type { useTranslations } from '@repo/i18n';
import {
    AccommodationCreateInputSchema,
    AccommodationPatchInputSchema,
    AmenityCreateInputSchema,
    AmenityPatchInputSchema,
    AttractionCreateInputSchema,
    AttractionUpdateInputSchema,
    BirthDateHttpInputSchema,
    createContentModerationTermSchema,
    DestinationCreateInputSchema,
    DestinationPatchInputSchema,
    EventAdminCreateBodySchema,
    EventLocationCreateInputSchema,
    EventLocationPatchInputSchema,
    EventOrganizerCreateInputSchema,
    EventOrganizerPatchInputSchema,
    EventPatchInputSchema,
    ExperienceAdminCreateInputCheckedSchema,
    ExperienceUpdateInputSchema,
    FeatureCreateInputSchema,
    FeaturePatchInputSchema,
    HostTradeCreateHttpSchema,
    HostTradeUpdateHttpSchema,
    PointOfInterestCreateInputSchema,
    PointOfInterestUpdateInputSchema,
    PostCreateInputSchema,
    PostPatchInputSchema,
    PostSponsorCreateInputSchema,
    PostSponsorUpdateInputSchema,
    UserCreateInputSchema,
    UserPatchInputSchema,
    updateContentModerationTermSchema,
    VenueAdminCreateInputSchema,
    VenueUpdateInputSchema
} from '@repo/schemas';
import type { $ZodType } from 'zod/v4/core';
import { createAccommodationConsolidatedConfig } from '@/features/accommodations/config/accommodation-consolidated.config';
import { createAccommodationMinimalCreateConfig } from '@/features/accommodations/config/accommodation-minimal-create.config';
import type { ConsolidatedEntityConfig } from '@/features/accommodations/types/consolidated-config.types';
import { createAmenityConsolidatedConfig } from '@/features/amenities/config/amenity-consolidated.config';
import { createAttractionConsolidatedConfig } from '@/features/attractions/config/attraction-consolidated.config';
import { createModerationTermFormConfig } from '@/features/content-moderation/moderation-term-form.config';
import { createDestinationConsolidatedConfig } from '@/features/destinations/config/destination-consolidated.config';
import { createEventLocationConsolidatedConfig } from '@/features/event-locations/config/eventLocation-consolidated.config';
import { createEventOrganizerConsolidatedConfig } from '@/features/event-organizers/config/eventOrganizer-consolidated.config';
import { createEventConsolidatedConfig } from '@/features/events/config/event-consolidated.config';
import { createExperienceConsolidatedConfig } from '@/features/experience/config/experience-consolidated.config';
import { createFeatureConsolidatedConfig } from '@/features/features/config/feature-consolidated.config';
import { createHostTradeConsolidatedConfig } from '@/features/host-trades/config/host-trade-consolidated.config';
import { createPointOfInterestConsolidatedConfig } from '@/features/points-of-interest/config/poi-consolidated.config';
import { createPostConsolidatedConfig } from '@/features/posts/config/post-consolidated.config';
import { createSponsorConsolidatedConfig } from '@/features/sponsors/config/sponsor-consolidated.config';
import { createUserConsolidatedConfig } from '@/features/users/config/user-consolidated.config';
import { createVenueConsolidatedConfig } from '@/features/venue/config/venue-consolidated.config';
import type { FormException, FormTransforms } from './compare-form-to-schema';

type Translate = ReturnType<typeof useTranslations>['t'];
type ConfigFactory = (t: Translate) => ConsolidatedEntityConfig;
type FormRoute = {
    readonly config: ConfigFactory;
    readonly method: 'POST' | 'PATCH' | 'PUT';
    readonly path: string;
    readonly schema: $ZodType;
    readonly transforms?: FormTransforms;
    readonly exceptions?: readonly FormException[];
};

function crud({
    resource,
    config,
    create,
    edit
}: {
    resource: string;
    config: ConfigFactory;
    create: Pick<FormRoute, 'schema' | 'transforms' | 'exceptions'> & { config?: ConfigFactory };
    edit: Pick<FormRoute, 'schema' | 'transforms' | 'exceptions' | 'method'>;
}): { create: FormRoute; edit: FormRoute } {
    const path = `/api/v1/admin/${resource}`;
    return {
        create: { config, method: 'POST', path, ...create },
        edit: { config, path: `${path}/:id`, ...edit }
    };
}

// Both pages use buildPointOfInterestSubmitPayload to split coordinates and keywords.
const poiTransforms = {
    coordinates: [
        { path: 'lat', type: 'number' },
        { path: 'long', type: 'number' }
    ],
    keywords: [{ path: 'keywords', type: 'array' }]
} satisfies FormTransforms;

// CoordinatesField writes the numeric pair via its configured valueMapping.
const experienceTransforms = {
    meetingPointLat: [
        { path: 'meetingPointLat', type: 'number' },
        { path: 'meetingPointLong', type: 'number' }
    ]
} satisfies FormTransforms;

/** Common create routes and the request contracts used in their create and edit forms. */
export const formRouteSchemas = {
    'catalogo/alojamientos/new.tsx': crud({
        resource: 'accommodations',
        config: (t) => createAccommodationConsolidatedConfig(t, []),
        create: {
            config: (t) => createAccommodationMinimalCreateConfig(t, [], { includeOwner: true }),
            schema: AccommodationCreateInputSchema
        },
        edit: { method: 'PATCH', schema: AccommodationPatchInputSchema }
    }),
    'catalogo/comer-y-salir/new.tsx': crud({
        resource: 'venues',
        config: createVenueConsolidatedConfig,
        create: { schema: VenueAdminCreateInputSchema },
        edit: { method: 'PUT', schema: VenueUpdateInputSchema }
    }),
    'catalogo/experiencias/new.tsx': crud({
        resource: 'experiences',
        config: createExperienceConsolidatedConfig,
        create: {
            schema: ExperienceAdminCreateInputCheckedSchema,
            transforms: experienceTransforms
        },
        edit: {
            method: 'PUT',
            schema: ExperienceUpdateInputSchema,
            transforms: experienceTransforms
        }
    }),
    'catalogo/destinos/new.tsx': crud({
        resource: 'destinations',
        config: createDestinationConsolidatedConfig,
        create: { schema: DestinationCreateInputSchema.omit({ seoI18n: true }) },
        edit: { method: 'PATCH', schema: DestinationPatchInputSchema }
    }),
    'clientes/usuarios/new.tsx': crud({
        resource: 'users',
        config: createUserConsolidatedConfig,
        create: { schema: UserCreateInputSchema },
        edit: {
            method: 'PATCH',
            schema: UserPatchInputSchema.extend({ birthDate: BirthDateHttpInputSchema })
        }
    }),
    'contenido/eventos/new.tsx': crud({
        resource: 'events',
        config: createEventConsolidatedConfig,
        create: { schema: EventAdminCreateBodySchema },
        edit: { method: 'PATCH', schema: EventPatchInputSchema }
    }),
    'contenido/lugares/new.tsx': crud({
        resource: 'event-locations',
        config: createEventLocationConsolidatedConfig,
        create: { schema: EventLocationCreateInputSchema },
        edit: { method: 'PATCH', schema: EventLocationPatchInputSchema }
    }),
    'contenido/organizadores/new.tsx': crud({
        resource: 'event-organizers',
        config: createEventOrganizerConsolidatedConfig,
        create: { schema: EventOrganizerCreateInputSchema },
        edit: { method: 'PATCH', schema: EventOrganizerPatchInputSchema }
    }),
    'contenido/blog/new.tsx': crud({
        resource: 'posts',
        config: createPostConsolidatedConfig,
        create: { schema: PostCreateInputSchema.omit({ seoI18n: true }) },
        edit: { method: 'PATCH', schema: PostPatchInputSchema }
    }),
    'clientes/patrocinadores/new.tsx': crud({
        resource: 'post-sponsors',
        config: createSponsorConsolidatedConfig,
        create: { schema: PostSponsorCreateInputSchema },
        edit: { method: 'PATCH', schema: PostSponsorUpdateInputSchema }
    }),
    'catalogo/atracciones/new.tsx': crud({
        resource: 'attractions',
        config: createAttractionConsolidatedConfig,
        create: { schema: AttractionCreateInputSchema },
        edit: { method: 'PATCH', schema: AttractionUpdateInputSchema }
    }),
    'plataforma/moderacion/terminos/new.tsx': crud({
        resource: 'content-moderation/terms',
        config: createModerationTermFormConfig,
        create: { schema: createContentModerationTermSchema },
        edit: { method: 'PUT', schema: updateContentModerationTermSchema }
    }),
    'catalogo/puntos-de-interes/new.tsx': crud({
        resource: 'points-of-interest',
        config: createPointOfInterestConsolidatedConfig,
        create: { schema: PointOfInterestCreateInputSchema, transforms: poiTransforms },
        edit: {
            method: 'PATCH',
            schema: PointOfInterestUpdateInputSchema,
            transforms: poiTransforms
        }
    }),
    'catalogo/caracteristicas/new.tsx': crud({
        resource: 'features',
        config: createFeatureConsolidatedConfig,
        create: { schema: FeatureCreateInputSchema },
        edit: { method: 'PATCH', schema: FeaturePatchInputSchema }
    }),
    'catalogo/amenidades/new.tsx': crud({
        resource: 'amenities',
        config: createAmenityConsolidatedConfig,
        create: { schema: AmenityCreateInputSchema },
        edit: { method: 'PATCH', schema: AmenityPatchInputSchema }
    }),
    'clientes/oficios/new.tsx': crud({
        resource: 'host-trades',
        config: createHostTradeConsolidatedConfig,
        create: { schema: HostTradeCreateHttpSchema },
        edit: { method: 'PATCH', schema: HostTradeUpdateHttpSchema }
    })
} as const;
